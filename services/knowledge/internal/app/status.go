package app

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/connector"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

var (
	ErrInvalidRetryKind        = errors.New("invalid retry kind")
	ErrInvalidRebuildScope     = errors.New("invalid rebuild scope")
	ErrSourceConnectorMismatch = errors.New("source does not belong to connector")
)

type ControlStore interface {
	Status(context.Context, store.StatusQuery) (domain.Status, error)
	Retry(context.Context, store.RetrySelection) (int, error)
	Rebuild(context.Context, store.RebuildSelection) (int, error)
	GetConnector(context.Context, string) (store.ConnectorRecord, error)
	ListConnectors(context.Context) ([]store.ConnectorRecord, error)
	ListIndexedSources(context.Context, store.SourceListQuery) ([]domain.IndexedSource, int, error)
}

type ServiceConfig struct {
	Store            ControlStore
	Profile          embedding.Profile
	Configured       bool
	EmbeddingEnabled bool
	IndexVersion     string
	ChunkerVersion   string
	RetrievalVersion string
	Worker           func() (time.Time, int)
	SyncCoordinator  *SyncCoordinator
}

type Service struct {
	store            ControlStore
	profile          embedding.Profile
	configured       bool
	embeddingEnabled bool
	indexVersion     string
	chunkerVersion   string
	worker           func() (time.Time, int)
	syncCoordinator  *SyncCoordinator
}

func NewService(config ServiceConfig) *Service {
	indexVersion := config.IndexVersion
	if indexVersion == "" {
		indexVersion = domain.IndexVersion
	}
	chunkerVersion := config.ChunkerVersion
	if chunkerVersion == "" {
		chunkerVersion = domain.ChunkerVersion
	}
	return &Service{
		store:            config.Store,
		profile:          config.Profile,
		configured:       config.Configured,
		embeddingEnabled: config.EmbeddingEnabled,
		indexVersion:     indexVersion,
		chunkerVersion:   chunkerVersion,
		worker:           config.Worker,
		syncCoordinator:  config.SyncCoordinator,
	}
}

func (s *Service) Status(ctx context.Context) (domain.Status, error) {
	query := store.StatusQuery{
		Profile:    s.profile.ID,
		Provider:   s.profile.Provider,
		Model:      s.profile.Model,
		Dimensions: s.profile.Dimensions,
		Configured: s.configured,
	}
	if s.worker != nil {
		heartbeat, activeJobs := s.worker()
		if !heartbeat.IsZero() {
			value := heartbeat
			query.WorkerHeartbeatAt = &value
		}
		query.ActiveJobs = activeJobs
	}
	return s.store.Status(ctx, query)
}

func (s *Service) Connectors(
	ctx context.Context,
) ([]domain.ConnectorSummary, error) {
	records, err := s.store.ListConnectors(ctx)
	if err != nil {
		return nil, err
	}
	result := make([]domain.ConnectorSummary, 0, len(records))
	for _, record := range records {
		result = append(result, record.ConnectorSummary)
	}
	return result, nil
}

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

func (s *Service) ListSources(
	ctx context.Context,
	limit int,
) (domain.SourceListResult, error) {
	normalized := normalizeSourceListLimit(limit)
	items, total, err := s.store.ListIndexedSources(
		ctx,
		store.SourceListQuery{Limit: normalized},
	)
	if err != nil {
		return domain.SourceListResult{}, err
	}
	if items == nil {
		items = []domain.IndexedSource{}
	}
	return domain.SourceListResult{
		Items:     items,
		Total:     total,
		Limit:     normalized,
		Truncated: total > len(items),
	}, nil
}

func (s *Service) Retry(
	ctx context.Context,
	request domain.RetryRequest,
) (int, error) {
	if request.Kind != "" &&
		request.Kind != string(domain.JobIndex) &&
		request.Kind != string(domain.JobEmbed) {
		return 0, ErrInvalidRetryKind
	}
	if request.ConnectorID != "" {
		if _, err := s.store.GetConnector(ctx, request.ConnectorID); err != nil {
			return 0, err
		}
	}
	count, err := s.store.Retry(ctx, store.RetrySelection{
		ConnectorID:      request.ConnectorID,
		SourceID:         request.SourceID,
		Kind:             request.Kind,
		Profile:          s.profile.ID,
		EmbeddingEnabled: s.embeddingEnabled,
		IndexVersion:     s.indexVersion,
		ChunkerVersion:   s.chunkerVersion,
		Now:              time.Now().UTC(),
	})
	if errors.Is(err, store.ErrInvalidRetrySelection) {
		return 0, ErrInvalidRetryKind
	}
	if errors.Is(err, store.ErrSourceConnectorMismatch) {
		return 0, ErrSourceConnectorMismatch
	}
	return count, err
}

