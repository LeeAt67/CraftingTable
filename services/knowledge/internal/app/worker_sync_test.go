package app

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/connector"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/extract"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type connectorStub struct {
	scanCalls int
	openCalls int
	scan      func(context.Context, string) (domain.ScanPage, error)
	open      func(context.Context, domain.SourceRef, string) (domain.SourceContent, error)
}

func (s *connectorStub) ID() string   { return "documents" }
func (s *connectorStub) Kind() string { return "documents" }
func (s *connectorStub) Scan(ctx context.Context, cursor string) (domain.ScanPage, error) {
	s.scanCalls++
	if s.scan != nil {
		return s.scan(ctx, cursor)
	}
	return domain.ScanPage{Complete: true}, nil
}
func (s *connectorStub) Open(ctx context.Context, ref domain.SourceRef, revision string) (domain.SourceContent, error) {
	s.openCalls++
	if s.open != nil {
		return s.open(ctx, ref, revision)
	}
	return domain.SourceContent{Content: []byte("# 标题\n\n正文"), Revision: revision, MIMEType: "text/markdown"}, nil
}

type workerStoreStub struct {
	claim                store.JobClaim
	claimErr             error
	chunks               []domain.Chunk
	missing              []store.EmbeddingChunk
	missingCalls         int
	completeIndex        *store.IndexCompletion
	failure              *store.JobFailure
	saved                []store.EmbeddingWrite
	embeddingCompletion  *store.EmbeddingCompletion
	saveErr              error
	completeIndexErr     error
	completeEmbeddingErr error
}

func (s *workerStoreStub) ClaimNextJob(context.Context, time.Time, time.Duration) (store.JobClaim, error) {
	if s.claimErr != nil {
		return store.JobClaim{}, s.claimErr
	}
	return s.claim, nil
}

func (s *workerStoreStub) CompleteIndex(_ context.Context, completion store.IndexCompletion) error {
	s.completeIndex = &completion
	return s.completeIndexErr
}

func (s *workerStoreStub) FailJob(_ context.Context, failure store.JobFailure) error {
	s.failure = &failure
	return nil
}

func (s *workerStoreStub) ListSourceChunks(context.Context, string) ([]domain.Chunk, error) {
	return s.chunks, nil
}

func (s *workerStoreStub) MissingEmbeddingChunks(context.Context, string, string, int) ([]store.EmbeddingChunk, error) {
	s.missingCalls++
	if s.missingCalls > 1 {
		return []store.EmbeddingChunk{}, nil
	}
	return s.missing, nil
}

func (s *workerStoreStub) SaveEmbeddings(_ context.Context, _ string, _ int, items []store.EmbeddingWrite) error {
	if s.saveErr != nil {
		return s.saveErr
	}
	s.saved = append(s.saved, items...)
	return nil
}

func (s *workerStoreStub) CompleteEmbedding(_ context.Context, completion store.EmbeddingCompletion) error {
	s.embeddingCompletion = &completion
	return s.completeEmbeddingErr
}

