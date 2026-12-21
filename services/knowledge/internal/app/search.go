package app

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/retrieval"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

const (
	defaultSearchLimit      = 10
	maxSearchLimit          = 50
	maxQueryRunes           = 500
	rrfConstant             = 60
	snippetRunes            = 240
	longQueryTokenThreshold = 15
	longQueryAndTokenCount  = 2
	fallbackPairCount       = 3
	fallbackCandidateCap    = 500
)

var (
	ErrInvalidQuery         = errors.New("invalid knowledge query")
	ErrInvalidRetrievalMode = errors.New("invalid retrieval mode")
	ErrInvalidLimit         = errors.New("invalid search limit")
)

type SearchStore interface {
	Coverage(context.Context, store.CoverageQuery) (domain.Coverage, domain.EmbeddingProfileSummary, error)
	TextSearch(context.Context, store.TextSearchInput) ([]store.Candidate, error)
	VectorSearch(context.Context, store.VectorSearchInput) ([]store.Candidate, error)
	GetConnector(context.Context, string) (store.ConnectorRecord, error)
}

type SearcherConfig struct {
	Store        SearchStore
	Provider     embedding.Provider
	Profile      embedding.Profile
	Configured   bool
	QueryTimeout time.Duration
	Quality      *QualityPolicy
}

type Searcher struct {
	store        SearchStore
	provider     embedding.Provider
	profile      embedding.Profile
	configured   bool
	queryTimeout time.Duration
	quality      QualityPolicy
}

func NewSearcher(config SearcherConfig) *Searcher {
	timeout := config.QueryTimeout
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	quality := DefaultQualityPolicy()
	if config.Quality != nil {
		quality = *config.Quality
	}
	return &Searcher{
		store:        config.Store,
		provider:     config.Provider,
		profile:      config.Profile,
		configured:   config.Configured,
		queryTimeout: timeout,
		quality:      quality,
	}
}

