package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

type Postgres struct {
	pool *pgxpool.Pool
}

func Open(ctx context.Context, databaseURL string) (*Postgres, error) {
	store, err := OpenLazy(ctx, databaseURL)
	if err != nil {
		return nil, err
	}
	if err := store.Ping(ctx); err != nil {
		store.Close()
		return nil, fmt.Errorf("ping knowledge database: %w", err)
	}
	return store, nil
}

func OpenLazy(ctx context.Context, databaseURL string) (*Postgres, error) {
	config, err := pgxpool.ParseConfig(strings.TrimSpace(databaseURL))
	if err != nil {
		return nil, errors.New("parse knowledge database URL: invalid configuration")
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("open knowledge database: %w", err)
	}
	return &Postgres{pool: pool}, nil
}

func (s *Postgres) Close() {
	if s != nil && s.pool != nil {
		s.pool.Close()
	}
}

func (s *Postgres) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func SourceID(connectorID, externalID string) string {
	sum := sha256.Sum256([]byte(connectorID + "\x00" + externalID))
	return "src_" + hex.EncodeToString(sum[:16])
}

func MetadataVersion(
	title string,
	path []domain.PathSegment,
	mimeType string,
	revision string,
) string {
	pathPayload, _ := json.Marshal(path)
	payload, _ := json.Marshal(struct {
		Title    string `json:"title"`
		Path     string `json:"path"`
		MIMEType string `json:"mimeType"`
		Revision string `json:"revision"`
	}{
		Title:    title,
		Path:     string(pathPayload),
		MIMEType: mimeType,
		Revision: revision,
	})
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}

func DesiredVersion(metadataVersion, indexVersion, chunkerVersion string) string {
	sum := sha256.Sum256([]byte(
		metadataVersion + "\x00" + indexVersion + "\x00" + chunkerVersion,
	))
	return hex.EncodeToString(sum[:])
}

func FormatVector(vector []float32) (string, error) {
	if len(vector) == 0 {
		return "", errors.New("embedding vector is empty")
	}
	values := make([]string, 0, len(vector))
	for _, value := range vector {
		if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
			return "", errors.New("embedding vector contains a non-finite value")
		}
		values = append(values, strconv.FormatFloat(float64(value), 'g', -1, 32))
	}
	return "[" + strings.Join(values, ",") + "]", nil
}

func (s *Postgres) EnsureConnector(
	ctx context.Context,
	config ConnectorConfig,
) error {
	status := domain.ConnectorStatusDisabled
	if config.Enabled {
		status = domain.ConnectorStatusOK
	}
	_, err := s.pool.Exec(
		ctx,
		`INSERT INTO knowledge_connectors (
		   id, kind, display_name, enabled, status
		 ) VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (id) DO UPDATE SET
		   kind = EXCLUDED.kind,
		   display_name = EXCLUDED.display_name,
		   enabled = EXCLUDED.enabled,
		   status = CASE
		     WHEN NOT EXCLUDED.enabled THEN 'disabled'
		     WHEN knowledge_connectors.enabled IS DISTINCT FROM EXCLUDED.enabled THEN 'ok'
		     ELSE knowledge_connectors.status
		   END`,
		config.ID,
		config.Kind,
		config.DisplayName,
		config.Enabled,
		status,
	)
	if err != nil {
		return fmt.Errorf("ensure connector %s: %w", config.ID, err)
	}
	return nil
}

func (s *Postgres) GetConnector(
	ctx context.Context,
	id string,
) (ConnectorRecord, error) {
	row := s.pool.QueryRow(
		ctx,
		`SELECT id, kind, display_name, enabled, status,
		        scan_cursor, last_scan_started_at, last_scan_completed_at,
		        last_error_code, last_error_message,
		        (SELECT count(*) FROM knowledge_sources s
		          WHERE s.connector_id = knowledge_connectors.id
		            AND s.state <> 'deleted')::int
		   FROM knowledge_connectors
		  WHERE id = $1`,
		id,
	)
	record, err := scanConnector(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return ConnectorRecord{}, domain.ErrConnectorNotFound
	}
	if err != nil {
		return ConnectorRecord{}, fmt.Errorf("get connector: %w", err)
	}
	return record, nil
}

func (s *Postgres) ListConnectors(ctx context.Context) ([]ConnectorRecord, error) {
	rows, err := s.pool.Query(
		ctx,
		`SELECT id, kind, display_name, enabled, status,
		        scan_cursor, last_scan_started_at, last_scan_completed_at,
		        last_error_code, last_error_message,
		        (SELECT count(*) FROM knowledge_sources s
		          WHERE s.connector_id = knowledge_connectors.id
		            AND s.state <> 'deleted')::int
		   FROM knowledge_connectors
		  ORDER BY id`,
	)
	if err != nil {
		return nil, fmt.Errorf("list connectors: %w", err)
	}
	defer rows.Close()
	records := make([]ConnectorRecord, 0)
	for rows.Next() {
		record, err := scanConnector(rows)
		if err != nil {
			return nil, fmt.Errorf("scan connector: %w", err)
		}
		records = append(records, record)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate connectors: %w", err)
	}
	return records, nil
}

