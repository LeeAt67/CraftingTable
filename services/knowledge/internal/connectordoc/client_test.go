package connectordoc

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

type testManifestResponse struct {
	Data struct {
		Nodes []testManifestNode `json:"nodes"`
	} `json:"data"`
}

type testManifestNode struct {
	ID        string  `json:"id"`
	ParentID  *string `json:"parentId"`
	Kind      string  `json:"kind"`
	Title     string  `json:"title"`
	UpdatedAt string  `json:"updatedAt"`
}

func TestScanBuildsDocumentPathsAndOnlyEmitsChanges(t *testing.T) {
	nodes := []testManifestNode{
		{ID: "folder", Kind: "folder", Title: "工作", UpdatedAt: "2026-12-18T00:00:00Z"},
		{ID: "doc", ParentID: stringPointer("folder"), Kind: "document", Title: "部署记录", UpdatedAt: "2026-12-18T01:00:00Z"},
		{ID: "root-doc", Kind: "document", Title: "首页", UpdatedAt: "2026-12-18T02:00:00Z"},
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/knowledge/manifest" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if got := r.Header.Get("X-CraftingTable-Internal-Token"); got != "secret" {
			t.Fatalf("token header = %q", got)
		}
		writeJSON(w, testManifestResponse{Data: struct {
			Nodes []testManifestNode `json:"nodes"`
		}{Nodes: nodes}})
	}))
	defer server.Close()

	connector := New(server.URL, "secret", server.Client())
	first, err := connector.Scan(context.Background(), "")
	if err != nil {
		t.Fatalf("first scan: %v", err)
	}
	if !first.Complete || first.NextCursor == "" || len(first.Changes) != 2 {
		t.Fatalf("first scan = %#v", first)
	}
	if first.Changes[0].Ref.ExternalID != "doc" || first.Changes[0].Ref.Path[0].Title != "工作" {
		t.Fatalf("document change = %#v", first.Changes[0])
	}
	if first.Changes[0].Ref.SourceKind != "document" || first.Changes[0].Ref.MIMEType != "text/markdown" {
		t.Fatalf("document metadata = %#v", first.Changes[0].Ref)
	}
	if first.Changes[0].Ref.Revision != "2026-12-18T01:00:00Z" {
		t.Fatalf("revision = %q", first.Changes[0].Ref.Revision)
	}
	if len(first.Changes[1].Ref.Path) != 0 {
		t.Fatalf("root path = %#v", first.Changes[1].Ref.Path)
	}

	unchanged, err := connector.Scan(context.Background(), first.NextCursor)
	if err != nil {
		t.Fatalf("unchanged scan: %v", err)
	}
	if len(unchanged.Changes) != 0 {
		t.Fatalf("unchanged scan produced changes: %#v", unchanged.Changes)
	}

	nodes = []testManifestNode{
		{ID: "folder", Kind: "folder", Title: "工作", UpdatedAt: "2026-12-18T00:00:00Z"},
		{ID: "doc", ParentID: stringPointer("folder"), Kind: "document", Title: "部署记录（新）", UpdatedAt: "2026-12-18T01:00:00Z"},
	}
	changed, err := connector.Scan(context.Background(), unchanged.NextCursor)
	if err != nil {
		t.Fatalf("changed scan: %v", err)
	}
	if len(changed.Changes) != 2 {
		t.Fatalf("changed scan = %#v", changed.Changes)
	}
	kinds := map[string]domain.ChangeKind{}
	for _, change := range changed.Changes {
		kinds[change.Ref.ExternalID] = change.Kind
	}
	if kinds["doc"] != domain.ChangeUpsert || kinds["root-doc"] != domain.ChangeDelete {
		t.Fatalf("change kinds = %#v", kinds)
	}
}

func TestScanResetsOnExpiredCursorAndClassifiesFailures(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("mode") {
		case "auth":
			w.WriteHeader(http.StatusUnauthorized)
		default:
			writeJSON(w, map[string]any{"data": map[string]any{"nodes": []any{}}})
		}
	}))
	defer server.Close()

	connector := New(server.URL, "secret", server.Client())
	page, err := connector.Scan(context.Background(), "not-json")
	if err != nil {
		t.Fatalf("scan invalid cursor: %v", err)
	}
	if !page.Reset {
		t.Fatalf("invalid cursor did not reset: %#v", page)
	}

	base := server.URL
	failing := New(base, "secret", &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		response := httptest.NewRecorder()
		response.WriteHeader(http.StatusUnauthorized)
		return response.Result(), nil
	})})
	_, err = failing.Scan(context.Background(), "")
	var classified *domain.ConnectorError
	if !errors.As(err, &classified) || classified.Kind != domain.ConnectorAuthRevoked {
		t.Fatalf("auth error = %#v", err)
	}
}

func TestOpenRejectsRevisionMismatchAndMissingDocument(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/internal/knowledge/documents/doc":
			writeJSON(w, map[string]any{
				"data": map[string]any{
					"id":        "doc",
					"title":     "部署记录",
					"content":   "# 部署\n正文",
					"updatedAt": "new-revision",
				},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	connector := New(server.URL, "secret", server.Client())
	ref := domain.SourceRef{
		ConnectorID: "documents",
		ExternalID:  "doc",
		Revision:    "old-revision",
	}
	_, err := connector.Open(context.Background(), ref, "old-revision")
	if !errors.Is(err, domain.ErrRevisionChanged) {
		t.Fatalf("revision mismatch error = %v", err)
	}
	ref.ExternalID = "missing"
	_, err = connector.Open(context.Background(), ref, "old-revision")
	if !errors.Is(err, domain.ErrSourceNotFound) {
		t.Fatalf("missing document error = %v", err)
	}
}

func TestOpenReadsMarkdownAndEnforcesBodyLimit(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload := map[string]any{
			"data": map[string]any{
				"id":        "doc",
				"title":     "部署记录",
				"content":   strings.Repeat("字", MaxDocumentBytes/3+1024),
				"updatedAt": "rev-1",
			},
		}
		_ = json.NewEncoder(w).Encode(payload)
	}))
	defer server.Close()

	connector := New(server.URL, "secret", server.Client())
	_, err := connector.Open(context.Background(), domain.SourceRef{ExternalID: "doc"}, "rev-1")
	if err == nil {
		t.Fatal("oversized response accepted")
	}
	var classified *domain.ConnectorError
	if !errors.As(err, &classified) || classified.Kind != domain.ConnectorUnsupportedSource {
		t.Fatalf("oversize error = %#v", err)
	}
}

func stringPointer(value string) *string { return &value }

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}
