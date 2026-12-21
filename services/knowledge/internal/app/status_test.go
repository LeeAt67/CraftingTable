package app

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/connector"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type controlStoreStub struct {
	statusQuery store.StatusQuery
	status      domain.Status
	statusErr   error

	connectors map[string]store.ConnectorRecord
	list       []store.ConnectorRecord

	retrySelection   store.RetrySelection
	retryCount       int
	retryErr         error
	rebuildSelection store.RebuildSelection
	rebuildCount     int
	rebuildErr       error
}

func (s *controlStoreStub) Status(
	_ context.Context,
	query store.StatusQuery,
) (domain.Status, error) {
	s.statusQuery = query
	return s.status, s.statusErr
}

func (s *controlStoreStub) Retry(
	_ context.Context,
	selection store.RetrySelection,
) (int, error) {
	s.retrySelection = selection
	return s.retryCount, s.retryErr
}

func (s *controlStoreStub) Rebuild(
	_ context.Context,
	selection store.RebuildSelection,
) (int, error) {
	s.rebuildSelection = selection
	return s.rebuildCount, s.rebuildErr
}

func (s *controlStoreStub) GetConnector(
	_ context.Context,
	id string,
) (store.ConnectorRecord, error) {
	record, exists := s.connectors[id]
	if !exists {
		return store.ConnectorRecord{}, domain.ErrConnectorNotFound
	}
	return record, nil
}

func (s *controlStoreStub) ListConnectors(
	context.Context,
) ([]store.ConnectorRecord, error) {
	return s.list, nil
}

func TestServiceStatusPassesEmbeddingProfileAndWorkerSummary(t *testing.T) {
	heartbeat := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	fake := &controlStoreStub{
		status: domain.Status{Service: "ok"},
	}
	service := NewService(ServiceConfig{
		Store: fake,
		Profile: embedding.Profile{
			ID:         "profile-1",
			Provider:   "openai_compatible",
			Model:      "embedding-model",
			Dimensions: 3,
		},
		Configured: true,
		Worker: func() (time.Time, int) {
			return heartbeat, 2
		},
	})

	status, err := service.Status(context.Background())
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if status.Service != "ok" {
		t.Fatalf("status = %#v", status)
	}
	if fake.statusQuery.Profile != "profile-1" ||
		fake.statusQuery.Provider != "openai_compatible" ||
		fake.statusQuery.Model != "embedding-model" ||
		fake.statusQuery.Dimensions != 3 ||
		!fake.statusQuery.Configured {
		t.Fatalf("status query = %#v", fake.statusQuery)
	}
	if fake.statusQuery.WorkerHeartbeatAt == nil ||
		!fake.statusQuery.WorkerHeartbeatAt.Equal(heartbeat) ||
		fake.statusQuery.ActiveJobs != 2 {
		t.Fatalf("worker query = %#v", fake.statusQuery)
	}
}

func TestServiceRetryValidatesKindConnectorAndProfile(t *testing.T) {
	fake := &controlStoreStub{
		connectors: map[string]store.ConnectorRecord{
			"documents": {},
		},
		retryCount: 1,
	}
	service := NewService(ServiceConfig{
		Store: fake,
		Profile: embedding.Profile{
			ID:         "profile-1",
			Dimensions: 3,
		},
		EmbeddingEnabled: true,
	})

	if _, err := service.Retry(context.Background(), domain.RetryRequest{
		Kind: "other",
	}); !errors.Is(err, ErrInvalidRetryKind) {
		t.Fatalf("invalid kind error = %v", err)
	}
	if fake.retrySelection.Kind != "" {
		t.Fatal("invalid request reached store")
	}

	if _, err := service.Retry(context.Background(), domain.RetryRequest{
		ConnectorID: "missing",
	}); !errors.Is(err, domain.ErrConnectorNotFound) {
		t.Fatalf("missing connector error = %v", err)
	}

	count, err := service.Retry(context.Background(), domain.RetryRequest{
		SourceID:    "source-1",
		ConnectorID: "documents",
		Kind:        "embed",
	})
	if err != nil || count != 1 {
		t.Fatalf("Retry = %d, %v", count, err)
	}
	if fake.retrySelection.Profile != "profile-1" ||
		!fake.retrySelection.EmbeddingEnabled ||
		fake.retrySelection.IndexVersion != domain.IndexVersion ||
		fake.retrySelection.ChunkerVersion != domain.ChunkerVersion {
		t.Fatalf("retry selection = %#v", fake.retrySelection)
	}

	fake.retryErr = store.ErrSourceConnectorMismatch
	if _, err := service.Retry(context.Background(), domain.RetryRequest{
		SourceID:    "source-1",
		ConnectorID: "documents",
	}); !errors.Is(err, ErrSourceConnectorMismatch) {
		t.Fatalf("mismatch error = %v", err)
	}
}

