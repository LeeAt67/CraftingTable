package app

import (
	"context"
	"errors"
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/rerank"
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
	rerankCandidateWindow   = 20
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
	Store         SearchStore
	Provider      embedding.Provider
	Profile       embedding.Profile
	Configured    bool
	QueryTimeout  time.Duration
	Quality       *QualityPolicy
	Reranker      rerank.Provider
	RerankTimeout time.Duration
}

type Searcher struct {
	store         SearchStore
	provider      embedding.Provider
	profile       embedding.Profile
	configured    bool
	queryTimeout  time.Duration
	quality       QualityPolicy
	reranker      rerank.Provider
	rerankTimeout time.Duration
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
	rerankTimeout := config.RerankTimeout
	if rerankTimeout <= 0 {
		rerankTimeout = 3 * time.Second
	}
	return &Searcher{
		store:         config.Store,
		provider:      config.Provider,
		profile:       config.Profile,
		configured:    config.Configured,
		queryTimeout:  timeout,
		quality:       quality,
		reranker:      config.Reranker,
		rerankTimeout: rerankTimeout,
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
	terms := retrieval.NewQueryTerms(retrieval.NormalizeQueryTokens(query))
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
		rerankUnavailable, err := s.finishTextOnly(
			ctx,
			&result,
			coverage,
			textCandidates,
			terms,
			query,
			limit,
		)
		if err != nil {
			return domain.SearchResult{}, err
		}
		if rerankUnavailable {
			result.Warnings = append(result.Warnings, rerankUnavailableWarning())
		}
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
		rerankUnavailable, err := s.finishTextOnly(
			ctx,
			&result,
			coverage,
			textCandidates,
			terms,
			query,
			limit,
		)
		if err != nil {
			return domain.SearchResult{}, err
		}
		if rerankUnavailable {
			result.Warnings = append(result.Warnings, rerankUnavailableWarning())
		}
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
		rerankUnavailable, err := s.finishTextOnly(
			ctx,
			&result,
			coverage,
			textCandidates,
			terms,
			query,
			limit,
		)
		if err != nil {
			return domain.SearchResult{}, err
		}
		if rerankUnavailable {
			result.Warnings = append(result.Warnings, rerankUnavailableWarning())
		}
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_UNAVAILABLE",
			Message: "语义检索暂时不可用，当前仅返回关键词结果",
		})
		return result, nil
	}
	fused := fuseCandidates(textCandidates, vectorOutcome.candidates)
	result.RetrievalMode = "hybrid"
	items, lowConfidence, rerankUnavailable, err := s.qualityItems(
		ctx,
		fused,
		terms,
		query,
		limit,
	)
	if err != nil {
		return domain.SearchResult{}, err
	}
	result.Items = items
	result.LowConfidence = lowConfidence
	if rerankUnavailable {
		result.Warnings = append(result.Warnings, rerankUnavailableWarning())
	}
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
	ctx context.Context,
	result *domain.SearchResult,
	coverage domain.Coverage,
	textCandidates []store.Candidate,
	terms retrieval.QueryTerms,
	query string,
	limit int,
) (bool, error) {
	result.Coverage = coverage
	result.RetrievalMode = "text"
	items, lowConfidence, rerankUnavailable, err := s.qualityItems(
		ctx,
		textFusedCandidates(textCandidates),
		terms,
		query,
		limit,
	)
	if err != nil {
		return false, err
	}
	result.Items = items
	result.LowConfidence = lowConfidence
	if coverage.State == "partial" {
		result.Warnings = append(result.Warnings, indexPartialWarning())
	}
	return rerankUnavailable, nil
}

