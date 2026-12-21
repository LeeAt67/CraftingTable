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
	defaultSearchLimit = 10
	maxSearchLimit     = 50
	maxQueryRunes      = 500
	rrfConstant        = 60
	snippetRunes       = 240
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
}

type Searcher struct {
	store        SearchStore
	provider     embedding.Provider
	profile      embedding.Profile
	configured   bool
	queryTimeout time.Duration
}

func NewSearcher(config SearcherConfig) *Searcher {
	timeout := config.QueryTimeout
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	return &Searcher{
		store:        config.Store,
		provider:     config.Provider,
		profile:      config.Profile,
		configured:   config.Configured,
		queryTimeout: timeout,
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
	tokens := retrieval.NormalizeTokens(query)
	result := domain.SearchResult{
		Query:         query,
		RequestedMode: mode,
		Items:         []domain.SearchItem{},
		Coverage:      coverage,
		Warnings:      make([]domain.Warning, 0),
	}
	if len(tokens) == 0 {
		result.RetrievalMode = "text"
		if coverage.State == "partial" {
			result.Warnings = append(result.Warnings, indexPartialWarning())
		}
		return result, nil
	}

	candidateLimit := limit * 4
	if candidateLimit < 50 {
		candidateLimit = 50
	}
	textCandidates, err := s.store.TextSearch(ctx, store.TextSearchInput{
		TSQuery:     retrieval.BuildTSQuery(tokens),
		ConnectorID: connectorID,
		Limit:       candidateLimit,
	})
	if err != nil {
		return domain.SearchResult{}, err
	}
	if mode == "text" {
		result.RetrievalMode = "text"
		result.Items = buildItems(textCandidates, query, limit)
		if coverage.State == "partial" {
			result.Warnings = append(result.Warnings, indexPartialWarning())
		}
		return result, nil
	}
	if !s.configured || s.provider == nil || s.profile.ID == "" || s.profile.Dimensions <= 0 {
		result.RetrievalMode = "text"
		result.Items = buildItems(textCandidates, query, limit)
		if coverage.State == "partial" {
			result.Warnings = append(result.Warnings, indexPartialWarning())
		}
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_NOT_CONFIGURED",
			Message: "Embedding 未配置，当前仅执行关键词检索",
		})
		return result, nil
	}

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
		coverage.Semantic.State = "unavailable"
		result.Coverage = coverage
		result.RetrievalMode = "text"
		result.Items = buildItems(textCandidates, query, limit)
		if coverage.State == "partial" {
			result.Warnings = append(result.Warnings, indexPartialWarning())
		}
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_UNAVAILABLE",
			Message: "语义检索暂时不可用，当前仅返回关键词结果",
		})
		return result, nil
	}
	queryVector, err := store.FormatVector(vectors[0])
	if err != nil {
		coverage.Semantic.State = "unavailable"
		result.Coverage = coverage
		result.RetrievalMode = "text"
		result.Items = buildItems(textCandidates, query, limit)
		result.Warnings = append(result.Warnings, domain.Warning{
			Code:    "SEMANTIC_UNAVAILABLE",
			Message: "语义检索暂时不可用，当前仅返回关键词结果",
		})
		return result, nil
	}
	vectorCandidates, err := s.store.VectorSearch(ctx, store.VectorSearchInput{
		Profile:     s.profile.ID,
		Dimensions:  s.profile.Dimensions,
		Vector:      queryVector,
		ConnectorID: connectorID,
		Limit:       candidateLimit,
	})
	if err != nil {
		return domain.SearchResult{}, err
	}
	fused := fuseCandidates(textCandidates, vectorCandidates)
	result.RetrievalMode = "hybrid"
	result.Items = buildFusedItems(fused, query, limit)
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

type fusedCandidate struct {
	candidate store.Candidate
	score     float64
	fromText  bool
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
			} else if exists {
				entry.candidate.VectorSimilarity = item.VectorSimilarity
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

func buildItems(candidates []store.Candidate, query string, limit int) []domain.SearchItem {
	if limit > len(candidates) {
		limit = len(candidates)
	}
	items := make([]domain.SearchItem, 0, limit)
	for _, candidate := range candidates[:limit] {
		item := candidate.Item
		item.Snippet = makeSnippet(item, query, true)
		items = append(items, item)
	}
	return items
}

func buildFusedItems(candidates []fusedCandidate, query string, limit int) []domain.SearchItem {
	if limit > len(candidates) {
		limit = len(candidates)
	}
	items := make([]domain.SearchItem, 0, limit)
	for _, candidate := range candidates[:limit] {
		item := candidate.candidate.Item
		item.Snippet = makeSnippet(item, query, candidate.fromText)
		items = append(items, item)
	}
	return items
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