func TestWorkerReusesChunksForMetadataOnlyChange(t *testing.T) {
	source := store.SourceRecord{
		ID:              "source-1",
		ConnectorID:     "documents",
		ExternalID:      "doc-1",
		Title:           "新标题",
		Path:            []domain.PathSegment{{ID: "folder", Title: "工作"}},
		MIMEType:        "text/markdown",
		SourceRevision:  "rev-1",
		IndexedRevision: "rev-1",
		IndexedVersion:  "old-version",
		IndexVersion:    domain.IndexVersion,
		ChunkerVersion:  domain.ChunkerVersion,
		DesiredVersion:  "new-version",
	}
	chunk := domain.Chunk{
		ID:          "chunk-1",
		SourceID:    source.ID,
		Version:     "rev-1:1:1",
		Ordinal:     0,
		HeadingPath: []string{"故障排查"},
		Content:     "部署失败时先检查端口。",
		StartOffset: 0,
		EndOffset:   10,
		ContentHash: "hash-1",
	}
	fake := &workerStoreStub{
		claim: store.JobClaim{
			Job: domain.Job{
				ID:            "job-1",
				SourceID:      source.ID,
				Kind:          domain.JobIndex,
				TargetVersion: "new-version",
			},
			Source: source,
		},
		chunks: []domain.Chunk{chunk},
	}
	conn := &connectorStub{}
	worker := NewWorker(WorkerConfig{
		Store:            fake,
		Connectors:       connector.NewRegistry(conn),
		Extractor:        extract.New(),
		EmbeddingProfile: "profile-1",
		EmbeddingEnabled: true,
	})

	processed, err := worker.ProcessNext(context.Background())
	if err != nil || !processed {
		t.Fatalf("ProcessNext = %v, %v", processed, err)
	}
	if conn.openCalls != 0 {
		t.Fatalf("metadata-only change reopened source %d times", conn.openCalls)
	}
	if fake.completeIndex == nil || !fake.completeIndex.MetadataOnly {
		t.Fatalf("completion = %#v", fake.completeIndex)
	}
	if len(fake.completeIndex.Chunks) != 1 || fake.completeIndex.Chunks[0].ID != "chunk-1" {
		t.Fatalf("chunks = %#v", fake.completeIndex.Chunks)
	}
	expectedHash := embedding.HashInput(embedding.Input(source.Title, chunk.HeadingPath, chunk.Content))
	if fake.completeIndex.Chunks[0].EmbeddingInputHash != expectedHash {
		t.Fatalf("embedding hash = %q, want %q", fake.completeIndex.Chunks[0].EmbeddingInputHash, expectedHash)
	}
	if !strings.Contains(fake.completeIndex.Chunks[0].TitleTokens, "标题") {
		t.Fatalf("title tokens = %q", fake.completeIndex.Chunks[0].TitleTokens)
	}
}

func TestWorkerIndexesBodyWhenRevisionChanges(t *testing.T) {
	source := store.SourceRecord{
		ID:              "source-1",
		ConnectorID:     "documents",
		ExternalID:      "doc-1",
		Title:           "部署记录",
		MIMEType:        "text/markdown",
		SourceRevision:  "rev-2",
		IndexedRevision: "rev-1",
		IndexedVersion:  "old-version",
		IndexVersion:    domain.IndexVersion,
		ChunkerVersion:  domain.ChunkerVersion,
		DesiredVersion:  "new-version",
	}
	fake := &workerStoreStub{
		claim: store.JobClaim{
			Job: domain.Job{
				ID:            "job-1",
				SourceID:      source.ID,
				Kind:          domain.JobIndex,
				TargetVersion: "new-version",
			},
			Source: source,
		},
	}
	conn := &connectorStub{
		open: func(context.Context, domain.SourceRef, string) (domain.SourceContent, error) {
			return domain.SourceContent{
				Content:  []byte("# 故障排查\n\n部署失败时先检查端口。"),
				Revision: "rev-2",
				MIMEType: "text/markdown",
			}, nil
		},
	}
	worker := NewWorker(WorkerConfig{
		Store:      fake,
		Connectors: connector.NewRegistry(conn),
		Extractor:  extract.New(),
	})

	processed, err := worker.ProcessNext(context.Background())
	if err != nil || !processed {
		t.Fatalf("ProcessNext = %v, %v", processed, err)
	}
	if conn.openCalls != 1 {
		t.Fatalf("open calls = %d", conn.openCalls)
	}
	if fake.completeIndex == nil || fake.completeIndex.MetadataOnly {
		t.Fatalf("completion = %#v", fake.completeIndex)
	}
	if len(fake.completeIndex.Chunks) != 1 {
		t.Fatalf("chunks = %#v", fake.completeIndex.Chunks)
	}
	if fake.completeIndex.Chunks[0].Content != "部署失败时先检查端口。" {
		t.Fatalf("content = %q", fake.completeIndex.Chunks[0].Content)
	}
	if fake.completeIndex.Chunks[0].HeadingPath[0] != "故障排查" {
		t.Fatalf("heading path = %#v", fake.completeIndex.Chunks[0].HeadingPath)
	}
}

