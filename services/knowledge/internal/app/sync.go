package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/connector"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type SyncStore interface {
	GetConnector(context.Context, string) (store.ConnectorRecord, error)
	MarkScanStarted(context.Context, string, time.Time) error
	ApplyScan(context.Context, store.ScanApply) error
	MarkConnectorFailure(
		context.Context,
		string,
		domain.ConnectorErrorKind,
		string,
		string,
		time.Time,
	) error
}

type SyncConfig struct {
	Store            SyncStore
	Connectors       *connector.Registry
	IndexVersion     string
	ChunkerVersion   string
	EmbeddingEnabled bool
	Now              func() time.Time
}

type Syncer struct {
	store            SyncStore
	connectors       *connector.Registry
	indexVersion     string
	chunkerVersion   string
	embeddingEnabled bool
	now              func() time.Time
}

func NewSyncer(config SyncConfig) *Syncer {
	indexVersion := config.IndexVersion
	if indexVersion == "" {
		indexVersion = domain.IndexVersion
	}
	chunkerVersion := config.ChunkerVersion
	if chunkerVersion == "" {
		chunkerVersion = domain.ChunkerVersion
	}
	now := config.Now
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	return &Syncer{
		store:            config.Store,
		connectors:       config.Connectors,
		indexVersion:     indexVersion,
		chunkerVersion:   chunkerVersion,
		embeddingEnabled: config.EmbeddingEnabled,
		now:              now,
	}
}

func (s *Syncer) SyncConnector(ctx context.Context, connectorID string) error {
	item, ok := s.connectors.Get(connectorID)
	if !ok {
		return domain.ErrConnectorNotFound
	}
	connectorRecord, err := s.store.GetConnector(ctx, connectorID)
	if err != nil {
		return err
	}
	now := s.now()
	if err := s.store.MarkScanStarted(ctx, connectorID, now); err != nil {
		return err
	}
	cursor := connectorRecord.ScanCursor
	for pageNumber := 0; pageNumber < 1000; pageNumber++ {
		page, err := item.Scan(ctx, cursor)
		if err != nil {
			s.markFailure(ctx, connectorID, err, now)
			return err
		}
		if err := s.store.ApplyScan(ctx, store.ScanApply{
			ConnectorID:      connectorID,
			Changes:          page.Changes,
			NextCursor:       page.NextCursor,
			Reset:            page.Reset,
			Complete:         page.Complete,
			Now:              now,
			IndexVersion:     s.indexVersion,
			ChunkerVersion:   s.chunkerVersion,
			EmbeddingEnabled: s.embeddingEnabled,
		}); err != nil {
			return err
		}
		if page.Complete {
			return nil
		}
		if strings.TrimSpace(page.NextCursor) == "" {
			err := &domain.ConnectorError{
				Kind: domain.ConnectorTransient,
				Code: "INCOMPLETE_SCAN",
				Err:  errors.New("connector returned an incomplete page without a cursor"),
			}
			s.markFailure(ctx, connectorID, err, now)
			return err
		}
		cursor = page.NextCursor
	}
	err = &domain.ConnectorError{
		Kind: domain.ConnectorTransient,
		Code: "SCAN_TOO_LONG",
		Err:  errors.New("connector scan exceeded the page limit"),
	}
	s.markFailure(ctx, connectorID, err, now)
	return err
}

func (s *Syncer) markFailure(
	ctx context.Context,
	connectorID string,
	err error,
	now time.Time,
) {
	kind := domain.ConnectorTransient
	code := "SCAN_FAILED"
	var classified *domain.ConnectorError
	if errors.As(err, &classified) {
		kind = classified.Kind
		if classified.Code != "" {
			code = classified.Code
		}
	}
	_ = s.store.MarkConnectorFailure(
		ctx,
		connectorID,
		kind,
		code,
		fmt.Sprintf("connector scan failed: %s", code),
		now,
	)
}