type blockingSyncer struct {
	mu        sync.Mutex
	calls     int
	started   chan struct{}
	release   chan struct{}
	completed chan struct{}
}

func newBlockingSyncer() *blockingSyncer {
	return &blockingSyncer{
		started:   make(chan struct{}, 4),
		release:   make(chan struct{}),
		completed: make(chan struct{}, 4),
	}
}

func (s *blockingSyncer) SyncConnector(
	ctx context.Context,
	_ string,
) error {
	s.mu.Lock()
	s.calls++
	call := s.calls
	s.mu.Unlock()
	s.started <- struct{}{}
	if call == 1 {
		select {
		case <-s.release:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	s.completed <- struct{}{}
	return nil
}

func TestSyncCoordinatorMergesRepeatedRequestsIntoOneFollowUp(t *testing.T) {
	runner := newBlockingSyncer()
	registry := connector.NewRegistry(&connectorStub{})
	coordinator := NewSyncCoordinator(runner, registry)
	defer coordinator.Close()

	for index := 0; index < 3; index++ {
		if err := coordinator.Request(context.Background(), "documents"); err != nil {
			t.Fatalf("Request %d: %v", index, err)
		}
	}
	select {
	case <-runner.started:
	case <-time.After(time.Second):
		t.Fatal("first sync did not start")
	}
	close(runner.release)
	select {
	case <-runner.completed:
	case <-time.After(time.Second):
		t.Fatal("first sync did not complete")
	}
	select {
	case <-runner.started:
	case <-time.After(time.Second):
		t.Fatal("merged follow-up sync did not start")
	}
	coordinator.Wait()

	runner.mu.Lock()
	calls := runner.calls
	runner.mu.Unlock()
	if calls != 2 {
		t.Fatalf("sync calls = %d, want 2", calls)
	}
}

func TestServiceRequestSyncTargetsOnlyEnabledConnectorsWhenUnspecified(t *testing.T) {
	fake := &controlStoreStub{
		list: []store.ConnectorRecord{
			{
				ConnectorSummary: domain.ConnectorSummary{
					ID:      "documents",
					Enabled: true,
				},
			},
			{
				ConnectorSummary: domain.ConnectorSummary{
					ID:      "disabled",
					Enabled: false,
				},
			},
		},
	}
	service := NewService(ServiceConfig{Store: fake})
	var requested []string
	coordinator := NewSyncCoordinator(
		syncFunc(func(_ context.Context, id string) error {
			requested = append(requested, id)
			return nil
		}),
		nil,
	)
	defer coordinator.Close()
	service.syncCoordinator = coordinator

	count, err := service.RequestSync(context.Background(), "")
	if err != nil || count != 1 {
		t.Fatalf("RequestSync = %d, %v", count, err)
	}
	coordinator.Wait()
	if len(requested) != 1 || requested[0] != "documents" {
		t.Fatalf("requested connectors = %#v", requested)
	}
}

type syncFunc func(context.Context, string) error

func (f syncFunc) SyncConnector(ctx context.Context, id string) error {
	return f(ctx, id)
}
