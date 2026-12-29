package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/rerank"
	"github.com/leeat/craftingtable/services/knowledge/internal/retrieval"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type searchStoreStub struct {
	coverage        domain.Coverage
	coverageSummary domain.EmbeddingProfileSummary
	text            []store.Candidate
	textResponses   [][]store.Candidate
	vector          []store.Candidate
	connector       store.ConnectorRecord
	connectorErr    error
	textErr         error
	vectorErr       error
	coverageErr     error
	textInput       store.TextSearchInput
	textInputs      []store.TextSearchInput
	vectorInput     store.VectorSearchInput
	vectorCalls     int
}

func (s *searchStoreStub) Coverage(context.Context, store.CoverageQuery) (domain.Coverage, domain.EmbeddingProfileSummary, error) {
	return s.coverage, s.coverageSummary, s.coverageErr
}

func (s *searchStoreStub) TextSearch(_ context.Context, input store.TextSearchInput) ([]store.Candidate, error) {
	s.textInput = input
	s.textInputs = append(s.textInputs, input)
	if index := len(s.textInputs) - 1; index < len(s.textResponses) {
		return s.textResponses[index], s.textErr
	}
	return s.text, s.textErr
}

func (s *searchStoreStub) VectorSearch(_ context.Context, input store.VectorSearchInput) ([]store.Candidate, error) {
	s.vectorInput = input
	s.vectorCalls++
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

type rerankProviderStub struct {
	calls     int
	query     string
	documents []string
	scores    []float64
	err       error
	onCall    func(context.Context, string, []string) ([]float64, error)
}

func (p *rerankProviderStub) Rerank(
	ctx context.Context,
	query string,
	documents []string,
) ([]float64, error) {
	p.calls++
	p.query = query
	p.documents = append([]string(nil), documents...)
	if p.onCall != nil {
		return p.onCall(ctx, query, documents)
	}
	if p.err != nil {
		return nil, p.err
	}
	return append([]float64(nil), p.scores...), nil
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

type recallConcurrencyStore struct {
	coverage   domain.Coverage
	textFunc   func(context.Context, store.TextSearchInput) ([]store.Candidate, error)
	vectorFunc func(context.Context, store.VectorSearchInput) ([]store.Candidate, error)
}

func (s *recallConcurrencyStore) Coverage(
	context.Context,
	store.CoverageQuery,
) (domain.Coverage, domain.EmbeddingProfileSummary, error) {
	return s.coverage, domain.EmbeddingProfileSummary{}, nil
}

func (s *recallConcurrencyStore) TextSearch(
	ctx context.Context,
	input store.TextSearchInput,
) ([]store.Candidate, error) {
	return s.textFunc(ctx, input)
}

func (s *recallConcurrencyStore) VectorSearch(
	ctx context.Context,
	input store.VectorSearchInput,
) ([]store.Candidate, error) {
	return s.vectorFunc(ctx, input)
}

func (s *recallConcurrencyStore) GetConnector(
	context.Context,
	string,
) (store.ConnectorRecord, error) {
	return store.ConnectorRecord{}, nil
}

type controlledEmbeddingProvider struct {
	embed func(context.Context, []string) ([][]float32, error)
}

func (p *controlledEmbeddingProvider) Embed(
	ctx context.Context,
	inputs []string,
) ([][]float32, error) {
	return p.embed(ctx, inputs)
}

func candidate(externalID, chunkID string, ordinal int) store.Candidate {
	return store.Candidate{
		Item: domain.SearchItem{
			ChunkID:         chunkID,
			ConnectorID:     "documents",
			SourceKind:      "document",
			ExternalID:      externalID,
			Title:           "文档 " + externalID + " 部署",
			Path:            []domain.PathSegment{{ID: "folder", Title: "工作"}},
			MIMEType:        "text/markdown",
			HeadingPath:     []string{"章节"},
			Content:         "正文内容 部署问题 部署 " + externalID + " 足够长用于测试摘要",
			SourceRevision:  "rev-1",
			SourceUpdatedAt: time.Now().UTC(),
		},
		Ordinal:          ordinal,
		VectorSimilarity: 0.8,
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
	if fake.vectorCalls != 0 {
		t.Fatalf("vector search called %d times after embedding failure", fake.vectorCalls)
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
	if fake.vectorCalls != 0 {
		t.Fatalf("vector search called %d times in text mode", fake.vectorCalls)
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
	if fake.vectorCalls != 0 {
		t.Fatalf("vector search called %d times without embedding provider", fake.vectorCalls)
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
	if !result.LowConfidence {
		t.Fatal("empty punctuation result must be low confidence")
	}
	if hasWarning(result.Warnings, "SEMANTIC_UNAVAILABLE") {
		t.Fatalf("punctuation emitted semantic unavailable: %#v", result.Warnings)
	}
}

func TestSearchTextModeAppliesQualityAndMarksLowConfidence(t *testing.T) {
	irrelevant := store.Candidate{
		Item: domain.SearchItem{
			ChunkID:     "chunk-noise",
			ConnectorID: "documents",
			ExternalID:  "noise",
			Title:       "团建通知",
			Content:     "周五下午团建活动安排",
		},
	}
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text:     []store.Candidate{irrelevant},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "供应链管理",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 0 {
		t.Fatalf("off-topic candidate survived quality filtering: %#v", result.Items)
	}
	if !result.LowConfidence {
		t.Fatal("filtered empty result must be low confidence")
	}
}

func TestSearchHybridDropsPureVectorNoise(t *testing.T) {
	noise := candidate("noise", "chunk-noise", 0)
	noise.Item.Content = "供应链管理"
	noise.VectorSimilarity = 0.30
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		vector:   []store.Candidate{noise},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "供应链管理",
		Mode:  "hybrid",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if result.RetrievalMode != "hybrid" {
		t.Fatalf("retrievalMode = %q", result.RetrievalMode)
	}
	if len(result.Items) != 0 || !result.LowConfidence {
		t.Fatalf("pure vector noise result = %#v", result)
	}
}

func TestSearchUsesInjectedQualityPolicy(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text: []store.Candidate{
			candidate("same", "chunk-1", 0),
			candidate("same", "chunk-2", 1),
		},
	}
	policy := DefaultQualityPolicy()
	policy.MaxChunksPerSource = 1
	searcher := NewSearcher(SearcherConfig{
		Store:   fake,
		Quality: &policy,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 1 {
		t.Fatalf("injected per-source limit produced %d items", len(result.Items))
	}
}

func TestSearchShortQueryUsesControlledAndAsPrimary(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text:     []store.Candidate{candidate("a", "chunk-a", 0)},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署问题",
		Mode:  "text",
	}); err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) == 0 {
		t.Fatal("text search was not called")
	}
	want := "'部署' & '署问' & '问题'"
	if got := fake.textInputs[0].TSQuery; got != want {
		t.Fatalf("primary query = %q, want %q", got, want)
	}
}

func TestSearchLongQuerySelectsAnchorPrioritizedAndTerms(t *testing.T) {
	query := "请帮我整理一下供应链管理库存周转预测算法的历史方案和目前进展以及后续优化计划 Muse 架构评审"
	tokens := retrieval.NormalizeQueryTokens(query)
	if len(tokens) <= 15 {
		t.Fatalf("test query has only %d tokens: %#v", len(tokens), tokens)
	}
	fake := &searchStoreStub{coverage: domain.Coverage{State: "complete"}}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: query,
		Mode:  "text",
	}); err != nil {
		t.Fatalf("Search: %v", err)
	}
	selected := retrieval.SelectAndTokens(tokens, 2)
	want := retrieval.BuildAndTSQuery(selected)
	if len(selected) != 2 || selected[0] != "muse" {
		t.Fatalf("selected tokens = %#v", selected)
	}
	if got := fake.textInputs[0].TSQuery; got != want || strings.Contains(got, " | ") {
		t.Fatalf("primary query = %q, want %q", got, want)
	}
}

func TestSearchFallsBackToAnchorThenAdjacentPairsAndDeduplicates(t *testing.T) {
	muse := candidate("muse", "chunk-muse", 0)
	muse.Item.Title = "Muse 会议议程"
	muse.Item.Content = "Muse 主动智能架构评审"
	generic := candidate("generic", "chunk-generic", 0)
	generic.Item.Title = "低代码平台"
	generic.Item.Content = "低代码平台的主动智能架构设计"

	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		textResponses: [][]store.Candidate{
			{},
			{muse},
			{muse, generic},
		},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "Muse 主动智能 架构",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) != 3 {
		t.Fatalf("text calls = %#v", fake.textInputs)
	}
	if got := fake.textInputs[1].TSQuery; got != "'muse'" || fake.textInputs[1].Limit != 500 {
		t.Fatalf("anchor fallback = %#v", fake.textInputs[1])
	}
	weighted := retrieval.NewQueryTerms(retrieval.NormalizeTokens("Muse 主动智能 架构")).WeightedTokens()
	if got := fake.textInputs[2].TSQuery; got != retrieval.BuildAdjacentAndOrTSQuery(weighted, 3) ||
		fake.textInputs[2].Limit != 500 {
		t.Fatalf("adjacent fallback = %#v", fake.textInputs[2])
	}
	if len(result.Items) != 1 || result.Items[0].ChunkID != "chunk-muse" {
		t.Fatalf("fallback result = %#v", result.Items)
	}
}

func TestSearchAdjacentFallbackWithoutAnchorsOrdersByCoverage(t *testing.T) {
	lower := candidate("lower", "chunk-lower", 0)
	lower.Item.Title = ""
	lower.Item.Content = "供应链"
	higher := candidate("higher", "chunk-higher", 0)
	higher.Item.Title = ""
	higher.Item.Content = "供应链管"

	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		textResponses: [][]store.Candidate{
			{},
			{lower, higher},
		},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "供应链管理",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) != 2 {
		t.Fatalf("text calls = %#v", fake.textInputs)
	}
	if got := fake.textInputs[1].TSQuery; got == "" || fake.textInputs[1].Limit != 500 {
		t.Fatalf("fallback input = %#v", fake.textInputs[1])
	}
	if len(result.Items) != 2 || result.Items[0].ChunkID != "chunk-higher" {
		t.Fatalf("coverage order = %#v", result.Items)
	}
}