func TestWorkerDeduplicatesEmbeddingInputsAndCompletesBatch(t *testing.T) {
	source := store.SourceRecord{
		ID:             "source-1",
		Title:          "部署记录",
		IndexedVersion: "version-1",
	}
	first := store.EmbeddingChunk{
		Chunk: domain.Chunk{
			ID:                 "chunk-1",
			SourceID:           source.ID,
			HeadingPath:        []string{"故障"},
			Content:            "相同正文",
			EmbeddingInputHash: "hash-1",
		},
		SourceTitle: source.Title,
		InputHash:   "hash-1",
	}
	second := first
	second.Chunk.ID = "chunk-2"
	fake := &workerStoreStub{
		claim: store.JobClaim{
			Job: domain.Job{
				ID:               "job-embed",
				SourceID:         source.ID,
				Kind:             domain.JobEmbed,
				TargetVersion:    "version-1",
				EmbeddingProfile: "profile-1",
			},
			Source: source,
		},
		missing: []store.EmbeddingChunk{first, second},
	}
	provider := &embeddingProviderStub{vector: []float32{0.1, 0.2, 0.3}}
	worker := NewWorker(WorkerConfig{
		Store:               fake,
		Provider:            provider,
		EmbeddingProfile:    "profile-1",
		EmbeddingDimensions: 3,
		EmbeddingEnabled:    true,
		BatchSize:           32,
	})

	processed, err := worker.ProcessNext(context.Background())
	if err != nil || !processed {
		t.Fatalf("ProcessNext = %v, %v", processed, err)
	}
	if provider.calls != 1 || len(provider.inputs) != 1 {
		t.Fatalf("provider calls = %d, inputs = %#v", provider.calls, provider.inputs)
	}
	if len(fake.saved) != 1 || fake.saved[0].InputHash != "hash-1" {
		t.Fatalf("saved = %#v", fake.saved)
	}
	if fake.embeddingCompletion == nil ||
		!fake.embeddingCompletion.WroteVectors ||
		fake.embeddingCompletion.Profile != "profile-1" {
		t.Fatalf("completion = %#v", fake.embeddingCompletion)
	}
}

type blockingEmbeddingProvider struct {
	entered   chan []string
	release   <-chan struct{}
	mu        sync.Mutex
	active    int
	maxActive int
	vector    []float32
}

func (p *blockingEmbeddingProvider) Embed(
	_ context.Context,
	inputs []string,
) ([][]float32, error) {
	p.mu.Lock()
	p.active++
	if p.active > p.maxActive {
		p.maxActive = p.active
	}
	p.mu.Unlock()
	p.entered <- append([]string(nil), inputs...)
	<-p.release
	p.mu.Lock()
	p.active--
	p.mu.Unlock()
	result := make([][]float32, len(inputs))
	for index := range inputs {
		result[index] = p.vector
	}
	return result, nil
}

func (p *blockingEmbeddingProvider) MaxActive() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.maxActive
}