func (s *Searcher) Search(
	ctx context.Context,
	request domain.SearchRequest,
) (domain.SearchResult, error) {
	query := strings.TrimSpace(request.Query)
	if query == "" || utf8.RuneCountInString(query) > maxQueryRunes {
		return domain.SearchResult{}, ErrInvalidQuery
	}
	mode := strings.TrimSpace(request.Mode)
	if mode == "" {
		mode = "hybrid"
	}
	if mode != "text" && mode != "hybrid" {
		return domain.SearchResult{}, ErrInvalidRetrievalMode
	}
	limit := request.Limit
	if limit == 0 {
		limit = defaultSearchLimit
	}
	if limit < 1 || limit > maxSearchLimit {
		return domain.SearchResult{}, ErrInvalidLimit
	}
	connectorID := strings.TrimSpace(request.ConnectorID)
	if connectorID != "" {
		connectorRecord, err := s.store.GetConnector(ctx, connectorID)
		if err != nil {
			if errors.Is(err, domain.ErrConnectorNotFound) {
				return domain.SearchResult{}, domain.ErrConnectorNotFound
			}
			return domain.SearchResult{}, err
		}
		if !connectorRecord.Searchable {
			return domain.SearchResult{}, domain.ErrConnectorSearchable
		}
	}

	coverage, _, err := s.store.Coverage(ctx, store.CoverageQuery{
		Profile:     s.profile.ID,
		Dimensions:  s.profile.Dimensions,
		Configured:  s.configured,
		ConnectorID: connectorID,
	})
	if err != nil {
		return domain.SearchResult{}, err
	}
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens(query))
	result := domain.SearchResult{
		Query:         query,
		RequestedMode: mode,
		Items:         []domain.SearchItem{},
		Coverage:      coverage,
		Warnings:      make([]domain.Warning, 0),
	}
	if len(terms.Tokens()) == 0 {
		result.RetrievalMode = "text"
		result.LowConfidence = true
		if coverage.State == "partial" {
			result.Warnings = append(result.Warnings, indexPartialWarning())
		}
		return result, nil
	}

	candidateLimit := limit * 4
	if candidateLimit < 50 {
		candidateLimit = 50
	}
	if mode == "text" {
		textCandidates, err := s.textCandidates(ctx, terms, connectorID, candidateLimit)
		if err != nil {
			return domain.SearchResult{}, err
		}
		s.finishTextOnly(&result, coverage, textCandidates, terms, query, limit)
		return result, nil
	}
	vectorEnabled := s.configured &&
		s.provider != nil &&
		s.profile.ID != "" &&
		s.profile.Dimensions > 0
	if !vectorEnabled {
		textCandidates, err := s.textCandidates(ctx, terms, connectorID, candidateLimit)
		if err != nil {
			return domain.SearchResult{}, err
		}
		s.finishTextOnly(&result, coverage, textCandidates, terms, query, limit)
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_NOT_CONFIGURED",
			Message: "Embedding 未配置，当前仅执行关键词检索",
		})
		return result, nil
	}

	searchContext, cancel := context.WithCancel(ctx)
	defer cancel()
	textChannel := make(chan textRecallOutcome, 1)
	vectorChannel := make(chan vectorRecallOutcome, 1)
	go func() {
		candidates, err := s.textCandidates(
			searchContext,
			terms,
			connectorID,
			candidateLimit,
		)
		textChannel <- textRecallOutcome{candidates: candidates, err: err}
	}()
	go func() {
		vectorChannel <- s.vectorRecall(
			searchContext,
			query,
			connectorID,
			candidateLimit,
		)
	}()

	var (
		textOutcome   textRecallOutcome
		vectorOutcome vectorRecallOutcome
		textDone      bool
		vectorDone    bool
	)
	for !textDone || !vectorDone {
		select {
		case textOutcome = <-textChannel:
			textDone = true
			if textOutcome.err != nil {
				cancel()
				return domain.SearchResult{}, textOutcome.err
			}
		case vectorOutcome = <-vectorChannel:
			vectorDone = true
			if vectorOutcome.err != nil {
				cancel()
				return domain.SearchResult{}, vectorOutcome.err
			}
		}
	}

	textCandidates := textOutcome.candidates
	if vectorOutcome.degraded {
		coverage.Semantic.State = "unavailable"
		s.finishTextOnly(&result, coverage, textCandidates, terms, query, limit)
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_UNAVAILABLE",
			Message: "语义检索暂时不可用，当前仅返回关键词结果",
		})
		return result, nil
	}
	fused := fuseCandidates(textCandidates, vectorOutcome.candidates)
	result.RetrievalMode = "hybrid"
	result.Items, result.LowConfidence = s.qualityItems(fused, terms, query, limit)
	if coverage.State == "partial" {
		result.Warnings = append(result.Warnings, indexPartialWarning())
	}
	switch coverage.Semantic.State {
	case "partial":
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_COVERAGE_PARTIAL",
			Message: "部分已索引内容尚未生成向量",
		})
	case "unavailable":
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_UNAVAILABLE",
			Message: "语义检索暂不可用，当前仅包含已具备向量的结果",
		})
	}
	return result, nil
}

type textRecallOutcome struct {
	candidates []store.Candidate
	err        error
}

type vectorRecallOutcome struct {
	candidates []store.Candidate
	degraded   bool
	err        error
}

func (s *Searcher) vectorRecall(
	ctx context.Context,
	query string,
	connectorID string,
	limit int,
) vectorRecallOutcome {
	embedContext := ctx
	cancel := func() {}
	if s.queryTimeout > 0 {
		embedContext, cancel = context.WithTimeout(ctx, s.queryTimeout)
	}
	vectors, embedErr := s.provider.Embed(embedContext, []string{query})
	cancel()
	if embedErr != nil ||
		len(vectors) != 1 ||
		len(vectors[0]) != s.profile.Dimensions {
		if ctx.Err() != nil {
			return vectorRecallOutcome{err: ctx.Err()}
		}
		return vectorRecallOutcome{degraded: true}
	}
	queryVector, err := store.FormatVector(vectors[0])
	if err != nil {
		if ctx.Err() != nil {
			return vectorRecallOutcome{err: ctx.Err()}
		}
		return vectorRecallOutcome{degraded: true}
	}
	candidates, err := s.store.VectorSearch(ctx, store.VectorSearchInput{
		Profile:     s.profile.ID,
		Dimensions:  s.profile.Dimensions,
		Vector:      queryVector,
		ConnectorID: connectorID,
		Limit:       limit,
	})
	if err != nil {
		return vectorRecallOutcome{err: err}
	}
	return vectorRecallOutcome{candidates: candidates}
}