type connectorScanner interface {
	Scan(...any) error
}

func scanConnector(scanner connectorScanner) (ConnectorRecord, error) {
	var record ConnectorRecord
	var status string
	if err := scanner.Scan(
		&record.ID,
		&record.Kind,
		&record.DisplayName,
		&record.Enabled,
		&status,
		&record.ScanCursor,
		&record.LastScanStartedAt,
		&record.LastScanCompleted,
		&record.LastErrorCode,
		&record.LastErrorMessage,
		&record.SourceCount,
	); err != nil {
		return ConnectorRecord{}, err
	}
	record.Status = domain.ConnectorStatus(status)
	record.Searchable = record.Enabled &&
		(record.Status == domain.ConnectorStatusOK ||
			record.Status == domain.ConnectorStatusDegraded)
	return record, nil
}

func (s *Postgres) MarkScanStarted(
	ctx context.Context,
	connectorID string,
	at time.Time,
) error {
	_, err := s.pool.Exec(
		ctx,
		`UPDATE knowledge_connectors
		    SET last_scan_started_at = $2
		  WHERE id = $1`,
		connectorID,
		at,
	)
	if err != nil {
		return fmt.Errorf("mark connector scan started: %w", err)
	}
	return nil
}

func (s *Postgres) MarkConnectorFailure(
	ctx context.Context,
	connectorID string,
	kind domain.ConnectorErrorKind,
	code string,
	message string,
	now time.Time,
) error {
	status := domain.ConnectorStatusDegraded
	switch kind {
	case domain.ConnectorAuthRevoked:
		status = domain.ConnectorStatusAuthRevoked
	case domain.ConnectorPermissionDenied:
		status = domain.ConnectorStatusAuthRevoked
	}
	if len(message) > 200 {
		message = message[:200]
	}
	_, err := s.pool.Exec(
		ctx,
		`UPDATE knowledge_connectors
		    SET status = $2, last_error_code = $3, last_error_message = $4,
		        last_scan_completed_at = CASE WHEN $2 = 'degraded' THEN last_scan_completed_at ELSE last_scan_completed_at END
		  WHERE id = $1`,
		connectorID,
		status,
		code,
		message,
	)
	if err != nil {
		return fmt.Errorf("mark connector failure: %w", err)
	}
	_ = now
	return nil
}

func (s *Postgres) GetSource(
	ctx context.Context,
	id string,
) (SourceRecord, error) {
	record, err := getSourceQuery(
		ctx,
		s.pool,
		id,
		false,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return SourceRecord{}, domain.ErrSourceNotFound
	}
	if err != nil {
		return SourceRecord{}, fmt.Errorf("get source: %w", err)
	}
	if record.State == domain.SourceDeleted {
		return SourceRecord{}, domain.ErrSourceNotFound
	}
	return record, nil
}

type sourceQueryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

const sourceColumns = `
  id, connector_id, external_id, source_kind, title, path_json, mime_type,
  source_updated_at, source_revision, metadata_version, desired_version,
  indexed_revision, indexed_content_hash, indexed_version, indexed_at,
  index_version, chunker_version, state, embedding_state,
  index_error_code, index_error_message,
  embedding_error_code, embedding_error_message`

func getSourceQuery(
	ctx context.Context,
	queryer sourceQueryer,
	id string,
	forUpdate bool,
) (SourceRecord, error) {
	statement := `SELECT ` + sourceColumns + `
	  FROM knowledge_sources
	 WHERE id = $1`
	if forUpdate {
		statement += ` FOR UPDATE`
	}
	record, err := scanSource(queryer.QueryRow(ctx, statement, id))
	if err != nil {
		return SourceRecord{}, err
	}
	return record, nil
}

func scanSource(scanner connectorScanner) (SourceRecord, error) {
	var record SourceRecord
	var pathPayload []byte
	var state string
	var embeddingState string
	if err := scanner.Scan(
		&record.ID,
		&record.ConnectorID,
		&record.ExternalID,
		&record.SourceKind,
		&record.Title,
		&pathPayload,
		&record.MIMEType,
		&record.SourceUpdatedAt,
		&record.SourceRevision,
		&record.MetadataVersion,
		&record.DesiredVersion,
		&record.IndexedRevision,
		&record.IndexedContentHash,
		&record.IndexedVersion,
		&record.IndexedAt,
		&record.IndexVersion,
		&record.ChunkerVersion,
		&state,
		&embeddingState,
		&record.IndexErrorCode,
		&record.IndexErrorMessage,
		&record.EmbeddingErrorCode,
		&record.EmbeddingErrorMessage,
	); err != nil {
		return SourceRecord{}, err
	}
	record.State = domain.SourceState(state)
	record.EmbeddingState = domain.EmbeddingState(embeddingState)
	record.Path = make([]domain.PathSegment, 0)
	if len(pathPayload) > 0 {
		_ = json.Unmarshal(pathPayload, &record.Path)
	}
	return record, nil
}

func newID(prefix string) (string, error) {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		return "", err
	}
	return prefix + "_" + hex.EncodeToString(value[:]), nil
}