func (s *Service) Rebuild(
	ctx context.Context,
	request domain.RebuildRequest,
) (int, error) {
	scope := request.Scope
	if scope == "" {
		scope = "all"
	}
	if scope != "all" && scope != "index" && scope != "embeddings" {
		return 0, ErrInvalidRebuildScope
	}
	if request.ConnectorID != "" {
		if _, err := s.store.GetConnector(ctx, request.ConnectorID); err != nil {
			return 0, err
		}
	}
	count, err := s.store.Rebuild(ctx, store.RebuildSelection{
		ConnectorID:      request.ConnectorID,
		Scope:            scope,
		Profile:          s.profile.ID,
		EmbeddingEnabled: s.embeddingEnabled,
		IndexVersion:     s.indexVersion,
		ChunkerVersion:   s.chunkerVersion,
		Now:              time.Now().UTC(),
	})
	if errors.Is(err, store.ErrInvalidRebuildSelection) {
		return 0, ErrInvalidRebuildScope
	}
	return count, err
}

func (s *Service) RequestSync(
	ctx context.Context,
	connectorID string,
) (int, error) {
	if s.syncCoordinator == nil {
		return 0, domain.ErrUnavailable
	}
	if connectorID != "" {
		record, err := s.store.GetConnector(ctx, connectorID)
		if err != nil {
			return 0, err
		}
		if !record.Enabled {
			return 0, nil
		}
		if err := s.syncCoordinator.Request(ctx, connectorID); err != nil {
			return 0, err
		}
		return 1, nil
	}
	connectors, err := s.store.ListConnectors(ctx)
	if err != nil {
		return 0, err
	}
	accepted := 0
	for _, record := range connectors {
		if !record.Enabled {
			continue
		}
		if err := s.syncCoordinator.Request(ctx, record.ID); err != nil {
			return accepted, err
		}
		accepted++
	}
	return accepted, nil
}

type ConnectorSyncer interface {
	SyncConnector(context.Context, string) error
}

type syncState struct {
	pending bool
}

type SyncCoordinator struct {
	syncer     ConnectorSyncer
	connectors *connector.Registry
	ctx        context.Context
	cancel     context.CancelFunc

	mu     sync.Mutex
	states map[string]*syncState
	wg     sync.WaitGroup
}

func NewSyncCoordinator(
	syncer ConnectorSyncer,
	connectors *connector.Registry,
) *SyncCoordinator {
	ctx, cancel := context.WithCancel(context.Background())
	return &SyncCoordinator{
		syncer:     syncer,
		connectors: connectors,
		ctx:        ctx,
		cancel:     cancel,
		states:     make(map[string]*syncState),
	}
}

func (c *SyncCoordinator) Request(
	ctx context.Context,
	connectorID string,
) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if c.connectors != nil {
		if _, exists := c.connectors.Get(connectorID); !exists {
			return domain.ErrConnectorNotFound
		}
	}
	c.mu.Lock()
	if err := c.ctx.Err(); err != nil {
		c.mu.Unlock()
		return err
	}
	state, running := c.states[connectorID]
	if running {
		state.pending = true
		c.mu.Unlock()
		return nil
	}
	c.states[connectorID] = &syncState{}
	c.wg.Add(1)
	c.mu.Unlock()
	go c.run(connectorID)
	return nil
}

func (c *SyncCoordinator) run(connectorID string) {
	defer c.wg.Done()
	for {
		_ = c.syncer.SyncConnector(c.ctx, connectorID)
		c.mu.Lock()
		state := c.states[connectorID]
		if state != nil && state.pending && c.ctx.Err() == nil {
			state.pending = false
			c.mu.Unlock()
			continue
		}
		delete(c.states, connectorID)
		c.mu.Unlock()
		return
	}
}

func (c *SyncCoordinator) Wait() {
	c.wg.Wait()
}

func (c *SyncCoordinator) Close() {
	c.cancel()
	c.Wait()
}
