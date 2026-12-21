package knowledge

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestClientSearchSendsBearerAndDecodesEnvelope(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/search" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
		}
		var request SearchRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if request.Query != "部署" || request.ConnectorID != "documents" || request.Limit != 5 {
			t.Fatalf("request = %#v", request)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": SearchResult{
				Query:         "部署",
				RequestedMode: "hybrid",
				RetrievalMode: "text",
				Items: []SearchItem{{
					ChunkID:     "chunk-1",
					ConnectorID: "documents",
					ExternalID:  "doc-1",
					Title:       "部署记录",
					Snippet:     "部署步骤",
				}},
				Warnings: []Warning{{Code: "SEMANTIC_NOT_CONFIGURED"}},
				LowConfidence: true,
			},
		})
	}))
	defer server.Close()

	client := NewClient(server.URL, "secret", server.Client())
	result, err := client.Search(context.Background(), SearchRequest{
		Query:       "部署",
		Mode:        "hybrid",
		ConnectorID: "documents",
		Limit:       5,
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if result.RetrievalMode != "text" ||
		len(result.Items) != 1 ||
		result.Items[0].ExternalID != "doc-1" ||
		!result.LowConfidence {
		t.Fatalf("result = %#v", result)
	}
}

func TestClientMapsUnavailableAndRemoteValidationErrors(t *testing.T) {
	client := NewClient("http://127.0.0.1:1", "secret", &http.Client{Timeout: 50 * time.Millisecond})
	if _, err := client.Status(context.Background()); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("connection error = %v", err)
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/status" {
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": map[string]any{
					"code":      "KNOWLEDGE_UNAVAILABLE",
					"message":   "temporarily unavailable",
					"retryable": true,
				},
			})
			return
		}
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": map[string]any{
				"code":      "INVALID_QUERY",
				"message":   "bad query",
				"retryable": false,
			},
		})
	}))
	defer server.Close()
	client = NewClient(server.URL, "secret", server.Client())
	if _, err := client.Status(context.Background()); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("503 error = %v", err)
	}
	_, err := client.Search(context.Background(), SearchRequest{Query: ""})
	var remote *RemoteError
	if !errors.As(err, &remote) || remote.Status != http.StatusBadRequest || remote.Code != "INVALID_QUERY" {
		t.Fatalf("remote error = %#v", err)
	}
}

func TestClientCallsStatusSyncAndRetry(t *testing.T) {
	var paths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/status":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": Status{Service: "ok", Connectors: []ConnectorSummary{}},
			})
		case "/v1/sync", "/v1/retry":
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": map[string]any{"accepted": 1},
			})
		}
	}))
	defer server.Close()
	client := NewClient(server.URL, "secret", server.Client())
	status, err := client.Status(context.Background())
	if err != nil || status.Service != "ok" {
		t.Fatalf("Status = %#v, %v", status, err)
	}
	if count, err := client.Sync(context.Background(), "documents"); err != nil || count != 1 {
		t.Fatalf("Sync = %d, %v", count, err)
	}
	if count, err := client.Retry(context.Background(), RetryRequest{
		ConnectorID: "documents",
		Kind:        "embed",
	}); err != nil || count != 1 {
		t.Fatalf("Retry = %d, %v", count, err)
	}
	if len(paths) != 3 {
		t.Fatalf("paths = %#v", paths)
	}
}
