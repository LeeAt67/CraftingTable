package connector

import (
	"context"
	"errors"
	"testing"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

type stubConnector struct {
	id   string
	kind string
}

func (s stubConnector) ID() string   { return s.id }
func (s stubConnector) Kind() string { return s.kind }
func (s stubConnector) Scan(context.Context, string) (domain.ScanPage, error) {
	return domain.ScanPage{}, nil
}
func (s stubConnector) Open(context.Context, domain.SourceRef, string) (domain.SourceContent, error) {
	return domain.SourceContent{}, nil
}

func TestRegistryRejectsDuplicateAndReturnsStableList(t *testing.T) {
	registry := NewRegistry()
	if err := registry.Register(stubConnector{id: "zeta", kind: "zeta"}); err != nil {
		t.Fatalf("register zeta: %v", err)
	}
	if err := registry.Register(stubConnector{id: "alpha", kind: "alpha"}); err != nil {
		t.Fatalf("register alpha: %v", err)
	}
	if err := registry.Register(stubConnector{id: "alpha", kind: "alpha"}); err == nil {
		t.Fatal("duplicate register succeeded")
	}

	items := registry.List()
	if len(items) != 2 || items[0].ID() != "alpha" || items[1].ID() != "zeta" {
		t.Fatalf("unexpected registry list: %#v", items)
	}
	if _, ok := registry.Get("missing"); ok {
		t.Fatal("missing connector found")
	}
}

func TestConnectorErrorKeepsClassificationAndCause(t *testing.T) {
	cause := errors.New("upstream failed")
	classified := &domain.ConnectorError{
		Kind: domain.ConnectorRateLimited,
		Code: "RATE_LIMITED",
		Err:  cause,
	}
	if !errors.Is(classified, cause) {
		t.Fatal("connector error lost cause")
	}
}
