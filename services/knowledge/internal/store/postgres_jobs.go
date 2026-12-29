package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
)

const maxAutomaticAttempts = 4

func (s *Postgres) ClaimNextJob(
	ctx context.Context,
	now time.Time,
	lease time.Duration,
) (JobClaim, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if lease <= 0 {
		lease = 30 * time.Second
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return JobClaim{}, fmt.Errorf("begin claim job: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	if _, err := transaction.Exec(ctx, `
		WITH recovered AS (
		  UPDATE knowledge_jobs
		     SET status = 'queued', lease_until = NULL
		   WHERE status = 'running' AND lease_until <= $1
		  RETURNING source_id, kind
		)
		UPDATE knowledge_sources source
		   SET state = CASE
		         WHEN recovered.kind = 'index' AND source.state = 'processing'
		           THEN 'pending'
		         ELSE source.state
		       END,
		       embedding_state = CASE
		         WHEN recovered.kind = 'embed'
		          AND source.embedding_state = 'processing'
		           THEN 'pending'
		         ELSE source.embedding_state
		       END
		  FROM recovered
		 WHERE source.id = recovered.source_id`,
		now,
	); err != nil {
		return JobClaim{}, fmt.Errorf("recover expired knowledge jobs: %w", err)
	}

	var job domain.Job
	var status string
	var kind string
	err = transaction.QueryRow(
		ctx,
		`SELECT job.id, job.source_id, job.kind, job.status, job.attempts,
		        job.target_version, job.embedding_profile
		   FROM knowledge_jobs job
		   JOIN knowledge_sources source ON source.id = job.source_id
		  WHERE job.status = 'queued'
		    AND job.available_at <= $1
		    AND source.state <> 'deleted'
		  ORDER BY CASE job.kind WHEN 'index' THEN 0 ELSE 1 END,
		           job.created_at, job.id
		  FOR UPDATE OF job SKIP LOCKED
		  LIMIT 1`,
		now,
	).Scan(
		&job.ID,
		&job.SourceID,
		&kind,
		&status,
		&job.Attempts,
		&job.TargetVersion,
		&job.EmbeddingProfile,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return JobClaim{}, ErrNoJob
	}
	if err != nil {
		return JobClaim{}, fmt.Errorf("select knowledge job: %w", err)
	}
	job.Kind = domain.JobKind(kind)
	job.Status = domain.JobRunning
	job.Attempts++
	leaseUntil := now.Add(lease)
	job.LeaseUntil = &leaseUntil
	job.AvailableAt = now

	if _, err := transaction.Exec(
		ctx,
		`UPDATE knowledge_jobs
		    SET status = 'running', attempts = $2, lease_until = $3
		  WHERE id = $1`,
		job.ID,
		job.Attempts,
		leaseUntil,
	); err != nil {
		return JobClaim{}, fmt.Errorf("mark knowledge job running: %w", err)
	}

	if job.Kind == domain.JobIndex {
		_, err = transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET state = 'processing' WHERE id = $1`,
			job.SourceID,
		)
	} else {
		_, err = transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET embedding_state = 'processing' WHERE id = $1`,
			job.SourceID,
		)
	}
	if err != nil {
		return JobClaim{}, fmt.Errorf("mark source processing: %w", err)
	}
	source, err := getSourceQuery(ctx, transaction, job.SourceID, false)
	if err != nil {
		return JobClaim{}, fmt.Errorf("load claimed source: %w", err)
	}
	if err := transaction.Commit(ctx); err != nil {
		return JobClaim{}, fmt.Errorf("commit claim job: %w", err)
	}
	return JobClaim{Job: job, Source: source}, nil
}

func (s *Postgres) CompleteIndex(
	ctx context.Context,
	completion IndexCompletion,
) error {
	now := completion.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin complete index: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	source, err := getSourceQuery(ctx, transaction, completion.SourceID, true)
	if err != nil {
		return fmt.Errorf("load source for index completion: %w", err)
	}
	if source.State == domain.SourceDeleted {
		return finishRemovedJob(ctx, transaction, completion.JobID, completion.SourceID)
	}
	if err := requireRunningJob(
		ctx,
		transaction,
		completion.JobID,
		completion.SourceID,
		domain.JobIndex,
	); err != nil {
		return err
	}

	if _, err := transaction.Exec(
		ctx,
		`DELETE FROM knowledge_chunks WHERE source_id = $1`,
		completion.SourceID,
	); err != nil {
		return fmt.Errorf("replace source chunks: %w", err)
	}
	for _, chunk := range completion.Chunks {
		if chunk.ID == "" || chunk.ContentHash == "" {
			return errors.New("chunk identity and content hash are required")
		}
		embeddingHash := chunk.EmbeddingInputHash
		if embeddingHash == "" {
			embeddingHash = embedding.HashInput(embedding.Input(
				source.Title,
				chunk.HeadingPath,
				chunk.Content,
			))
		}
		headingPayload, _ := json.Marshal(chunk.HeadingPath)
		_, err := transaction.Exec(
			ctx,
			`INSERT INTO knowledge_chunks (
			   id, source_id, version, ordinal, heading_path, content,
			   start_offset, end_offset, content_hash, embedding_input_hash,
			   search_tsv
			 ) VALUES (
			   $1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10,
			   setweight(to_tsvector('simple', $11), 'A') ||
			   setweight(to_tsvector('simple', $12), 'B') ||
			   setweight(to_tsvector('simple', $13), 'C') ||
			   setweight(to_tsvector('simple', $14), 'D')
			 )`,
			chunk.ID,
			completion.SourceID,
			chunk.Version,
			chunk.Ordinal,
			string(headingPayload),
			chunk.Content,
			chunk.StartOffset,
			chunk.EndOffset,
			chunk.ContentHash,
			embeddingHash,
			chunk.TitleTokens,
			chunk.HeadingTokens,
			chunk.PathTokens,
			chunk.ContentTokens,
		)
		if err != nil {
			return fmt.Errorf("insert source chunk: %w", err)
		}
	}

	embeddingState := domain.EmbeddingDisabled
	if completion.EmbeddingEnabled {
		if len(completion.Chunks) == 0 {
			embeddingState = domain.EmbeddingReady
		} else {
			embeddingState = domain.EmbeddingPending
		}
	}
	state := domain.SourcePending
	if source.DesiredVersion == completion.TargetVersion {
		state = domain.SourceReady
	}
	if _, err := transaction.Exec(
		ctx,
		`UPDATE knowledge_sources SET
		   indexed_revision = $2,
		   indexed_content_hash = $3,
		   indexed_version = $4,
		   indexed_at = $5,
		   index_version = $6,
		   chunker_version = $7,
		   state = $8,
		   embedding_state = $9,
		   index_error_code = '',
		   index_error_message = ''
		 WHERE id = $1`,
		completion.SourceID,
		completion.BuiltRevision,
		chunkSetHash(completion.Chunks),
		completion.TargetVersion,
		now,
		completion.IndexVersion,
		completion.ChunkerVersion,
		state,
		embeddingState,
	); err != nil {
		return fmt.Errorf("complete source index fields: %w", err)
	}
	if _, err := transaction.Exec(
		ctx,
		`UPDATE knowledge_jobs
		    SET status = 'completed', finished_at = $2, lease_until = NULL,
		        last_error_code = '', last_error_message = ''
		  WHERE id = $1`,
		completion.JobID,
		now,
	); err != nil {
		return fmt.Errorf("complete index job: %w", err)
	}
	if source.DesiredVersion != completion.TargetVersion {
		if err := enqueueJobTx(
			ctx,
			transaction,
			completion.SourceID,
			domain.JobIndex,
			source.DesiredVersion,
			"",
			now,
		); err != nil {
			return err
		}
		return transaction.Commit(ctx)
	}
	if err := queueEmbedIfNeededTx(
		ctx,
		transaction,
		completion.SourceID,
		completion.EmbeddingProfile,
		completion.EmbeddingEnabled,
		now,
	); err != nil {
		return err
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit index completion: %w", err)
	}
	return nil
}

func (s *Postgres) FailJob(
	ctx context.Context,
	failure JobFailure,
) error {
	now := failure.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin fail job: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	var attempts int
	var status string
	err = transaction.QueryRow(
		ctx,
		`SELECT attempts, status FROM knowledge_jobs
		  WHERE id = $1 AND source_id = $2 AND kind = $3
		  FOR UPDATE`,
		failure.JobID,
		failure.SourceID,
		string(failure.Kind),
	).Scan(&attempts, &status)
	if errors.Is(err, pgx.ErrNoRows) || status != string(domain.JobRunning) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("load failed job: %w", err)
	}
	message := truncateMessage(failure.Message)
	final := failure.Permanent || attempts >= maxAutomaticAttempts
	if final {
		if _, err := transaction.Exec(
			ctx,
			`UPDATE knowledge_jobs SET
			   status = 'failed', lease_until = NULL, finished_at = $2,
			   last_error_code = $3, last_error_message = $4
			 WHERE id = $1`,
			failure.JobID,
			now,
			failure.Code,
			message,
		); err != nil {
			return fmt.Errorf("mark job failed: %w", err)
		}
	} else {
		delay := retryDelay(attempts)
		if _, err := transaction.Exec(
			ctx,
			`UPDATE knowledge_jobs SET
			   status = 'queued', available_at = $2, lease_until = NULL,
			   last_error_code = $3, last_error_message = $4
			 WHERE id = $1`,
			failure.JobID,
			now.Add(delay),
			failure.Code,
			message,
		); err != nil {
			return fmt.Errorf("requeue job: %w", err)
		}
	}

	if failure.Kind == domain.JobIndex {
		state := domain.SourcePending
		if final {
			state = domain.SourceFailed
		}
		_, err = transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET
			   state = $2, index_error_code = $3, index_error_message = $4
			 WHERE id = $1`,
			failure.SourceID,
			state,
			failure.Code,
			message,
		)
	} else {
		state := domain.EmbeddingPending
		if final {
			state = domain.EmbeddingFailed
		}
		_, err = transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET
			   embedding_state = $2,
			   embedding_error_code = $3,
			   embedding_error_message = $4
			 WHERE id = $1`,
			failure.SourceID,
			state,
			failure.Code,
			message,
		)
	}
	if err != nil {
		return fmt.Errorf("record source job failure: %w", err)
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit job failure: %w", err)
	}
	return nil
}

func (s *Postgres) ListSourceChunks(
	ctx context.Context,
	sourceID string,
) ([]domain.Chunk, error) {
	rows, err := s.pool.Query(
		ctx,
		`SELECT id, source_id, version, ordinal, heading_path, content,
		        start_offset, end_offset, content_hash, embedding_input_hash
		   FROM knowledge_chunks
		  WHERE source_id = $1
		  ORDER BY ordinal`,
		sourceID,
	)
	if err != nil {
		return nil, fmt.Errorf("list source chunks: %w", err)
	}
	defer rows.Close()
	chunks := make([]domain.Chunk, 0)
	for rows.Next() {
		var chunk domain.Chunk
		var headingPayload []byte
		if err := rows.Scan(
			&chunk.ID,
			&chunk.SourceID,
			&chunk.Version,
			&chunk.Ordinal,
			&headingPayload,
			&chunk.Content,
			&chunk.StartOffset,
			&chunk.EndOffset,
			&chunk.ContentHash,
			&chunk.EmbeddingInputHash,
		); err != nil {
			return nil, fmt.Errorf("scan source chunk: %w", err)
		}
		_ = json.Unmarshal(headingPayload, &chunk.HeadingPath)
		chunks = append(chunks, chunk)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate source chunks: %w", err)
	}
	return chunks, nil
}

func (s *Postgres) MissingEmbeddingChunks(
	ctx context.Context,
	sourceID string,
	profile string,
	limit int,
) ([]EmbeddingChunk, error) {
	if strings.TrimSpace(profile) == "" {
		return []EmbeddingChunk{}, nil
	}
	if limit <= 0 || limit > 256 {
		limit = 32
	}
	rows, err := s.pool.Query(
		ctx,
		`SELECT chunk.id, chunk.source_id, chunk.version, chunk.ordinal,
		        chunk.heading_path, chunk.content, chunk.start_offset,
		        chunk.end_offset, chunk.content_hash, chunk.embedding_input_hash,
		        source.title
		   FROM knowledge_chunks chunk
		   JOIN knowledge_sources source ON source.id = chunk.source_id
		   LEFT JOIN knowledge_embeddings cached
		     ON cached.embedding_profile = $2
		    AND cached.embedding_input_hash = chunk.embedding_input_hash
		  WHERE chunk.source_id = $1
		    AND source.state <> 'deleted'
		    AND cached.embedding IS NULL
		  ORDER BY chunk.ordinal
		  LIMIT $3`,
		sourceID,
		profile,
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list missing embeddings: %w", err)
	}
	defer rows.Close()
	result := make([]EmbeddingChunk, 0)
	for rows.Next() {
		var target EmbeddingChunk
		var headingPayload []byte
		if err := rows.Scan(
			&target.Chunk.ID,
			&target.Chunk.SourceID,
			&target.Chunk.Version,
			&target.Chunk.Ordinal,
			&headingPayload,
			&target.Chunk.Content,
			&target.Chunk.StartOffset,
			&target.Chunk.EndOffset,
			&target.Chunk.ContentHash,
			&target.InputHash,
			&target.SourceTitle,
		); err != nil {
			return nil, fmt.Errorf("scan missing embedding: %w", err)
		}
		target.Chunk.EmbeddingInputHash = target.InputHash
		_ = json.Unmarshal(headingPayload, &target.Chunk.HeadingPath)
		result = append(result, target)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate missing embeddings: %w", err)
	}
	return result, nil
}

func (s *Postgres) SaveEmbeddings(
	ctx context.Context,
	profile string,
	dimensions int,
	items []EmbeddingWrite,
) error {
	if len(items) == 0 {
		return nil
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin save embeddings: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	for _, item := range items {
		if item.InputHash == "" || len(item.Vector) != dimensions {
			return embedding.ErrDimensionMismatch
		}
		vector, err := FormatVector(item.Vector)
		if err != nil {
			return err
		}
		if _, err := transaction.Exec(
			ctx,
			`INSERT INTO knowledge_embeddings (
			   embedding_profile, embedding_input_hash, dimensions, embedding
			 ) VALUES ($1, $2, $3, $4::vector)
			 ON CONFLICT (embedding_profile, embedding_input_hash)
			 DO UPDATE SET
			   dimensions = EXCLUDED.dimensions,
			   embedding = EXCLUDED.embedding`,
			profile,
			item.InputHash,
			dimensions,
			vector,
		); err != nil {
			return fmt.Errorf("save embedding cache item: %w", err)
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit embeddings: %w", err)
	}
	return nil
}

func (s *Postgres) CompleteEmbedding(
	ctx context.Context,
	completion EmbeddingCompletion,
) error {
	now := completion.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin complete embedding: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	source, err := getSourceQuery(ctx, transaction, completion.SourceID, true)
	if err != nil {
		return fmt.Errorf("load source for embedding completion: %w", err)
	}
	if source.State == domain.SourceDeleted {
		return finishRemovedJob(ctx, transaction, completion.JobID, completion.SourceID)
	}
	if err := requireRunningJob(
		ctx,
		transaction,
		completion.JobID,
		completion.SourceID,
		domain.JobEmbed,
	); err != nil {
		return err
	}
	var eligible, covered int
	if err := transaction.QueryRow(
		ctx,
		`SELECT count(*) FILTER (WHERE true),
		        count(*) FILTER (WHERE cached.embedding IS NOT NULL)
		   FROM knowledge_chunks chunk
		   LEFT JOIN knowledge_embeddings cached
		     ON cached.embedding_profile = $2
		    AND cached.embedding_input_hash = chunk.embedding_input_hash
		    AND cached.dimensions = $3
		  WHERE chunk.source_id = $1`,
		completion.SourceID,
		completion.Profile,
		completion.Dimensions,
	).Scan(&eligible, &covered); err != nil {
		return fmt.Errorf("count embedding coverage: %w", err)
	}
	state := domain.EmbeddingDisabled
	if completion.Enabled {
		switch {
		case eligible == 0 || covered == eligible:
			state = domain.EmbeddingReady
		case covered > 0:
			state = domain.EmbeddingPartial
		default:
			state = domain.EmbeddingPending
		}
	}
	if _, err := transaction.Exec(
		ctx,
		`UPDATE knowledge_jobs
		    SET status = 'completed', finished_at = $2, lease_until = NULL,
		        last_error_code = '', last_error_message = ''
		  WHERE id = $1`,
		completion.JobID,
		now,
	); err != nil {
		return fmt.Errorf("complete embedding job: %w", err)
	}
	if _, err := transaction.Exec(
		ctx,
		`UPDATE knowledge_sources SET
		   embedding_state = $2,
		   embedding_error_code = '',
		   embedding_error_message = ''
		 WHERE id = $1`,
		completion.SourceID,
		state,
	); err != nil {
		return fmt.Errorf("update source embedding state: %w", err)
	}
	if completion.Enabled &&
		completion.WroteVectors &&
		covered < eligible &&
		source.IndexedVersion != "" {
		if err := enqueueJobTx(
			ctx,
			transaction,
			completion.SourceID,
			domain.JobEmbed,
			source.IndexedVersion,
			completion.Profile,
			now,
		); err != nil {
			return err
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit embedding completion: %w", err)
	}
	return nil
}

func queueEmbedIfNeededTx(
	ctx context.Context,
	transaction pgx.Tx,
	sourceID string,
	profile string,
	enabled bool,
	now time.Time,
) error {
	if !enabled || strings.TrimSpace(profile) == "" {
		return nil
	}
	var indexedVersion string
	var missing int
	if err := transaction.QueryRow(
		ctx,
		`SELECT source.indexed_version,
		        (SELECT count(*)
		           FROM knowledge_chunks chunk
		           LEFT JOIN knowledge_embeddings cached
		             ON cached.embedding_profile = $2
		            AND cached.embedding_input_hash = chunk.embedding_input_hash
		          WHERE chunk.source_id = source.id
		            AND cached.embedding IS NULL)::int
		   FROM knowledge_sources source
		  WHERE source.id = $1`,
		sourceID,
		profile,
	).Scan(&indexedVersion, &missing); err != nil {
		return fmt.Errorf("count missing source embeddings: %w", err)
	}
	if indexedVersion == "" {
		return nil
	}
	if missing == 0 {
		_, err := transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET embedding_state = 'ready' WHERE id = $1`,
			sourceID,
		)
		return err
	}
	return enqueueJobTx(
		ctx,
		transaction,
		sourceID,
		domain.JobEmbed,
		indexedVersion,
		profile,
		now,
	)
}