func TestWorkerRunsEmbeddingBatchesWithinConfiguredConcurrency(t *testing.T) {
	source := store.SourceRecord{
		ID:             "source-1",
		Title:          "部署记录",
		IndexedVersion: "version-1",
	}
	missing := make([]store.EmbeddingChunk, 0, 4)
	for _, id := range []string{"chunk-1", "chunk-2", "chunk-3", "chunk-4"} {
		missing = append(missing, store.EmbeddingChunk{
			Chunk: domain.Chunk{
				ID:                 id,
				SourceID:           source.ID,
				Content:            "正文 " + id,
				EmbeddingInputHash: "hash-" + id,
			},
			SourceTitle: source.Title,
			InputHash:   "hash-" + id,
		})
	}
	fake := &workerStoreStub{
		claim: store.JobClaim{
			Job: domain.Job{
				ID:               "job-embed",
				SourceID:         source.ID,
				Kind:             domain.JobEmbed,
				TargetVersion:    "version-1",
				EmbeddingProfile: "profile-1",
			},
			Source: source,
		},
		missing: missing,
	}
	release := make(chan struct{})
	provider := &blockingEmbeddingProvider{
		entered: make(chan []string, 4),
		release: release,
		vector:  []float32{0.1, 0.2, 0.3},
	}
	worker := NewWorker(WorkerConfig{
		Store:                   fake,
		Provider:                provider,
		EmbeddingProfile:        "profile-1",
		EmbeddingDimensions:     3,
		EmbeddingEnabled:        true,
		BatchSize:               2,
		EmbeddingMaxConcurrency: 2,
	})

	done := make(chan error, 1)
	go func() {
		_, err := worker.ProcessNext(context.Background())
		done <- err
	}()
	waitForBatch := func() []string {
		t.Helper()
		select {
		case inputs := <-provider.entered:
			return inputs
		case <-time.After(500 * time.Millisecond):
			close(release)
			<-done
			t.Fatal("worker did not start concurrent embedding batches")
			return nil
		}
	}
	first := waitForBatch()
	second := waitForBatch()
	close(release)
	if err := <-done; err != nil {
		t.Fatalf("ProcessNext: %v", err)
	}

	if provider.MaxActive() != 2 {
		t.Fatalf("max active provider calls = %d, want 2", provider.MaxActive())
	}
	if len(first) != 2 || len(second) != 2 {
		t.Fatalf("batch sizes = %d, %d; want 2, 2", len(first), len(second))
	}
	if len(fake.saved) != 4 {
		t.Fatalf("saved embeddings = %d, want 4", len(fake.saved))
	}
}

func TestWorkerRecordsProviderFailureForRetry(t *testing.T) {
	source := store.SourceRecord{ID: "source-1", IndexedVersion: "version-1"}
	fake := &workerStoreStub{
		claim: store.JobClaim{
			Job: domain.Job{
				ID:               "job-embed",
				SourceID:         source.ID,
				Kind:             domain.JobEmbed,
				EmbeddingProfile: "profile-1",
			},
			Source: source,
		},
		missing: []store.EmbeddingChunk{{
			Chunk:       domain.Chunk{ID: "chunk-1", Content: "正文"},
			SourceTitle: source.Title,
			InputHash:   "hash-1",
		}},
	}
	provider := &embeddingProviderStub{err: embedding.ErrRateLimited}
	worker := NewWorker(WorkerConfig{
		Store:               fake,
		Provider:            provider,
		EmbeddingProfile:    "profile-1",
		EmbeddingDimensions: 3,
		EmbeddingEnabled:    true,
	})

	processed, err := worker.ProcessNext(context.Background())
	if err != nil || !processed {
		t.Fatalf("ProcessNext = %v, %v", processed, err)
	}
	if fake.failure == nil || fake.failure.Permanent || fake.failure.Code != "EMBEDDING_RATE_LIMITED" {
		t.Fatalf("failure = %#v", fake.failure)
	}
}

type syncStoreStub struct {
	connector       store.ConnectorRecord
	applied         []store.ScanApply
	started         int
	connectorFailed *struct {
		kind domain.ConnectorErrorKind
		code string
	}
}

