package store

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

const candidateColumns = `
  chunk.id, chunk.ordinal, chunk.heading_path, chunk.content,
  source.id, source.connector_id, source.external_id, source.source_kind,
  source.title, source.path_json, source.mime_type,
  source.source_revision, source.source_updated_at, source.indexed_at,
  (source.desired_version <> source.indexed_version
    OR connector.status = 'degraded') AS stale`

func normalizeTextSearchLimit(limit int) int {
	if limit <= 0 || limit > 500 {
		return 50
	}
	return limit
}

func (s *Postgres) TextSearch(
	ctx context.Context,
	input TextSearchInput,
) ([]Candidate, error) {
	if input.TSQuery == "" {
		return []Candidate{}, nil
	}
	input.Limit = normalizeTextSearchLimit(input.Limit)
	rows, err := s.pool.Query(
		ctx,
		`SELECT `+candidateColumns+`,
		        ts_rank_cd(chunk.search_tsv, query.value)::float8
		   FROM knowledge_chunks chunk
		   JOIN knowledge_sources source ON source.id = chunk.source_id
		   JOIN knowledge_connectors connector ON connector.id = source.connector_id
		   CROSS JOIN (SELECT to_tsquery('simple', $1) AS value) query
		  WHERE chunk.search_tsv @@ query.value
		    AND source.state <> 'deleted'
		    AND source.indexed_version <> ''
		    AND connector.enabled
		    AND connector.status IN ('ok', 'degraded')
		    AND ($2 = '' OR source.connector_id = $2)
		  ORDER BY ts_rank_cd(chunk.search_tsv, query.value) DESC,
		           source.external_id ASC, chunk.ordinal ASC
		  LIMIT $3`,
		input.TSQuery,
		input.ConnectorID,
		input.Limit,
	)
	if err != nil {
		return nil, fmt.Errorf("text search knowledge chunks: %w", err)
	}
	defer rows.Close()
	return scanCandidates(rows, false)
}

func (s *Postgres) VectorSearch(
	ctx context.Context,
	input VectorSearchInput,
) ([]Candidate, error) {
	if input.Profile == "" || input.Dimensions <= 0 || input.Vector == "" {
		return []Candidate{}, nil
	}
	if input.Limit <= 0 || input.Limit > 200 {
		input.Limit = 50
	}
	rows, err := s.pool.Query(
		ctx,
		`SELECT `+candidateColumns+`,
		        (1 - (cached.embedding <=> $1::vector))::float8
		   FROM knowledge_chunks chunk
		   JOIN knowledge_sources source ON source.id = chunk.source_id
		   JOIN knowledge_connectors connector ON connector.id = source.connector_id
		   JOIN knowledge_embeddings cached
		     ON cached.embedding_profile = $2
		    AND cached.dimensions = $3
		    AND cached.embedding_input_hash = chunk.embedding_input_hash
		  WHERE source.state <> 'deleted'
		    AND source.indexed_version <> ''
		    AND connector.enabled
		    AND connector.status IN ('ok', 'degraded')
		    AND ($4 = '' OR source.connector_id = $4)
		  ORDER BY cached.embedding <=> $1::vector,
		           source.external_id ASC, chunk.ordinal ASC
		  LIMIT $5`,
		input.Vector,
		input.Profile,
		input.Dimensions,
		input.ConnectorID,
		input.Limit,
	)
	if err != nil {
		return nil, fmt.Errorf("vector search knowledge chunks: %w", err)
	}
	defer rows.Close()
	return scanCandidates(rows, true)
}

type candidateScanner interface {
	Next() bool
	Scan(...any) error
	Err() error
}