func TestSearchSkipsDuplicateSingleTokenFallbackQuery(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
		},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
	}); err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) != 1 {
		t.Fatalf("duplicate fallback query was not skipped: %#v", fake.textInputs)
	}
}

func TestSearchHybridRunsTextAndVectorRecallConcurrently(t *testing.T) {
	var (
		textStarted   = make(chan struct{})
		textRelease   = make(chan struct{})
		embedStarted  = make(chan struct{})
		embedRelease  = make(chan struct{})
		vectorStarted = make(chan struct{})
		vectorRelease = make(chan struct{})
		textOnce      sync.Once
		embedOnce     sync.Once
		vectorOnce    sync.Once
	)
	releaseText := func() {
		textOnce.Do(func() { close(textRelease) })
	}
	releaseEmbed := func() {
		embedOnce.Do(func() { close(embedRelease) })
	}
	releaseVector := func() {
		vectorOnce.Do(func() { close(vectorRelease) })
	}
	defer releaseText()
	defer releaseEmbed()
	defer releaseVector()

	textCalls := 0
	vectorHit := candidate("vector", "chunk-vector", 0)
	vectorHit.Item.Content = "部署问题 部署"
	vectorHit.VectorSimilarity = 0.8
	store := &recallConcurrencyStore{
		coverage: domain.Coverage{State: "complete"},
		textFunc: func(ctx context.Context, _ store.TextSearchInput) ([]store.Candidate, error) {
			textCalls++
			if textCalls == 1 {
				close(textStarted)
				select {
				case <-textRelease:
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			return []store.Candidate{candidate("text", "chunk-text", 0)}, nil
		},
		vectorFunc: func(ctx context.Context, _ store.VectorSearchInput) ([]store.Candidate, error) {
			close(vectorStarted)
			select {
			case <-vectorRelease:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
			return []store.Candidate{vectorHit}, nil
		},
	}
	provider := &controlledEmbeddingProvider{
		embed: func(ctx context.Context, _ []string) ([][]float32, error) {
			close(embedStarted)
			select {
			case <-embedRelease:
				return [][]float32{{0.1, 0.2}}, nil
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		},
	}
	searcher := NewSearcher(SearcherConfig{
		Store:      store,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	type result struct {
		value domain.SearchResult
		err   error
	}
	resultCh := make(chan result, 1)
	go func() {
		value, err := searcher.Search(context.Background(), domain.SearchRequest{
			Query: "部署问题",
			Mode:  "hybrid",
		})
		resultCh <- result{value: value, err: err}
	}()

	waitSignal(t, textStarted, "text recall")
	waitSignal(t, embedStarted, "query embedding")
	releaseEmbed()
	waitSignal(t, vectorStarted, "vector recall while text is still running")
	releaseVector()
	releaseText()

	var completed result
	select {
	case completed = <-resultCh:
	case <-time.After(time.Second):
		t.Fatal("hybrid search did not complete")
	}
	if completed.err != nil {
		t.Fatalf("Search: %v", completed.err)
	}
	if completed.value.RetrievalMode != "hybrid" || len(completed.value.Items) != 2 {
		t.Fatalf("hybrid result = %#v", completed.value)
	}
}

func TestSearchHybridTextFailureCancelsVectorTask(t *testing.T) {
	textErr := errors.New("text database unavailable")
	textStarted := make(chan struct{})
	embedStarted := make(chan struct{})
	embedCanceled := make(chan struct{})
	vectorCalled := make(chan struct{})
	releaseTextFailure := make(chan struct{})
	var releaseOnce sync.Once
	releaseTextErr := func() {
		releaseOnce.Do(func() { close(releaseTextFailure) })
	}
	defer releaseTextErr()

	store := &recallConcurrencyStore{
		coverage: domain.Coverage{State: "complete"},
		textFunc: func(ctx context.Context, _ store.TextSearchInput) ([]store.Candidate, error) {
			close(textStarted)
			select {
			case <-releaseTextFailure:
				return nil, textErr
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		},
		vectorFunc: func(context.Context, store.VectorSearchInput) ([]store.Candidate, error) {
			close(vectorCalled)
			return nil, nil
		},
	}
	provider := &controlledEmbeddingProvider{
		embed: func(ctx context.Context, _ []string) ([][]float32, error) {
			close(embedStarted)
			<-ctx.Done()
			close(embedCanceled)
			return nil, ctx.Err()
		},
	}
	searcher := NewSearcher(SearcherConfig{
		Store:      store,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	type result struct {
		value domain.SearchResult
		err   error
	}
	resultCh := make(chan result, 1)
	go func() {
		value, err := searcher.Search(context.Background(), domain.SearchRequest{
			Query: "部署",
			Mode:  "hybrid",
		})
		resultCh <- result{value: value, err: err}
	}()
	waitSignal(t, textStarted, "text recall")
	waitSignal(t, embedStarted, "query embedding")
	releaseTextErr()
	waitSignal(t, embedCanceled, "vector task cancellation")

	select {
	case completed := <-resultCh:
		if !errors.Is(completed.err, textErr) {
			t.Fatalf("error = %v, want %v", completed.err, textErr)
		}
	case <-time.After(time.Second):
		t.Fatal("search did not return text error")
	}
	select {
	case <-vectorCalled:
		t.Fatal("vector search ran after text failure")
	default:
	}
}

func TestSearchHybridVectorDatabaseFailureReturnsError(t *testing.T) {
	vectorErr := errors.New("vector database unavailable")
	fake := &searchStoreStub{
		coverage:  domain.Coverage{State: "complete"},
		text:      []store.Candidate{candidate("text", "chunk-text", 0)},
		vectorErr: vectorErr,
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	_, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "hybrid",
	})
	if !errors.Is(err, vectorErr) {
		t.Fatalf("error = %v, want %v", err, vectorErr)
	}
}

func waitSignal(t *testing.T, signal <-chan struct{}, label string) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(time.Second):
		t.Fatalf("timed out waiting for %s", label)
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

func TestSearchNaturalLanguageQuestionUsesWeightedAndPrimary(t *testing.T) {
	doc := candidate("deploy", "chunk-deploy", 0)
	doc.Item.Title = "部署故障排查手册"
	doc.Item.HeadingPath = []string{"部署故障排查"}
	doc.Item.Content = "部署失败最常见的原因是数据库连接池耗尽。"
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text:     []store.Candidate{doc},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "请介绍一下部署失败的原因",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) != 2 {
		t.Fatalf("text calls = %#v", fake.textInputs)
	}
	want := "'部署' & '署失' & '失败'"
	if got := fake.textInputs[0].TSQuery; got != want {
		t.Fatalf("primary query = %q, want %q", got, want)
	}
	weighted := retrieval.NewQueryTerms(retrieval.NormalizeQueryTokens("请介绍一下部署失败的原因")).WeightedTokens()
	if got := fake.textInputs[1].TSQuery; got == retrieval.BuildTSQuery(weighted) {
		t.Fatalf("OR last resort ran after a strict hit: %#v", fake.textInputs)
	}
	if len(result.Items) != 1 || result.LowConfidence {
		t.Fatalf("result = %#v", result)
	}
}

func TestSearchQuestionFallsBackToControlledOrOnlyWhenStrictStagesAreEmpty(t *testing.T) {
	doc := candidate("deploy", "chunk-deploy", 0)
	doc.Item.Title = "部署故障排查手册"
	doc.Item.HeadingPath = []string{"部署故障排查"}
	doc.Item.Content = "部署失败最常见的原因是数据库连接池耗尽。"
	fake := &searchStoreStub{
		coverage:      domain.Coverage{State: "complete"},
		textResponses: [][]store.Candidate{{}, {}, {doc}},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "为什么部署会失败",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) != 3 {
		t.Fatalf("text calls = %#v", fake.textInputs)
	}
	want := "'部署' | '署会' | '会失' | '失败'"
	if got := fake.textInputs[2].TSQuery; got != want || fake.textInputs[2].Limit != 500 {
		t.Fatalf("last resort input = %#v", fake.textInputs[2])
	}
	if len(result.Items) != 1 || result.LowConfidence {
		t.Fatalf("result = %#v", result)
	}
}

func TestSearchOrLastResortStillAppliesQualityFloor(t *testing.T) {
	weak := candidate("weak", "chunk-weak", 0)
	weak.Item.Title = "团建通知"
	weak.Item.HeadingPath = []string{"活动"}
	weak.Item.Content = "周五下午部署一场团建活动安排"
	fake := &searchStoreStub{
		coverage:      domain.Coverage{State: "complete"},
		textResponses: [][]store.Candidate{{}, {}, {weak}},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "为什么部署会失败",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 0 || !result.LowConfidence {
		t.Fatalf("weak OR candidate survived: %#v", result)
	}
}

func TestSearchOrLastResortSkippedWhenStrictStageReturnsRows(t *testing.T) {
	fake := &searchStoreStub{
		coverage:      domain.Coverage{State: "complete"},
		textResponses: [][]store.Candidate{{candidate("deploy", "chunk-deploy", 0)}},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	if _, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "为什么部署会失败",
		Mode:  "text",
	}); err != nil {
		t.Fatalf("Search: %v", err)
	}
	weighted := retrieval.NewQueryTerms(retrieval.NormalizeQueryTokens("为什么部署会失败")).WeightedTokens()
	if len(fake.textInputs) != 2 {
		t.Fatalf("OR stage ran after a strict hit: %#v", fake.textInputs)
	}
	for _, input := range fake.textInputs {
		if input.TSQuery == retrieval.BuildTSQuery(weighted) {
			t.Fatalf("OR stage ran after a strict hit: %#v", fake.textInputs)
		}
	}
}

func TestSearchFillerOnlyQueryReturnsEmptyWithoutStoreOrProvider(t *testing.T) {
	fake := &searchStoreStub{coverage: domain.Coverage{State: "complete"}}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "请问一下",
		Mode:  "hybrid",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(fake.textInputs) != 0 || provider.calls != 0 || !result.LowConfidence {
		t.Fatalf("filler result = %#v, calls = %#v/%d", result, fake.textInputs, provider.calls)
	}
}

func TestSearchSnippetFocusesOnBestWeightedWindow(t *testing.T) {
	doc := candidate("long", "chunk-long", 0)
	doc.Item.Title = "运维手册"
	doc.Item.HeadingPath = []string{"部署故障排查"}
	doc.Item.Content = strings.Repeat("背景说明", 100) + "部署失败时先检查数据库连接池，并确认重试策略。" + strings.Repeat("补充", 80)
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text:     []store.Candidate{doc},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署失败怎么排查",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 1 {
		t.Fatalf("items = %#v", result.Items)
	}
	snippet := result.Items[0].Snippet
	if !strings.Contains(snippet, "部署失败") {
		t.Fatalf("snippet did not focus on match: %q", snippet)
	}
	if !strings.HasPrefix(snippet, "...") || !strings.HasSuffix(snippet, "...") {
		t.Fatalf("expected ellipses on both sides: %q", snippet)
	}
}

func TestSearchShortChunkSnippetIsReturnedWhole(t *testing.T) {
	doc := candidate("short", "chunk-short", 0)
	doc.Item.Title = "部署记录"
	doc.Item.HeadingPath = []string{"排查"}
	doc.Item.Content = strings.Repeat("甲", 80) + "部署失败时先检查端口。"
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		text:     []store.Candidate{doc},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署失败",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if got := result.Items[0].Snippet; got != doc.Item.Content {
		t.Fatalf("short snippet = %q, want whole content", got)
	}
}

func TestSearchVectorOnlySnippetKeepsTitlePrefixAndLeadingWindow(t *testing.T) {
	doc := candidate("vector", "chunk-vector", 0)
	doc.Item.Title = "架构说明"
	doc.Item.Content = "系统由三个服务组成。"
	doc.VectorSimilarity = 0.8
	fake := &searchStoreStub{
		coverage: domain.Coverage{State: "complete"},
		vector:   []store.Candidate{doc},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2}}
	searcher := NewSearcher(SearcherConfig{
		Store:      fake,
		Provider:   provider,
		Profile:    embedding.Profile{ID: "profile-1", Dimensions: 2},
		Configured: true,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "系统组成",
		Mode:  "hybrid",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 1 {
		t.Fatalf("items = %#v", result.Items)
	}
	if got := result.Items[0].Snippet; !strings.HasPrefix(got, "架构说明： ") {
		t.Fatalf("vector snippet = %q", got)
	}
}

func TestSearchReranksQualityApprovedCandidatesBeforeTruncation(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
			candidate("b", "chunk-b", 1),
			candidate("c", "chunk-c", 2),
		},
	}
	reranker := &rerankProviderStub{scores: []float64{0.1, 0.95, 0.4}}
	searcher := NewSearcher(SearcherConfig{
		Store:         fake,
		Reranker:      reranker,
		RerankTimeout: time.Second,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
		Limit: 2,
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if reranker.calls != 1 || reranker.query != "部署" || len(reranker.documents) != 3 {
		t.Fatalf("rerank call = %#v", reranker)
	}
	want := []string{"b", "c"}
	got := make([]string, 0, len(result.Items))
	for _, item := range result.Items {
		got = append(got, item.ExternalID)
	}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("reranked order = %#v, want %#v", got, want)
	}
	if hasWarning(result.Warnings, "RERANK_UNAVAILABLE") {
		t.Fatalf("unexpected rerank warning: %#v", result.Warnings)
	}
	if !strings.Contains(reranker.documents[0], "正文内容 部署问题 部署 a") {
		t.Fatalf("rerank document missing content: %q", reranker.documents[0])
	}
}

func TestSearchRerankFailureKeepsLocalOrderAndAddsWarning(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
			candidate("b", "chunk-b", 1),
		},
	}
	reranker := &rerankProviderStub{err: rerank.ErrUnavailable}
	searcher := NewSearcher(SearcherConfig{
		Store:         fake,
		Reranker:      reranker,
		RerankTimeout: time.Second,
	})

	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 2 || result.Items[0].ExternalID != "a" ||
		result.Items[1].ExternalID != "b" {
		t.Fatalf("local order was not preserved: %#v", result.Items)
	}
	if !hasWarning(result.Warnings, "RERANK_UNAVAILABLE") {
		t.Fatalf("missing rerank warning: %#v", result.Warnings)
	}
}

func TestSearchRerankPropagatesCallerCancellation(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
			candidate("b", "chunk-b", 1),
		},
	}
	ctx, cancel := context.WithCancel(context.Background())
	reranker := &rerankProviderStub{
		onCall: func(context.Context, string, []string) ([]float64, error) {
			cancel()
			return nil, ctx.Err()
		},
	}
	searcher := NewSearcher(SearcherConfig{
		Store:         fake,
		Reranker:      reranker,
		RerankTimeout: time.Second,
	})
	_, err := searcher.Search(ctx, domain.SearchRequest{Query: "部署", Mode: "text"})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
	if reranker.calls != 1 {
		t.Fatalf("rerank calls = %d", reranker.calls)
	}
}

func TestSearchWithoutRerankerDoesNotCallOrWarn(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
			candidate("b", "chunk-b", 1),
		},
	}
	searcher := NewSearcher(SearcherConfig{Store: fake, Reranker: nil})
	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(result.Items) != 2 || hasWarning(result.Warnings, "RERANK_UNAVAILABLE") {
		t.Fatalf("disabled reranker changed result: %#v", result)
	}
}