func (s *syncStoreStub) GetConnector(context.Context, string) (store.ConnectorRecord, error) {
	return s.connector, nil
}
func (s *syncStoreStub) MarkScanStarted(context.Context, string, time.Time) error {
	s.started++
	return nil
}
func (s *syncStoreStub) ApplyScan(_ context.Context, apply store.ScanApply) error {
	s.applied = append(s.applied, apply)
	if apply.Complete {
		s.connector.ScanCursor = apply.NextCursor
	}
	return nil
}
func (s *syncStoreStub) MarkConnectorFailure(
	_ context.Context,
	_ string,
	kind domain.ConnectorErrorKind,
	code string,
	_ string,
	_ time.Time,
) error {
	s.connectorFailed = &struct {
		kind domain.ConnectorErrorKind
		code string
	}{kind: kind, code: code}
	return nil
}

func TestSyncerScansPagesAndAppliesOnlyAfterConnectorPage(t *testing.T) {
	fake := &syncStoreStub{
		connector: store.ConnectorRecord{ScanCursor: "cursor-0"},
	}
	conn := &connectorStub{
		scan: func(_ context.Context, cursor string) (domain.ScanPage, error) {
			if cursor == "cursor-0" {
				return domain.ScanPage{
					Changes:    []domain.SourceChange{{Kind: domain.ChangeUpsert, Ref: domain.SourceRef{ExternalID: "a"}}},
					NextCursor: "cursor-1",
					Complete:   false,
				}, nil
			}
			return domain.ScanPage{
				Changes:    []domain.SourceChange{{Kind: domain.ChangeUpsert, Ref: domain.SourceRef{ExternalID: "b"}}},
				NextCursor: "cursor-2",
				Complete:   true,
			}, nil
		},
	}
	syncer := NewSyncer(SyncConfig{
		Store:          fake,
		Connectors:     connector.NewRegistry(conn),
		IndexVersion:   domain.IndexVersion,
		ChunkerVersion: domain.ChunkerVersion,
	})

	if err := syncer.SyncConnector(context.Background(), "documents"); err != nil {
		t.Fatalf("SyncConnector: %v", err)
	}
	if fake.started != 1 || len(fake.applied) != 2 {
		t.Fatalf("started = %d, applied = %d", fake.started, len(fake.applied))
	}
	if fake.applied[0].Complete || !fake.applied[1].Complete ||
		fake.applied[1].NextCursor != "cursor-2" {
		t.Fatalf("applied pages = %#v", fake.applied)
	}
}

func TestSyncerClassifiesConnectorFailureWithoutDeleting(t *testing.T) {
	fake := &syncStoreStub{}
	conn := &connectorStub{
		scan: func(context.Context, string) (domain.ScanPage, error) {
			return domain.ScanPage{}, &domain.ConnectorError{
				Kind: domain.ConnectorAuthRevoked,
				Code: "AUTH_REVOKED",
				Err:  errors.New("unauthorized"),
			}
		},
	}
	syncer := NewSyncer(SyncConfig{
		Store:          fake,
		Connectors:     connector.NewRegistry(conn),
		IndexVersion:   domain.IndexVersion,
		ChunkerVersion: domain.ChunkerVersion,
	})

	err := syncer.SyncConnector(context.Background(), "documents")
	if err == nil {
		t.Fatal("expected connector failure")
	}
	if len(fake.applied) != 0 {
		t.Fatalf("failed scan applied changes: %#v", fake.applied)
	}
	if fake.connectorFailed == nil ||
		fake.connectorFailed.kind != domain.ConnectorAuthRevoked {
		t.Fatalf("connector failure = %#v", fake.connectorFailed)
	}
}

func TestWorkerSnapshotRecordsHeartbeatEvenWhenIdle(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	fake := &workerStoreStub{claimErr: store.ErrNoJob}
	worker := NewWorker(WorkerConfig{
		Store: fake,
		Now:   func() time.Time { return now },
	})

	processed, err := worker.ProcessNext(context.Background())
	if err != nil || processed {
		t.Fatalf("ProcessNext = %v, %v", processed, err)
	}
	heartbeat, active := worker.Snapshot()
	if !heartbeat.Equal(now) || active != 0 {
		t.Fatalf("Snapshot = %v, %d", heartbeat, active)
	}
}