func scanCandidates(rows candidateScanner, vector bool) ([]Candidate, error) {
	result := make([]Candidate, 0)
	for rows.Next() {
		var (
			candidate     Candidate
			headingJSON   []byte
			pathJSON      []byte
			indexedAt     *time.Time
			score         float64
			sourceID      string
			indexedAtScan *time.Time
		)
		if err := rows.Scan(
			&candidate.Item.ChunkID,
			&candidate.Ordinal,
			&headingJSON,
			&candidate.Item.Content,
			&sourceID,
			&candidate.Item.ConnectorID,
			&candidate.Item.ExternalID,
			&candidate.Item.SourceKind,
			&candidate.Item.Title,
			&pathJSON,
			&candidate.Item.MIMEType,
			&candidate.Item.SourceRevision,
			&candidate.Item.SourceUpdatedAt,
			&indexedAt,
			&candidate.Item.Stale,
			&score,
		); err != nil {
			return nil, fmt.Errorf("scan knowledge candidate: %w", err)
		}
		_ = sourceID
		indexedAtScan = indexedAt
		candidate.Item.IndexedAt = indexedAtScan
		candidate.Item.HeadingPath = make([]string, 0)
		candidate.Item.Path = make([]domain.PathSegment, 0)
		_ = json.Unmarshal(headingJSON, &candidate.Item.HeadingPath)
		_ = json.Unmarshal(pathJSON, &candidate.Item.Path)
		if vector {
			candidate.VectorSimilarity = score
		} else {
			candidate.TextRank = score
		}
		result = append(result, candidate)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate knowledge candidates: %w", err)
	}
	return result, nil
}

func (s *Postgres) Coverage(
	ctx context.Context,
	query CoverageQuery,
) (domain.Coverage, domain.EmbeddingProfileSummary, error) {
	var coverage domain.Coverage
	var safePending, safeFailed int
	if err := s.pool.QueryRow(
		ctx,
		`SELECT count(*) FILTER (WHERE source.state IN ('pending', 'processing'))::int,
		        count(*) FILTER (WHERE source.state = 'failed')::int
		   FROM knowledge_sources source
		   JOIN knowledge_connectors connector ON connector.id = source.connector_id
		  WHERE source.state <> 'deleted'
		    AND ($1 = '' OR source.connector_id = $1)`,
		query.ConnectorID,
	).Scan(&safePending, &safeFailed); err != nil {
		return domain.Coverage{}, domain.EmbeddingProfileSummary{}, fmt.Errorf("count source coverage: %w", err)
	}
	coverage.PendingCount = safePending
	coverage.FailedCount = safeFailed

	var enabledConnectors, unhealthyConnectors int
	if err := s.pool.QueryRow(
		ctx,
		`SELECT count(*) FILTER (WHERE enabled)::int,
		        count(*) FILTER (
		          WHERE enabled
		            AND (status <> 'ok' OR last_scan_completed_at IS NULL)
		        )::int
		   FROM knowledge_connectors
		  WHERE ($1 = '' OR id = $1)`,
		query.ConnectorID,
	).Scan(&enabledConnectors, &unhealthyConnectors); err != nil {
		return domain.Coverage{}, domain.EmbeddingProfileSummary{}, fmt.Errorf("count connector coverage: %w", err)
	}
	if enabledConnectors > 0 && unhealthyConnectors == 0 &&
		coverage.PendingCount == 0 && coverage.FailedCount == 0 {
		coverage.State = "complete"
	} else {
		coverage.State = "partial"
	}

	var eligible, covered, failedChunks int
	if err := s.pool.QueryRow(
		ctx,
		`SELECT count(*)::int,
		        count(cached.embedding)::int,
		        count(*) FILTER (WHERE source.embedding_state = 'failed')::int
		   FROM knowledge_chunks chunk
		   JOIN knowledge_sources source ON source.id = chunk.source_id
		   JOIN knowledge_connectors connector ON connector.id = source.connector_id
		   LEFT JOIN knowledge_embeddings cached
		     ON cached.embedding_profile = $1
		    AND cached.dimensions = $2
		    AND cached.embedding_input_hash = chunk.embedding_input_hash
		  WHERE source.state <> 'deleted'
		    AND source.indexed_version <> ''
		    AND connector.enabled
		    AND connector.status IN ('ok', 'degraded')
		    AND ($3 = '' OR source.connector_id = $3)`,
		query.Profile,
		query.Dimensions,
		query.ConnectorID,
	).Scan(&eligible, &covered, &failedChunks); err != nil {
		return domain.Coverage{}, domain.EmbeddingProfileSummary{}, fmt.Errorf("count semantic coverage: %w", err)
	}
	pendingChunks := eligible - covered - failedChunks
	if pendingChunks < 0 {
		pendingChunks = 0
	}
	semantic := domain.SemanticCoverage{
		CoveredChunkCount:  covered,
		EligibleChunkCount: eligible,
		PendingCount:       pendingChunks,
		FailedCount:        failedChunks,
	}
	switch {
	case !query.Configured:
		semantic.State = "disabled"
	case eligible == covered:
		semantic.State = "complete"
	case covered > 0:
		semantic.State = "partial"
	default:
		semantic.State = "unavailable"
	}
	coverage.Semantic = semantic
	summary := domain.EmbeddingProfileSummary{
		ID:             query.Profile,
		Configured:     query.Configured,
		CoveredChunks:  covered,
		EligibleChunks: eligible,
		PendingChunks:  pendingChunks,
		FailedChunks:   failedChunks,
	}
	return coverage, summary, nil
}