func TestSearchRerankSeesOnlyQualityApprovedCandidates(t *testing.T) {
	goodOne := candidate("good-1", "chunk-good-1", 0)
	goodOne.Item.Title = "Muse 会议议程"
	goodOne.Item.Content = "Muse 主动智能架构评审"
	goodTwo := candidate("good-2", "chunk-good-2", 1)
	goodTwo.Item.Title = "Muse 项目记录"
	goodTwo.Item.Content = "Muse 架构演进计划"
	bad := candidate("bad", "chunk-bad", 2)
	bad.Item.Title = "普通文档"
	bad.Item.Content = "无关正文"
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: []store.Candidate{goodOne, bad, goodTwo},
	}
	reranker := &rerankProviderStub{scores: []float64{0.2, 0.9}}
	searcher := NewSearcher(SearcherConfig{
		Store:         fake,
		Reranker:      reranker,
		RerankTimeout: time.Second,
	})
	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "Muse",
		Mode:  "text",
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(reranker.documents) != 2 {
		t.Fatalf("rerank documents = %#v, want only quality-approved candidates", reranker.documents)
	}
	for _, document := range reranker.documents {
		if strings.Contains(document, "无关正文") {
			t.Fatalf("rejected candidate entered rerank: %q", document)
		}
	}
	if len(result.Items) != 2 || result.Items[0].ExternalID != "good-2" {
		t.Fatalf("reranked items = %#v", result.Items)
	}
}

