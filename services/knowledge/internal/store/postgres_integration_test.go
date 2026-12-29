package store

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/retrieval"
)

func integrationStore(t *testing.T) *Postgres {
	t.Helper()
	url := os.Getenv("KNOWLEDGE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("KNOWLEDGE_TEST_DATABASE_URL is unset; PostgreSQL/pgvector integration test skipped")
	}
	ctx := context.Background()
	store, err := Open(ctx, url)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(store.Close)
	if err := store.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return store
}

func resetIntegrationData(t *testing.T, store *Postgres) {
	t.Helper()
	ctx := context.Background()
	if _, err := store.pool.Exec(
		ctx,
		`DELETE FROM knowledge_embeddings WHERE embedding_profile = 'profile-1'`,
	); err != nil {
		t.Fatalf("reset integration embeddings: %v", err)
	}
	if _, err := store.pool.Exec(
		ctx,
		`DELETE FROM knowledge_connectors WHERE id = 'documents'`,
	); err != nil {
		t.Fatalf("reset integration connector: %v", err)
	}
}

func TestPostgresIndexHybridSearchAndDeleteLifecycle(t *testing.T) {
	store := integrationStore(t)
	resetIntegrationData(t, store)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	if err := store.EnsureConnector(ctx, ConnectorConfig{
		ID:          "documents",
		Kind:        "documents",
		DisplayName: "Documents",
		Enabled:     true,
	}); err != nil {
		t.Fatalf("ensure connector: %v", err)
	}

	ref := domain.SourceRef{
		ConnectorID: "documents",
		ExternalID:  "doc-1",
		SourceKind:  "document",
		Title:       "部署记录",
		Path:        []domain.PathSegment{{ID: "folder-1", Title: "工作"}},
		MIMEType:    "text/markdown",
		Revision:    "rev-1",
		UpdatedAt:   now,
	}
	if err := store.ApplyScan(ctx, ScanApply{
		ConnectorID:      "documents",
		Changes:          []domain.SourceChange{{Kind: domain.ChangeUpsert, Ref: ref}},
		NextCursor:       "cursor-1",
		Complete:         true,
		Now:              now,
		IndexVersion:     domain.IndexVersion,
		ChunkerVersion:   domain.ChunkerVersion,
		EmbeddingEnabled: true,
	}); err != nil {
		t.Fatalf("apply scan: %v", err)
	}

	claim, err := store.ClaimNextJob(ctx, now, 30*time.Second)
	if err != nil {
		t.Fatalf("claim index: %v", err)
	}
	if claim.Job.Kind != domain.JobIndex || claim.Source.ExternalID != "doc-1" {
		t.Fatalf("claim = %#v", claim)
	}

	chunk := domain.Chunk{
		ID:          "chunk-1",
		SourceID:    claim.Source.ID,
		Version:     "rev-1:1:1",
		Ordinal:     0,
		HeadingPath: []string{"故障排查"},
		Content:     "部署失败时先检查端口。",
		StartOffset: 0,
		EndOffset:   10,
		ContentHash: "content-hash",
	}
	chunkInput := ChunkInput{
		Chunk:         chunk,
		TitleTokens:   retrieval.TokenText("部署记录"),
		HeadingTokens: retrieval.TokenText("故障排查"),
		PathTokens:    retrieval.TokenText("工作"),
		ContentTokens: retrieval.TokenText(chunk.Content),
	}
	if err := store.CompleteIndex(ctx, IndexCompletion{
		SourceID:         claim.Source.ID,
		JobID:            claim.Job.ID,
		TargetVersion:    claim.Job.TargetVersion,
		BuiltRevision:    "rev-1",
		IndexVersion:     domain.IndexVersion,
		ChunkerVersion:   domain.ChunkerVersion,
		Chunks:           []ChunkInput{chunkInput},
		EmbeddingProfile: "profile-1",
		EmbeddingEnabled: true,
		Now:              now,
	}); err != nil {
		t.Fatalf("complete index: %v", err)
	}

	listed, total, err := store.ListIndexedSources(ctx, SourceListQuery{Limit: 10})
	if err != nil {
		t.Fatalf("list indexed sources: %v", err)
	}
	if total != 1 || len(listed) != 1 || listed[0].Title != "部署记录" ||
		len(listed[0].Path) != 1 || listed[0].Path[0].Title != "工作" {
		t.Fatalf("listed sources = %#v total=%d", listed, total)
	}
	if err := store.EnsureConnector(ctx, ConnectorConfig{
		ID:          "documents",
		Kind:        "documents",
		DisplayName: "Documents",
		Enabled:     false,
	}); err != nil {
		t.Fatalf("disable connector: %v", err)
	}
	listed, total, err = store.ListIndexedSources(ctx, SourceListQuery{Limit: 10})
	if err != nil || total != 0 || len(listed) != 0 {
		t.Fatalf("disabled connector still listed = %#v total=%d err=%v", listed, total, err)
	}
	if err := store.EnsureConnector(ctx, ConnectorConfig{
		ID:          "documents",
		Kind:        "documents",
		DisplayName: "Documents",
		Enabled:     true,
	}); err != nil {
		t.Fatalf("re-enable connector: %v", err)
	}

	query := retrieval.BuildTSQuery(retrieval.NormalizeTokens("部署"))
	textHits, err := store.TextSearch(ctx, TextSearchInput{TSQuery: query, Limit: 10})
	if err != nil {
		t.Fatalf("text search: %v", err)
	}
	if len(textHits) != 1 || textHits[0].Item.ExternalID != "doc-1" {
		t.Fatalf("text hits = %#v", textHits)
	}
	andQuery := retrieval.BuildAndTSQuery(retrieval.NormalizeTokens("部署 端口"))
	andHits, err := store.TextSearch(ctx, TextSearchInput{TSQuery: andQuery, Limit: 10})
	if err != nil || len(andHits) != 1 {
		t.Fatalf("AND search hits = %#v, %v", andHits, err)
	}
	fallbackQuery := retrieval.BuildAdjacentAndOrTSQuery(
		retrieval.NormalizeTokens("部署 端口"),
		3,
	)
	fallbackHits, err := store.TextSearch(ctx, TextSearchInput{
		TSQuery: fallbackQuery,
		Limit:   500,
	})
	if err != nil || len(fallbackHits) != 1 {
		t.Fatalf("fallback search hits = %#v, %v", fallbackHits, err)
	}

	targets, err := store.MissingEmbeddingChunks(ctx, claim.Source.ID, "profile-1", 32)
	if err != nil || len(targets) != 1 {
		t.Fatalf("missing embeddings = %#v, %v", targets, err)
	}
	if err := store.SaveEmbeddings(ctx, "profile-1", 3, []EmbeddingWrite{{
		InputHash: targets[0].InputHash,
		Vector:    []float32{0.1, 0.2, 0.3},
	}}); err != nil {
		t.Fatalf("save embeddings: %v", err)
	}
	embedClaim, err := store.ClaimNextJob(ctx, now, 30*time.Second)
	if err != nil || embedClaim.Job.Kind != domain.JobEmbed {
		t.Fatalf("claim embed = %#v, %v", embedClaim, err)
	}
	if err := store.CompleteEmbedding(ctx, EmbeddingCompletion{
		SourceID:   claim.Source.ID,
		JobID:      embedClaim.Job.ID,
		Profile:    "profile-1",
		Dimensions: 3,
		Enabled:    true,
		Now:        now,
	}); err != nil {
		t.Fatalf("complete embed: %v", err)
	}
	vectorHits, err := store.VectorSearch(ctx, VectorSearchInput{
		Profile:    "profile-1",
		Dimensions: 3,
		Vector:     "[0.1,0.2,0.3]",
		Limit:      10,
	})
	if err != nil || len(vectorHits) != 1 {
		t.Fatalf("vector hits = %#v, %v", vectorHits, err)
	}

	ref.Title = "部署记录（重命名）"
	if err := store.ApplyScan(ctx, ScanApply{
		ConnectorID:      "documents",
		Changes:          []domain.SourceChange{{Kind: domain.ChangeUpsert, Ref: ref}},
		NextCursor:       "cursor-2",
		Complete:         true,
		Now:              now.Add(time.Second),
		IndexVersion:     domain.IndexVersion,
		ChunkerVersion:   domain.ChunkerVersion,
		EmbeddingEnabled: true,
	}); err != nil {
		t.Fatalf("apply rename scan: %v", err)
	}
	reused, err := store.ListSourceChunks(ctx, claim.Source.ID)
	if err != nil || len(reused) != 1 || reused[0].ID != "chunk-1" {
		t.Fatalf("reusable chunks = %#v, %v", reused, err)
	}

	if err := store.ApplyScan(ctx, ScanApply{
		ConnectorID: "documents",
		Changes: []domain.SourceChange{{
			Kind: domain.ChangeDelete,
			Ref: domain.SourceRef{
				ConnectorID: "documents",
				ExternalID:  "doc-1",
			},
		}},
		NextCursor:       "cursor-3",
		Complete:         true,
		Now:              now.Add(2 * time.Second),
		IndexVersion:     domain.IndexVersion,
		ChunkerVersion:   domain.ChunkerVersion,
		EmbeddingEnabled: true,
	}); err != nil {
		t.Fatalf("apply delete scan: %v", err)
	}
	textHits, err = store.TextSearch(ctx, TextSearchInput{TSQuery: query, Limit: 10})
	if err != nil {
		t.Fatalf("text search after delete: %v", err)
	}
	if len(textHits) != 0 {
		t.Fatalf("deleted source still searchable: %#v", textHits)
	}
	if _, err := store.GetSource(ctx, claim.Source.ID); !errors.Is(err, domain.ErrSourceNotFound) {
		t.Fatalf("deleted source lookup = %v", err)
	}
	listed, total, err = store.ListIndexedSources(ctx, SourceListQuery{Limit: 10})
	if err != nil || total != 0 || len(listed) != 0 {
		t.Fatalf("deleted source still listed = %#v total=%d err=%v", listed, total, err)
	}
}
