package app

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type searchStoreStub struct {
	coverage        domain.Coverage
	coverageSummary domain.EmbeddingProfileSummary
	text            []store.Candidate
	vector          []store.Candidate
	connector       store.ConnectorRecord
	connectorErr    error
	textErr         error
	vectorErr       error
	coverageErr     error
	textInput       store.TextSearchInput
	vectorInput     store.VectorSearchInput
}

func (s *searchStoreStub) Coverage(context.Context, store.CoverageQuery) (domain.Coverage, domain.EmbeddingProfileSummary, error) {
	return s.coverage, s.coverageSummary, s.coverageErr
}

func (s *searchStoreStub) TextSearch(_ context.Context, input store.TextSearchInput) ([]store.Candidate, error) {
	s.textInput = input
	return s.text, s.textErr
}

func (s *searchStoreStub) VectorSearch(_ context.Context, input store.VectorSearchInput) ([]store.Candidate, error) {
	s.vectorInput = input
	return s.vector, s.vectorErr
}

func (s *searchStoreStub) GetConnector(context.Context, string) (store.ConnectorRecord, error) {
	return s.connector, s.connectorErr
}

type embeddingProviderStub struct {
	calls  int
	inputs []string
	vector []float32
	err    error
}

func (p *embeddingProviderStub) Embed(_ context.Context, inputs []string) ([][]float32, error) {
	p.calls++
	p.inputs = append([]string(nil), inputs...)
	if p.err != nil {
		return nil, p.err
	}
	result := make([][]float32, len(inputs))
	for index := range inputs {
		result[index] = p.vector
	}
	return result, nil
}

func candidate(externalID, chunkID string, ordinal int) store.Candidate {
	return store.Candidate{
		Item: domain.SearchItem{
			ChunkID:         chunkID,
			ConnectorID:     "documents",
			SourceKind:      "document",
			ExternalID:      externalID,
			Title:           "文档 " + externalID,
			Path:            []domain.PathSegment{{ID: "folder", Title: "工作"}},
			MIMEType:        "text/markdown",
			HeadingPath:     []string{"章节"},
			Content:         "正文内容 " + externalID + " 足够长用于测试摘要",
			SourceRevision:  "rev-1",
			SourceUpdatedAt: time.Now().UTC(),
		},
		Ordinal: ordinal,
	}
}

func TestSearchFusesTextAndVectorWithRRFDeterministically(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State: "complete",
			Semantic: domain.SemanticCoverage{
				State:              "complete",
				CoveredChunkCount:  2,
				EligibleChunkCount: 2,
			},
		},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
			candidate("b", "chunk-b", 0),
			candidate("c", "chunk-c", 0),
		},
		vector: []store.Candidate{
			candidate("b", "chunk-b", 0),
			candidate("d", "chunk-d", 0),
		},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "  部署问题  ",
		Mode:  "hybrid",
		Limit: 3,
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if result.Query != "部署问题" || result.RequestedMode != "hybrid" || result.RetrievalMode != "hybrid" {
		t.Fatalf("result metadata = %#v", result)
	}
	if len(result.Items) != 3 ||
		result.Items[0].ExternalID != "b" ||
		result.Items[1].ExternalID != "a" ||
		result.Items[2].ExternalID != "d" {
		t.Fatalf("RRF order = %#v", result.Items)
	}
	if provider.calls != 1 || len(provider.inputs) != 1 || provider.inputs[0] != "部署问题" {
		t.Fatalf("provider calls = %d, inputs = %#v", provider.calls, provider.inputs)
	}
	if fake.vectorInput.Profile != "profile-1" || fake.vectorInput.Dimensions != 2 {
		t.Fatalf("vector input = %#v", fake.vectorInput)
	}
	if fake.textInput.Limit < 12 {
		t.Fatalf("candidate limit = %d, want max(limit*4,50)", fake.textInput.Limit)
	}
	for index := range result.Items {
		if result.Items[index].Snippet == "" {
			t.Fatalf("empty snippet: %#v", result.Items[index])
		}
	}
}

func TestSearchDegradesOnQueryEmbeddingFailure(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State: "complete",
			Semantic: domain.SemanticCoverage{
				State:              "complete",
				CoveredChunkCount:  1,
				EligibleChunkCount: 1,
			},
		},
		text: []store.Candidate{candidate("a", "chunk-a", 0)},
	}
	provider := &embeddingProviderStub{err: errors.New("timeout")}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "hybrid",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if result.RetrievalMode != "text" {
		t.Fatalf("retrieval mode = %q", result.RetrievalMode)
	}
	if len(result.Items) != 1 {
		t.Fatalf("text results lost: %#v", result.Items)
	}
	if result.Coverage.Semantic.State != "unavailable" {
		t.Fatalf("semantic state = %q", result.Coverage.Semantic.State)
	}
	if !hasWarning(result.Warnings, "SEMANTIC_UNAVAILABLE") {
		t.Fatalf("warnings = %#v", result.Warnings)
	}
}

