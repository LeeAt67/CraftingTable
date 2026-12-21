package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

func (s *Postgres) Retry(
	ctx context.Context,
	selection RetrySelection,
) (int, error) {
	if selection.Kind != "" &&
		selection.Kind != string(domain.JobIndex) &&
		selection.Kind != string(domain.JobEmbed) {
		return 0, ErrInvalidRetrySelection
	}
	now := selection.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin retry: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	if selection.SourceID != "" {
		source, err := getSourceQuery(ctx, transaction, selection.SourceID, true)
		if errors.Is(err, pgx.ErrNoRows) || source.State == domain.SourceDeleted {
			return 0, domain.ErrSourceNotFound
		}
		if err != nil {
			return 0, fmt.Errorf("load retry source: %w", err)
		}
		if selection.ConnectorID != "" && selection.ConnectorID != source.ConnectorID {
			return 0, ErrSourceConnectorMismatch
		}
		accepted, err := retrySourceTx(ctx, transaction, source, selection, now)
		if err != nil {
			return 0, err
		}
		if err := transaction.Commit(ctx); err != nil {
			return 0, fmt.Errorf("commit source retry: %w", err)
		}
		if accepted {
			return 1, nil
		}
		return 0, nil
	}

	rows, err := transaction.Query(
		ctx,
		`SELECT `+sourceColumns+`
		   FROM knowledge_sources
		  WHERE state <> 'deleted'
		    AND ($1 = '' OR connector_id = $1)
		    AND (
		      ($2 IN ('', 'index') AND state = 'failed')
		      OR ($2 IN ('', 'embed') AND embedding_state = 'failed')
		    )
		  ORDER BY id
		  FOR UPDATE`,
		selection.ConnectorID,
		selection.Kind,
	)
	if err != nil {
		return 0, fmt.Errorf("list failed sources for retry: %w", err)
	}
	sources := make([]SourceRecord, 0)
	for rows.Next() {
		source, err := scanSource(rows)
		if err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan retry source: %w", err)
		}
		sources = append(sources, source)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, fmt.Errorf("iterate retry sources: %w", err)
	}
	rows.Close()
	accepted := 0
	for _, source := range sources {
		ok, err := retrySourceTx(ctx, transaction, source, selection, now)
		if err != nil {
			return 0, err
		}
		if ok {
			accepted++
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit retry batch: %w", err)
	}
	return accepted, nil
}

func retrySourceTx(
	ctx context.Context,
	transaction pgx.Tx,
	source SourceRecord,
	selection RetrySelection,
	now time.Time,
) (bool, error) {
	accepted := false
	if selection.Kind == "" || selection.Kind == string(domain.JobIndex) {
		desired := DesiredVersion(
			source.MetadataVersion,
			selection.IndexVersion,
			selection.ChunkerVersion,
		)
		if _, err := transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET
			   desired_version = $2, state = 'pending',
			   index_error_code = '', index_error_message = ''
			 WHERE id = $1`,
			source.ID,
			desired,
		); err != nil {
			return false, fmt.Errorf("prepare index retry: %w", err)
		}
		if err := enqueueJobTx(
			ctx,
			transaction,
			source.ID,
			domain.JobIndex,
			desired,
			"",
			now,
		); err != nil {
			return false, err
		}
		accepted = true
	}
	if (selection.Kind == "" || selection.Kind == string(domain.JobEmbed)) &&
		selection.EmbeddingEnabled &&
		selection.Profile != "" {
		if _, err := transaction.Exec(
			ctx,
			`UPDATE knowledge_sources SET
			   embedding_state = 'pending',
			   embedding_error_code = '', embedding_error_message = ''
			 WHERE id = $1`,
			source.ID,
		); err != nil {
			return false, fmt.Errorf("prepare embedding retry: %w", err)
		}
		if source.IndexedVersion != "" {
			if err := enqueueJobTx(
				ctx,
				transaction,
				source.ID,
				domain.JobEmbed,
				source.IndexedVersion,
				selection.Profile,
				now,
			); err != nil {
				return false, err
			}
			accepted = true
		}
	}
	return accepted, nil
}

func (s *Postgres) Rebuild(
	ctx context.Context,
	selection RebuildSelection,
) (int, error) {
	scope := selection.Scope
	if scope == "" {
		scope = "all"
	}
	if scope != "all" && scope != "index" && scope != "embeddings" {
		return 0, ErrInvalidRebuildSelection
	}
	now := selection.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin rebuild: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	rows, err := transaction.Query(
		ctx,
		`SELECT `+sourceColumns+`
		   FROM knowledge_sources
		  WHERE state <> 'deleted'
		    AND ($1 = '' OR connector_id = $1)
		  ORDER BY id
		  FOR UPDATE`,
		selection.ConnectorID,
	)
	if err != nil {
		return 0, fmt.Errorf("list rebuild sources: %w", err)
	}
	sources := make([]SourceRecord, 0)
	for rows.Next() {
		source, err := scanSource(rows)
		if err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan rebuild source: %w", err)
		}
		sources = append(sources, source)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, fmt.Errorf("iterate rebuild sources: %w", err)
	}
	rows.Close()

	accepted := 0
	for _, source := range sources {
		if scope == "all" || scope == "index" {
			desired := DesiredVersion(
				source.MetadataVersion,
				selection.IndexVersion,
				selection.ChunkerVersion,
			)
			if _, err := transaction.Exec(
				ctx,
				`UPDATE knowledge_sources SET
				   desired_version = $2, indexed_version = '',
				   indexed_at = NULL, state = 'pending',
				   index_error_code = '', index_error_message = ''
				 WHERE id = $1`,
				source.ID,
				desired,
			); err != nil {
				return 0, fmt.Errorf("mark source for index rebuild: %w", err)
			}
			if err := enqueueJobTx(
				ctx,
				transaction,
				source.ID,
				domain.JobIndex,
				desired,
				"",
				now,
			); err != nil {
				return 0, err
			}
			accepted++
		}
		if (scope == "all" || scope == "embeddings") &&
			selection.EmbeddingEnabled &&
			selection.Profile != "" {
			if _, err := transaction.Exec(
				ctx,
				`DELETE FROM knowledge_embeddings cached
				   USING knowledge_chunks chunk
				  WHERE cached.embedding_profile = $1
				    AND cached.embedding_input_hash = chunk.embedding_input_hash
				    AND chunk.source_id = $2`,
				selection.Profile,
				source.ID,
			); err != nil {
				return 0, fmt.Errorf("clear active embeddings for rebuild: %w", err)
			}
			if _, err := transaction.Exec(
				ctx,
				`UPDATE knowledge_sources SET
				   embedding_state = 'pending',
				   embedding_error_code = '', embedding_error_message = ''
				 WHERE id = $1`,
				source.ID,
			); err != nil {
				return 0, fmt.Errorf("mark source for embedding rebuild: %w", err)
			}
			if scope == "embeddings" && source.IndexedVersion != "" {
				if err := enqueueJobTx(
					ctx,
					transaction,
					source.ID,
					domain.JobEmbed,
					source.IndexedVersion,
					selection.Profile,
					now,
				); err != nil {
					return 0, err
				}
				accepted++
			}
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit rebuild: %w", err)
	}
	return accepted, nil
}