func (s *Searcher) finishTextOnly(
	result *domain.SearchResult,
	coverage domain.Coverage,
	textCandidates []store.Candidate,
	terms retrieval.QueryTerms,
	query string,
	limit int,
) {
	result.Coverage = coverage
	result.RetrievalMode = "text"
	result.Items, result.LowConfidence = s.qualityItems(
		textFusedCandidates(textCandidates),
		terms,
		query,
		limit,
	)
	if coverage.State == "partial" {
		result.Warnings = append(result.Warnings, indexPartialWarning())
	}
}

func (s *Searcher) textCandidates(
	ctx context.Context,
	terms retrieval.QueryTerms,
	connectorID string,
	candidateLimit int,
) ([]store.Candidate, error) {
	tokens := terms.Tokens()
	primaryTokens := tokens
	if len(tokens) > longQueryTokenThreshold {
		selected := retrieval.SelectAndTokens(tokens, longQueryAndTokenCount)
		if len(selected) > 0 {
			primaryTokens = selected
		}
	}
	primaryQuery := retrieval.BuildAndTSQuery(primaryTokens)
	triedQueries := map[string]struct{}{
		primaryQuery: {},
	}
	primary, err := s.runTextQuery(ctx, primaryQuery, connectorID, candidateLimit)
	if err != nil {
		return nil, err
	}
	merged := appendUniqueTextCandidates(nil, primary, candidateLimit)
	if len(merged) >= candidateLimit {
		return merged, nil
	}

	if len(primary) == 0 && terms.HasAnchors() {
		anchorQuery := retrieval.BuildAndTSQuery(terms.Anchors())
		if _, attempted := triedQueries[anchorQuery]; !attempted && anchorQuery != "" {
			triedQueries[anchorQuery] = struct{}{}
			anchorHits, err := s.runTextQuery(
				ctx,
				anchorQuery,
				connectorID,
				fallbackCandidateCap,
			)
			if err != nil {
				return nil, err
			}
			merged = appendUniqueTextCandidates(merged, anchorHits, candidateLimit)
		}
	}

	if len(merged) < candidateLimit {
		pairTokens := terms.WeightedTokens()
		if len(pairTokens) < 2 {
			pairTokens = tokens
		}
		fallbackQuery := retrieval.BuildAdjacentAndOrTSQuery(pairTokens, fallbackPairCount)
		if _, attempted := triedQueries[fallbackQuery]; !attempted && fallbackQuery != "" {
			triedQueries[fallbackQuery] = struct{}{}
			fallbackHits, err := s.runTextQuery(
				ctx,
				fallbackQuery,
				connectorID,
				fallbackCandidateCap,
			)
			if err != nil {
				return nil, err
			}
			fallbackHits = orderFallbackCandidates(fallbackHits, terms)
			merged = appendUniqueTextCandidates(merged, fallbackHits, candidateLimit)
		}
	}
	return merged, nil
}

func (s *Searcher) runTextQuery(
	ctx context.Context,
	tsQuery string,
	connectorID string,
	limit int,
) ([]store.Candidate, error) {
	return s.store.TextSearch(ctx, store.TextSearchInput{
		TSQuery:     tsQuery,
		ConnectorID: connectorID,
		Limit:       limit,
	})
}

func appendUniqueTextCandidates(
	existing []store.Candidate,
	incoming []store.Candidate,
	limit int,
) []store.Candidate {
	seen := make(map[string]struct{}, len(existing)+len(incoming))
	for _, candidate := range existing {
		seen[candidate.Item.ChunkID] = struct{}{}
	}
	merged := append([]store.Candidate(nil), existing...)
	for _, candidate := range incoming {
		if len(merged) >= limit {
			break
		}
		if _, exists := seen[candidate.Item.ChunkID]; exists {
			continue
		}
		seen[candidate.Item.ChunkID] = struct{}{}
		merged = append(merged, candidate)
	}
	return merged
}