func TestSearchRerankKeepsLocalOrderForEqualScores(t *testing.T) {
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: []store.Candidate{
			candidate("a", "chunk-a", 0),
			candidate("b", "chunk-b", 1),
			candidate("c", "chunk-c", 2),
		},
	}
	reranker := &rerankProviderStub{scores: []float64{0.5, 0.5, 0.5}}
	searcher := NewSearcher(SearcherConfig{
		Store:         fake,
		Reranker:      reranker,
		RerankTimeout: time.Second,
	})
	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
		Limit: 3,
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	got := make([]string, 0, len(result.Items))
	for _, item := range result.Items {
		got = append(got, item.ExternalID)
	}
	if want := []string{"a", "b", "c"}; !equalStrings(got, want) {
		t.Fatalf("equal-score order = %#v, want %#v", got, want)
	}
}

func TestSearchRerankWindowIsBoundedBeforeLimitTruncation(t *testing.T) {
	text := make([]store.Candidate, 0, 25)
	for index := 0; index < 25; index++ {
		id := fmt.Sprintf("doc-%02d", index)
		text = append(text, candidate(id, "chunk-"+id, index))
	}
	fake := &searchStoreStub{
		coverage: domain.Coverage{
			State:    "complete",
			Semantic: domain.SemanticCoverage{State: "disabled"},
		},
		text: text,
	}
	scores := make([]float64, 20)
	for index := range scores {
		scores[index] = float64(index) / 100
	}
	reranker := &rerankProviderStub{scores: scores}
	searcher := NewSearcher(SearcherConfig{
		Store:         fake,
		Reranker:      reranker,
		RerankTimeout: time.Second,
	})
	result, err := searcher.Search(context.Background(), domain.SearchRequest{
		Query: "部署",
		Mode:  "text",
		Limit: 2,
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(reranker.documents) != 20 {
		t.Fatalf("rerank window = %d, want 20", len(reranker.documents))
	}
	if len(result.Items) != 2 || result.Items[0].ExternalID != "doc-19" {
		t.Fatalf("reranked top results = %#v", result.Items)
	}
}