func (s *Searcher) textCandidates(
	ctx context.Context,
	terms retrieval.QueryTerms,
	connectorID string,
	candidateLimit int,
) ([]store.Candidate, error) {
	tokens := terms.Tokens()
	weightedTokens := terms.WeightedTokens()
	primarySource := weightedTokens
	if len(primarySource) == 0 {
		primarySource = tokens
	}
	primaryTokens := primarySource
	if len(tokens) > longQueryTokenThreshold {
		selected := retrieval.SelectAndTokens(primarySource, longQueryAndTokenCount)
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
		pairTokens := weightedTokens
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
	if len(merged) == 0 {
		orTokens := weightedTokens
		if len(orTokens) == 0 {
			orTokens = tokens
		}
		orQuery := retrieval.BuildTSQuery(orTokens)
		if _, attempted := triedQueries[orQuery]; !attempted && orQuery != "" {
			triedQueries[orQuery] = struct{}{}
			orHits, err := s.runTextQuery(
				ctx,
				orQuery,
				connectorID,
				fallbackCandidateCap,
			)
			if err != nil {
				return nil, err
			}
			orHits = orderFallbackCandidates(orHits, terms)
			merged = appendUniqueTextCandidates(merged, orHits, candidateLimit)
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
	ctx context.Context,
	candidates []fusedCandidate,
	terms retrieval.QueryTerms,
	query string,
	limit int,
) ([]domain.SearchItem, bool, bool, error) {
	eligible := s.quality.eligibleCandidates(terms, candidates)
	eligible, rerankUnavailable, err := s.rerankCandidates(ctx, query, eligible, limit)
	if err != nil {
		return nil, false, false, err
	}
	selected, lowConfidence := s.quality.selectWithinLimit(terms, eligible, limit)
	items := make([]domain.SearchItem, 0, len(selected))
	for _, candidate := range selected {
		item := candidate.fused.candidate.Item
		item.Snippet = makeSnippet(item, terms, query, candidate.fused.fromText)
		items = append(items, item)
	}
	return items, lowConfidence, rerankUnavailable, nil
}

func (s *Searcher) rerankCandidates(
	ctx context.Context,
	query string,
	eligible []assessedCandidate,
	limit int,
) ([]assessedCandidate, bool, error) {
	if s.reranker == nil || len(eligible) < 2 {
		return eligible, false, nil
	}
	windowSize := max(limit, rerankCandidateWindow)
	if windowSize > len(eligible) {
		windowSize = len(eligible)
	}
	documents := make([]string, windowSize)
	for index := 0; index < windowSize; index++ {
		item := eligible[index].fused.candidate.Item
		documents[index] = embedding.Input(item.Title, item.HeadingPath, item.Content)
	}
	rerankContext := ctx
	cancel := func() {}
	if s.rerankTimeout > 0 {
		rerankContext, cancel = context.WithTimeout(ctx, s.rerankTimeout)
	}
	scores, err := s.reranker.Rerank(rerankContext, query, documents)
	cancel()
	if err != nil {
		if ctx.Err() != nil {
			return nil, false, ctx.Err()
		}
		return eligible, true, nil
	}
	if ctx.Err() != nil {
		return nil, false, ctx.Err()
	}
	if len(scores) != windowSize {
		return eligible, true, nil
	}
	for _, score := range scores {
		if math.IsNaN(score) || math.IsInf(score, 0) {
			return eligible, true, nil
		}
	}
	type scoredCandidate struct {
		candidate assessedCandidate
		score     float64
	}
	window := make([]scoredCandidate, windowSize)
	for index := 0; index < windowSize; index++ {
		window[index] = scoredCandidate{
			candidate: eligible[index],
			score:     scores[index],
		}
	}
	sort.SliceStable(window, func(left, right int) bool {
		return window[left].score > window[right].score
	})
	ordered := make([]assessedCandidate, 0, len(eligible))
	for _, entry := range window {
		ordered = append(ordered, entry.candidate)
	}
	ordered = append(ordered, eligible[windowSize:]...)
	return ordered, false, nil
}

const snippetLeadRunes = 60

func makeSnippet(
	item domain.SearchItem,
	terms retrieval.QueryTerms,
	query string,
	textHit bool,
) string {
	content := strings.Join(strings.Fields(item.Content), " ")
	if content == "" {
		return ""
	}
	runes := []rune(content)
	start := 0
	end := len(runes)
	if len(runes) > snippetRunes {
		if textHit {
			start = snippetFocusStart(content, terms, query)
		}
		end = start + snippetRunes
		if end > len(runes) {
			end = len(runes)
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

func snippetFocusStart(
	content string,
	terms retrieval.QueryTerms,
	query string,
) int {
	runes := []rune(content)
	maxStart := len(runes) - snippetRunes
	if maxStart <= 0 {
		return 0
	}
	lowerRunes := []rune(strings.ToLower(content))
	if len(lowerRunes) != len(runes) {
		return 0
	}
	clampStart := func(index int) int {
		start := index - snippetLeadRunes
		if start < 0 {
			return 0
		}
		if start > maxStart {
			return maxStart
		}
		return start
	}
	phrase := []rune(strings.ToLower(strings.Join(strings.Fields(query), " ")))
	if len(phrase) > 0 {
		if index := runeIndex(lowerRunes, phrase); index >= 0 {
			return clampStart(index)
		}
	}
	weighted := terms.WeightedTokens()
	candidates := []int{0}
	seenStart := map[int]struct{}{0: {}}
	for _, token := range weighted {
		tokenRunes := []rune(token)
		for _, index := range runeIndexes(lowerRunes, tokenRunes, 4) {
			start := clampStart(index)
			if _, exists := seenStart[start]; exists {
				continue
			}
			seenStart[start] = struct{}{}
			candidates = append(candidates, start)
		}
	}
	if len(candidates) == 1 {
		return 0
	}
	bestStart := 0
	bestScore := -1.0
	for _, start := range candidates {
		window := lowerRunes[start : start+snippetRunes]
		score := 0.0
		for _, token := range weighted {
			if runeIndex(window, []rune(token)) >= 0 {
				score += retrieval.TokenWeight(token)
			}
		}
		if score > bestScore || (score == bestScore && start < bestStart) {
			bestScore = score
			bestStart = start
		}
	}
	return bestStart
}

func runeIndex(haystack []rune, needle []rune) int {
	indexes := runeIndexes(haystack, needle, 1)
	if len(indexes) == 0 {
		return -1
	}
	return indexes[0]
}

func runeIndexes(haystack []rune, needle []rune, limit int) []int {
	if len(needle) == 0 || len(needle) > len(haystack) || limit <= 0 {
		return nil
	}
	found := make([]int, 0, limit)
	for index := 0; index+len(needle) <= len(haystack); index++ {
		matched := true
		for offset := range needle {
			if haystack[index+offset] != needle[offset] {
				matched = false
				break
			}
		}
		if !matched {
			continue
		}
		found = append(found, index)
		if len(found) >= limit {
			break
		}
		index += len(needle) - 1
	}
	return found
}

func indexPartialWarning() domain.Warning {
	return domain.Warning{
		Code:    "INDEX_PARTIAL",
		Message: "部分来源尚未完成索引",
	}
}

func rerankUnavailableWarning() domain.Warning {
	return domain.Warning{
		Code:    "RERANK_UNAVAILABLE",
		Message: "重排服务暂不可用，已保留本地排序",
	}
}