func requireRunningJob(
	ctx context.Context,
	transaction pgx.Tx,
	jobID string,
	sourceID string,
	kind domain.JobKind,
) error {
	var status string
	err := transaction.QueryRow(
		ctx,
		`SELECT status FROM knowledge_jobs
		  WHERE id = $1 AND source_id = $2 AND kind = $3
		  FOR UPDATE`,
		jobID,
		sourceID,
		string(kind),
	).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNoJob
	}
	if err != nil {
		return fmt.Errorf("load running job: %w", err)
	}
	if status != string(domain.JobRunning) {
		return ErrNoJob
	}
	return nil
}

func finishRemovedJob(
	ctx context.Context,
	transaction pgx.Tx,
	jobID string,
	sourceID string,
) error {
	if _, err := transaction.Exec(
		ctx,
		`DELETE FROM knowledge_jobs
		  WHERE id = $1 AND source_id = $2 AND status = 'running'`,
		jobID,
		sourceID,
	); err != nil {
		return fmt.Errorf("remove stale running job: %w", err)
	}
	return transaction.Commit(ctx)
}

func chunkSetHash(chunks []ChunkInput) string {
	hash := sha256.New()
	for _, chunk := range chunks {
		_, _ = hash.Write([]byte(chunk.ID))
		_, _ = hash.Write([]byte{0})
		_, _ = hash.Write([]byte(chunk.ContentHash))
		_, _ = hash.Write([]byte{0})
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func retryDelay(attempt int) time.Duration {
	switch attempt {
	case 1:
		return time.Second
	case 2:
		return 5 * time.Second
	default:
		return 30 * time.Second
	}
}

func truncateMessage(value string) string {
	if len(value) <= 500 {
		return value
	}
	return value[:500]
}