func orderFallbackCandidates(
	candidates []store.Candidate,
	terms retrieval.QueryTerms,
) []store.Candidate {
	ordered := append([]store.Candidate(nil), candidates...)
	scores := make(map[string]float64, len(ordered))
	for _, candidate := range ordered {
		title := retrieval.NormalizeText(candidate.Item.Title)
		body := candidateBody(fusedCandidate{candidate: candidate})
		score := 0.0
		for _, token := range terms.Tokens() {
			weight := retrieval.TokenWeight(token)
			if weight <= 0 {
				continue
			}
			if strings.Contains(body, token) || strings.Contains(title, token) {
				score += weight
			}
		}
		scores[candidate.Item.ChunkID] = score
	}
	sort.SliceStable(ordered, func(left, right int) bool {
		return scores[ordered[left].Item.ChunkID] > scores[ordered[right].Item.ChunkID]
	})
	return ordered
}

type fusedCandidate struct {
	candidate  store.Candidate
	score      float64
	fromText   bool
	fromVector bool
}

func fuseCandidates(
	textCandidates []store.Candidate,
	vectorCandidates []store.Candidate,
) []fusedCandidate {
	byChunk := make(map[string]*fusedCandidate, len(textCandidates)+len(vectorCandidates))
	add := func(list []store.Candidate, text bool) {
		for index, item := range list {
			entry, exists := byChunk[item.Item.ChunkID]
			if !exists {
				entry = &fusedCandidate{candidate: item}
				byChunk[item.Item.ChunkID] = entry
			}
			entry.score += 1 / float64(rrfConstant+index+1)
			if text {
				entry.fromText = true
				if !exists {
					entry.candidate = item
				}
			} else {
				entry.fromVector = true
				if exists {
					entry.candidate.VectorSimilarity = item.VectorSimilarity
				}
			}
		}
	}
	add(textCandidates, true)
	add(vectorCandidates, false)
	result := make([]fusedCandidate, 0, len(byChunk))
	for _, entry := range byChunk {
		result = append(result, *entry)
	}
	sort.SliceStable(result, func(left, right int) bool {
		if result[left].score != result[right].score {
			return result[left].score > result[right].score
		}
		if result[left].candidate.Item.ExternalID != result[right].candidate.Item.ExternalID {
			return result[left].candidate.Item.ExternalID < result[right].candidate.Item.ExternalID
		}
		if result[left].candidate.Ordinal != result[right].candidate.Ordinal {
			return result[left].candidate.Ordinal < result[right].candidate.Ordinal
		}
		return result[left].candidate.Item.ChunkID < result[right].candidate.Item.ChunkID
	})
	return result
}

func textFusedCandidates(candidates []store.Candidate) []fusedCandidate {
	result := make([]fusedCandidate, 0, len(candidates))
	for _, candidate := range candidates {
		result = append(result, fusedCandidate{
			candidate: candidate,
			fromText:  true,
		})
	}
	return result
}

func (s *Searcher) qualityItems(
	candidates []fusedCandidate,
	terms retrieval.QueryTerms,
	query string,
	limit int,
) ([]domain.SearchItem, bool) {
	selected, lowConfidence := s.quality.selectCandidates(terms, candidates, limit)
	items := make([]domain.SearchItem, 0, len(selected))
	for _, candidate := range selected {
		item := candidate.fused.candidate.Item
		item.Snippet = makeSnippet(item, query, candidate.fused.fromText)
		items = append(items, item)
	}
	return items, lowConfidence
}

func makeSnippet(item domain.SearchItem, query string, textHit bool) string {
	content := strings.Join(strings.Fields(item.Content), " ")
	if content == "" {
		return ""
	}
	runes := []rune(content)
	start := 0
	if textHit {
		if byteIndex := strings.Index(
			strings.ToLower(content),
			strings.ToLower(strings.Join(strings.Fields(query), " ")),
		); byteIndex >= 0 {
			matchRune := utf8.RuneCountInString(content[:byteIndex])
			start = matchRune - 60
			if start < 0 {
				start = 0
			}
		}
	}
	end := start + snippetRunes
	if end > len(runes) {
		end = len(runes)
		if len(runes) > snippetRunes {
			start = len(runes) - snippetRunes
		}
	}
	snippet := string(runes[start:end])
	if !textHit && item.Title != "" {
		snippet = item.Title + "： " + snippet
	}
	if start > 0 {
		snippet = "..." + snippet
	}
	if end < len(runes) {
		snippet += "..."
	}
	return snippet
}

func indexPartialWarning() domain.Warning {
	return domain.Warning{
		Code:    "INDEX_PARTIAL",
		Message: "部分来源尚未完成索引",
	}
}