func (s *Postgres) Status(
	ctx context.Context,
	query StatusQuery,
) (domain.Status, error) {
	_, embeddingSummary, err := s.Coverage(ctx, CoverageQuery{
		Profile:    query.Profile,
		Dimensions: query.Dimensions,
		Configured: query.Configured,
	})
	if err != nil {
		return domain.Status{}, err
	}
	var sources domain.SourceSummary
	if err := s.pool.QueryRow(
		ctx,
		`SELECT
		   count(*) FILTER (WHERE state = 'pending')::int,
		   count(*) FILTER (WHERE state = 'processing')::int,
		   count(*) FILTER (WHERE state = 'ready')::int,
		   count(*) FILTER (WHERE state = 'failed')::int,
		   count(*) FILTER (WHERE state = 'deleted')::int
		   FROM knowledge_sources`,
	).Scan(
		&sources.Pending,
		&sources.Processing,
		&sources.Ready,
		&sources.Failed,
		&sources.Deleted,
	); err != nil {
		return domain.Status{}, fmt.Errorf("count source states: %w", err)
	}
	var jobs domain.JobSummary
	if err := s.pool.QueryRow(
		ctx,
		`SELECT
		   count(*) FILTER (WHERE status = 'queued')::int,
		   count(*) FILTER (WHERE status = 'running')::int,
		   count(*) FILTER (WHERE status = 'failed')::int
		   FROM knowledge_jobs`,
	).Scan(&jobs.Queued, &jobs.Running, &jobs.Failed); err != nil {
		return domain.Status{}, fmt.Errorf("count job states: %w", err)
	}
	connectors, err := s.ListConnectors(ctx)
	if err != nil {
		return domain.Status{}, err
	}
	summaries := make([]domain.ConnectorSummary, 0, len(connectors))
	for _, connector := range connectors {
		summaries = append(summaries, connector.ConnectorSummary)
	}
	embeddingSummary.Provider = query.Provider
	embeddingSummary.Model = query.Model
	embeddingSummary.Dimensions = query.Dimensions
	return domain.Status{
		Service:          "ok",
		IndexVersion:     domain.IndexVersion,
		ChunkerVersion:   domain.ChunkerVersion,
		RetrievalVersion: domain.RetrievalVersion,
		Sources:          sources,
		Jobs:             jobs,
		Embedding:        embeddingSummary,
		Connectors:       summaries,
		Worker: domain.WorkerSummary{
			LastHeartbeatAt: query.WorkerHeartbeatAt,
			ActiveJobs:      query.ActiveJobs,
		},
	}, nil
}
