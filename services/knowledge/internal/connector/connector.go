package connector

import (
	"context"
	"errors"
	"sort"
	"sync"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

var ErrDuplicateConnector = errors.New("duplicate connector")

// SourceConnector is the read-only source boundary used by indexing.
type SourceConnector interface {
	ID() string
	Kind() string
	Scan(ctx context.Context, cursor string) (domain.ScanPage, error)
	Open(ctx context.Context, ref domain.SourceRef, revision string) (domain.SourceContent, error)
}

type Registry struct {
	mu         sync.RWMutex
	connectors map[string]SourceConnector
}

func NewRegistry(connectors ...SourceConnector) *Registry {
	registry := &Registry{connectors: make(map[string]SourceConnector)}
	for _, item := range connectors {
		_ = registry.Register(item)
	}
	return registry
}

func (r *Registry) Register(item SourceConnector) error {
	if item == nil || item.ID() == "" {
		return errors.New("invalid connector")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.connectors[item.ID()]; exists {
		return ErrDuplicateConnector
	}
	r.connectors[item.ID()] = item
	return nil
}

func (r *Registry) Get(id string) (SourceConnector, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	item, ok := r.connectors[id]
	return item, ok
}

func (r *Registry) List() []SourceConnector {
	r.mu.RLock()
	defer r.mu.RUnlock()
	items := make([]SourceConnector, 0, len(r.connectors))
	for _, item := range r.connectors {
		items = append(items, item)
	}
	sort.Slice(items, func(left, right int) bool {
		return items[left].ID() < items[right].ID()
	})
	return items
}