func TestSearchModeTextDoesNotCallProviderOrEmitSemanticWarnings(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State: "partial",
			Semantic: domain.SemanticCoverage{
				State:              "partial",
				CoveredChunkCount:  1,
				EligibleChunkCount: 2,
			},
		},
		text: []store.Candidate{candidate("a", "chunk-a", 0)},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if provider.calls != 0 {
		t.Fatalf("provider called %d times in text mode", provider.calls)
	}
	if result.RetrievalMode != "text" {
		t.Fatalf("retrieval mode = %q", result.RetrievalMode)
	}
	if hasWarning(result.Warnings, "SEMANTIC_UNAVAILABLE") ||
		hasWarning(result.Warnings, "SEMANTIC_COVERAGE_PARTIAL") ||
		hasWarning(result.Warnings, "SEMANTIC_NOT_CONFIGURED") {
		t.Fatalf("text mode semantic warnings = %#v", result.Warnings)
	}
	if !hasWarning(result.Warnings, "INDEX_PARTIAL") {
		t.Fatalf("partial index warning missing: %#v", result.Warnings)
	}
}

func TestSearchWithoutEmbeddingProviderIsExplicitlyDisabled(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State: "complete",
			Semantic: domain.SemanticCoverage{
				State: "disabled",
			},
		},
		text: []store.Candidate{candidate("a", "chunk-a", 0)},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "hybrid",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if result.RetrievalMode != "text" ||
		!hasWarning(result.Warnings, "SEMANTIC_NOT_CONFIGURED") {
		t.Fatalf("disabled result = %#v", result)
	}
}

func TestSearchPunctuationOnlyReturnsEmptyWithoutCallingProvider(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State: "complete",
			Semantic: domain.SemanticCoverage{
				State: "disabled",
			},
		},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "！！。",
		Mode:  "hybrid",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 0 || provider.calls != 0 {
		t.Fatalf("punctuation result = %#v, calls = %d", result, provider.calls)
	}
	if hasWarning(result.Warnings, "SEMANTIC_UNAVAILABLE") {
		t.Fatalf("punctuation emitted semantic unavailable: %#v", result.Warnings)
	}
}

func TestSearchValidatesInputsAndConnectorSearchability(t *testing.T) {
	fake := &searchStoreStub{}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	if _, err := searcher.Search(context.Background(), domain.SearchRequest{Query: "   "}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("blank query error = %v", err)
	}
	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: strings.Repeat("字", 501),
	}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("long query error = %v", err)
	}
	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "semantic",
	}); !errors.Is(err, ErrInvalidRetrievalMode) {
		t.Fatalf("mode error = %v", err)
	}
	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Limit: 51,
	}); !errors.Is(err, ErrInvalidLimit) {
		t.Fatalf("limit error = %v", err)
	}

	fake.connectorErr = domain.ErrConnectorNotFound
	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query:       "部署",
		ConnectorID: "missing",
	}); !errors.Is(err, domain.ErrConnectorNotFound) {
		t.Fatalf("missing connector error = %v", err)
	}

	fake.connectorErr = nil
	fake.connector = store.ConnectorRecord{
		ConnectorSummary: domain.ConnectorSummary{
			ID:         "documents",
			Searchable: false,
		},
	}
	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query:       "部署",
		ConnectorID: "documents",
	}); !errors.Is(err, domain.ErrConnectorSearchable) {
		t.Fatalf("disabled connector error = %v", err)
	}
}

func TestSearchAddsPartialCoverageWarnings(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State: "partial",
			Semantic: domain.SemanticCoverage{
				State:              "partial",
				CoveredChunkCount:  1,
				EligibleChunkCount: 2,
			},
		},
		text:   []store.Candidate{candidate("a", "chunk-a", 0)},
		vector: []store.Candidate{candidate("a", "chunk-a", 0)},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{Query: "部署"})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if !hasWarning(result.Warnings, "INDEX_PARTIAL") ||
		!hasWarning(result.Warnings, "SEMANTIC_COVERAGE_PARTIAL") {
		t.Fatalf("warnings = %#v", result.Warnings)
	}
	if len(result.Items) != 1 || result.Items[0].ExternalID != "a" {
		t.Fatalf("duplicate result was not merged: %#v", result.Items)
	}
}

func hasWarning(warnings []domain.Warning, code string) bool {
	for _, warning := range warnings {
		if warning.Code == code {
			return true
		}
	}
	return false
}
