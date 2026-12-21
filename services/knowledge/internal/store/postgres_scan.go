package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

func (s *Postgres) ApplyScan(ctx context.Context, apply ScanApply) error {
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin apply scan: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	now := apply.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	seen := make(map[string]struct{}, len(apply.Changes))
	for _, change := range apply.Changes {
		if change.Kind == domain.ChangeUpsert {
			seen[change.Ref.ExternalID] = struct{}{}
			if err := upsertSourceTx(ctx, transaction, apply, change.Ref, now); err != nil {
				return err
			}
			continue
		}
		if change.Kind == domain.ChangeDelete {
			if err := deleteSourceTx(
				ctx,
				transaction,
				apply.ConnectorID,
				change.Ref.ExternalID,
			); err != nil {
				return err
			}
		}
	}

	if apply.Reset && apply.Complete {
		rows, err := transaction.Query(
			ctx,
			`SELECT external_id FROM knowledge_sources
			  WHERE connector_id = $1 AND state <> 'deleted'`,
			apply.ConnectorID,
		)
		if err != nil {
			return fmt.Errorf("list sources for snapshot reset: %w", err)
		}
		missing := make([]string, 0)
		for rows.Next() {
			var externalID string
			if err := rows.Scan(&externalID); err != nil {
				rows.Close()
				return fmt.Errorf("scan source for snapshot reset: %w", err)
			}
			if _, exists := seen[externalID]; !exists {
				missing = append(missing, externalID)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return fmt.Errorf("iterate snapshot reset sources: %w", err)
		}
		rows.Close()
		for _, externalID := range missing {
			if err := deleteSourceTx(ctx, transaction, apply.ConnectorID, externalID); err != nil {
				return err
			}
		}
	}

	if apply.Complete {
		if _, err := transaction.Exec(
			ctx,
			`UPDATE knowledge_connectors
			    SET scan_cursor = $2,
			        last_scan_completed_at = $3,
			        status = CASE WHEN enabled THEN 'ok' ELSE 'disabled' END,
			        last_error_code = '',
			        last_error_message = ''
			  WHERE id = $1`,
			apply.ConnectorID,
			apply.NextCursor,
			now,
		); err != nil {
			return fmt.Errorf("complete connector scan: %w", err)
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit apply scan: %w", err)
	}
	return nil
}

type existingSource struct {
	id             string
	indexedVersion string
	desiredVersion string
	state          domain.SourceState
	embeddingState domain.EmbeddingState
}

func upsertSourceTx(
	ctx context.Context,
	transaction pgx.Tx,
	apply ScanApply,
	ref domain.SourceRef,
	now time.Time,
) error {
	if ref.ExternalID == "" {
		return errors.New("source external ID is required")
	}
	if ref.ConnectorID != "" && ref.ConnectorID != apply.ConnectorID {
		return fmt.Errorf("source connector mismatch")
	}
	pathPayload, err := json.Marshal(ref.Path)
	if err != nil {
		return fmt.Errorf("encode source path: %w", err)
	}
	metadataVersion := MetadataVersion(ref.Title, ref.Path, ref.MIMEType, ref.Revision)
	desiredVersion := DesiredVersion(
		metadataVersion,
		apply.IndexVersion,
		apply.ChunkerVersion,
	)
	sourceID := SourceID(apply.ConnectorID, ref.ExternalID)

	var existing existingSource
	err = transaction.QueryRow(
		ctx,
		`SELECT id, indexed_version, desired_version, state, embedding_state
		   FROM knowledge_sources
		  WHERE connector_id = $1 AND external_id = $2
		  FOR UPDATE`,
		apply.ConnectorID,
		ref.ExternalID,
	).Scan(
		&existing.id,
		&existing.indexedVersion,
		&existing.desiredVersion,
		&existing.state,
		&existing.embeddingState,
	)
	isNew := errors.Is(err, pgx.ErrNoRows)
	if err != nil && !isNew {
		return fmt.Errorf("lookup source for scan: %w", err)
	}
	if isNew {
		embeddingState := domain.EmbeddingDisabled
		if apply.EmbeddingEnabled {
			embeddingState = domain.EmbeddingPending
		}
		_, err := transaction.Exec(
			ctx,
			`INSERT INTO knowledge_sources (
			   id, connector_id, external_id, source_kind, title, path_json,
			   mime_type, source_updated_at, source_revision, metadata_version,
			   desired_version, state, embedding_state
			 ) VALUES (
			   $1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, 'pending', $12
			 )`,
			sourceID,
			apply.ConnectorID,
			ref.ExternalID,
			nonEmpty(ref.SourceKind, "document"),
			ref.Title,
			string(pathPayload),
			nonEmpty(ref.MIMEType, "text/markdown"),
			ref.UpdatedAt.UTC(),
			ref.Revision,
			metadataVersion,
			desiredVersion,
			embeddingState,
		)
		if err != nil {
			return fmt.Errorf("insert scanned source: %w", err)
		}
		existing.id = sourceID
		if err := enqueueJobTx(
			ctx,
			transaction,
			sourceID,
			domain.JobIndex,
			desiredVersion,
			"",
			now,
		); err != nil {
			return err
		}
		return nil
	}

	desiredChanged := existing.desiredVersion != desiredVersion
	state := existing.state
	embeddingState := existing.embeddingState
	clearIndexError := false
	if existing.state == domain.SourceDeleted {
		state = domain.SourcePending
		clearIndexError = true
		embeddingState = domain.EmbeddingPending
		if !apply.EmbeddingEnabled {
			embeddingState = domain.EmbeddingDisabled
		}
	} else if desiredChanged {
		if existing.indexedVersion == desiredVersion {
			state = domain.SourceReady
		} else {
			state = domain.SourcePending
		}
		clearIndexError = true
		if apply.EmbeddingEnabled {
			embeddingState = domain.EmbeddingPending
		} else {
			embeddingState = domain.EmbeddingDisabled
		}
	} else if !apply.EmbeddingEnabled {
		embeddingState = domain.EmbeddingDisabled
	}

	_, err = transaction.Exec(
		ctx,
		`UPDATE knowledge_sources SET
		   source_kind = $3, title = $4, path_json = $5::jsonb,
		   mime_type = $6, source_updated_at = $7, source_revision = $8,
		   metadata_version = $9, desired_version = $10,
		   state = $11, embedding_state = $12,
		   index_error_code = CASE WHEN $13 THEN '' ELSE index_error_code END,
		   index_error_message = CASE WHEN $13 THEN '' ELSE index_error_message END
		 WHERE connector_id = $1 AND external_id = $2`,
		apply.ConnectorID,
		ref.ExternalID,
		nonEmpty(ref.SourceKind, "document"),
		ref.Title,
		string(pathPayload),
		nonEmpty(ref.MIMEType, "text/markdown"),
		ref.UpdatedAt.UTC(),
		ref.Revision,
		metadataVersion,
		desiredVersion,
		state,
		embeddingState,
		clearIndexError,
	)
	if err != nil {
		return fmt.Errorf("update scanned source: %w", err)
	}
	if desiredChanged && existing.indexedVersion != desiredVersion {
		if err := enqueueJobTx(
			ctx,
			transaction,
			existing.id,
			domain.JobIndex,
			desiredVersion,
			"",
			now,
		); err != nil {
			return err
		}
	}
	return nil
}

func deleteSourceTx(
	ctx context.Context,
	transaction pgx.Tx,
	connectorID string,
	externalID string,
) error {
	var sourceID string
	err := transaction.QueryRow(
		ctx,
		`SELECT id FROM knowledge_sources
		  WHERE connector_id = $1 AND external_id = $2
		  FOR UPDATE`,
		connectorID,
		externalID,
	).Scan(&sourceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("lookup source for delete: %w", err)
	}
	if _, err := transaction.Exec(
		ctx,
		`UPDATE knowledge_sources SET
		   state = 'deleted', indexed_version = '', indexed_revision = '',
		   indexed_content_hash = '', indexed_at = NULL,
		   embedding_state = 'disabled',
		   index_error_code = '', index_error_message = '',
		   embedding_error_code = '', embedding_error_message = ''
		 WHERE id = $1`,
		sourceID,
	); err != nil {
		return fmt.Errorf("mark source deleted: %w", err)
	}
	if _, err := transaction.Exec(
		ctx,
		`DELETE FROM knowledge_chunks WHERE source_id = $1`,
		sourceID,
	); err != nil {
		return fmt.Errorf("delete source chunks: %w", err)
	}
	if _, err := transaction.Exec(
		ctx,
		`DELETE FROM knowledge_jobs
		  WHERE source_id = $1 AND status IN ('queued', 'running')`,
		sourceID,
	); err != nil {
		return fmt.Errorf("delete source active jobs: %w", err)
	}
	return nil
}

func enqueueJobTx(
	ctx context.Context,
	transaction pgx.Tx,
	sourceID string,
	kind domain.JobKind,
	targetVersion string,
	profile string,
	now time.Time,
) error {
	id, err := newID("job")
	if err != nil {
		return fmt.Errorf("create job ID: %w", err)
	}
	_, err = transaction.Exec(
		ctx,
		`INSERT INTO knowledge_jobs (
		   id, source_id, kind, status, attempts, target_version,
		   embedding_profile, available_at, created_at
		 ) VALUES ($1, $2, $3, 'queued', 0, $4, $5, $6, $6)
		 ON CONFLICT DO NOTHING`,
		id,
		sourceID,
		string(kind),
		targetVersion,
		profile,
		now,
	)
	if err != nil {
		return fmt.Errorf("enqueue %s job: %w", kind, err)
	}
	return nil
}

func nonEmpty(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}
