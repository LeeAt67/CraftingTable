package store

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

const (
	defaultSourceListLimit = 20
	maxSourceListLimit     = 50
)

func normalizeSourceListLimit(limit int) int {
	if limit <= 0 {
		return defaultSourceListLimit
	}
	if limit > maxSourceListLimit {
		return maxSourceListLimit
	}
	return limit
}

func (s *Postgres) ListIndexedSources(
	ctx context.Context,
	query SourceListQuery,
) ([]domain.IndexedSource, int, error) {
	limit := normalizeSourceListLimit(query.Limit)
	var total int
	if err := s.pool.QueryRow(
		ctx,
		`SELECT count(*)::int
		   FROM knowledge_sources source
		   JOIN knowledge_connectors connector ON connector.id = source.connector_id
		  WHERE source.state <> 'deleted'
		    AND source.indexed_version <> ''
		    AND connector.enabled
		    AND connector.status IN ('ok', 'degraded')`,
	).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count indexed knowledge sources: %w", err)
	}

	rows, err := s.pool.Query(
		ctx,
		`SELECT source.connector_id, source.source_kind, source.external_id,
		        source.title, source.path_json, source.mime_type,
		        source.source_updated_at
		   FROM knowledge_sources source
		   JOIN knowledge_connectors connector ON connector.id = source.connector_id
		  WHERE source.state <> 'deleted'
		    AND source.indexed_version <> ''
		    AND connector.enabled
		    AND connector.status IN ('ok', 'degraded')
		  ORDER BY lower(source.title) ASC, source.external_id ASC
		  LIMIT $1`,
		limit,
	)
	if err != nil {
		return nil, 0, fmt.Errorf("list indexed knowledge sources: %w", err)
	}
	defer rows.Close()

	items := make([]domain.IndexedSource, 0)
	for rows.Next() {
		var (
			item     domain.IndexedSource
			pathJSON []byte
		)
		if err := rows.Scan(
			&item.ConnectorID,
			&item.SourceKind,
			&item.ExternalID,
			&item.Title,
			&pathJSON,
			&item.MIMEType,
			&item.UpdatedAt,
		); err != nil {
			return nil, 0, fmt.Errorf("scan indexed knowledge source: %w", err)
		}
		item.Path = make([]domain.PathSegment, 0)
		_ = json.Unmarshal(pathJSON, &item.Path)
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate indexed knowledge sources: %w", err)
	}
	return items, total, nil
}
