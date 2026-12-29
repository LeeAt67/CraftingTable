package rerank

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHTTPRerankSendsContractAndMapsScoresByIndex(t *testing.T) {
	var received struct {
		Model     string   `json:"model"`
		Query     string   `json:"query"`
		Documents []string `json:"documents"`
		TopN      int      `json:"top_n"`
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/rerank" {
			t.Fatalf("request = %s %s", r.Method, r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer rerank-secret" {
			t.Fatalf("authorization = %q", got)
		}
		if got := r.Header.Get("Content-Type"); got != "application/json" {
			t.Fatalf("content type = %q", got)
		}
		if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"results": [
				{"index": 1, "relevance_score": 0.91},
				{"index": 2, "relevance_score": 0.55},
				{"index": 0, "relevance_score": 0.12}
			]
		}`))
	}))
	defer server.Close()

	provider, err := NewHTTP(HTTPConfig{
		BaseURL: server.URL + "/v1/",
		APIKey:  "rerank-secret",
		Model:   "rerank-model",
		Client:  server.Client(),
	})
	if err != nil {
		t.Fatalf("NewHTTP: %v", err)
	}
	scores, err := provider.Rerank(
		context.Background(),
		"部署失败怎么排查",
		[]string{"候选一", "候选二", "候选三"},
	)
	if err != nil {
		t.Fatalf("Rerank: %v", err)
	}
	if received.Model != "rerank-model" ||
		received.Query != "部署失败怎么排查" ||
		received.TopN != 3 ||
		len(received.Documents) != 3 ||
		received.Documents[1] != "候选二" {
		t.Fatalf("request = %#v", received)
	}
	want := []float64{0.12, 0.91, 0.55}
	for index, score := range scores {
		if score != want[index] {
			t.Fatalf("scores = %#v, want %#v", scores, want)
		}
	}
}

func TestHTTPRerankRejectsInvalidResponses(t *testing.T) {
	responses := map[string]string{
		"invalid json":        `{"results":`,
		"wrong count":         `{"results":[{"index":0,"relevance_score":0.5}]}`,
		"duplicate index":     `{"results":[{"index":0,"relevance_score":0.5},{"index":0,"relevance_score":0.4}]}`,
		"out of range index":  `{"results":[{"index":0,"relevance_score":0.5},{"index":2,"relevance_score":0.4}]}`,
		"missing score field": `{"results":[{"index":0},{"index":1,"relevance_score":0.4}]}`,
	}
	for name, body := range responses {
		t.Run(name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write([]byte(body))
			}))
			defer server.Close()
			provider, err := NewHTTP(HTTPConfig{
				BaseURL: server.URL,
				Model:   "rerank-model",
				Client:  server.Client(),
			})
			if err != nil {
				t.Fatalf("NewHTTP: %v", err)
			}
			_, err = provider.Rerank(context.Background(), "query", []string{"a", "b"})
			if !errors.Is(err, ErrInvalidResponse) {
				t.Fatalf("error = %v, want ErrInvalidResponse", err)
			}
		})
	}
}

func TestHTTPRerankMapsUpstreamFailures(t *testing.T) {
	cases := []struct {
		status int
		want   error
	}{
		{http.StatusTooManyRequests, ErrRateLimited},
		{http.StatusServiceUnavailable, ErrUnavailable},
		{http.StatusBadRequest, ErrInvalidResponse},
	}
	for _, test := range cases {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(test.status)
		}))
		provider, err := NewHTTP(HTTPConfig{
			BaseURL: server.URL,
			Model:   "rerank-model",
			Client:  server.Client(),
		})
		if err != nil {
			server.Close()
			t.Fatalf("NewHTTP: %v", err)
		}
		_, err = provider.Rerank(context.Background(), "query", []string{"a", "b"})
		server.Close()
		if !errors.Is(err, test.want) {
			t.Fatalf("status %d error = %v, want %v", test.status, err, test.want)
		}
	}
}

func TestHTTPRerankPropagatesContextCancellation(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	defer server.Close()
	defer close(release)
	provider, err := NewHTTP(HTTPConfig{
		BaseURL: server.URL,
		Model:   "rerank-model",
		Client:  server.Client(),
	})
	if err != nil {
		t.Fatalf("NewHTTP: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	go func() {
		<-entered
		cancel()
	}()
	_, err = provider.Rerank(ctx, "query", []string{"a", "b"})
	if !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context cancellation", err)
	}
}

func TestNewHTTPRejectsUnsafeOrIncompleteConfiguration(t *testing.T) {
	cases := []HTTPConfig{
		{Model: "rerank-model"},
		{BaseURL: "https://rerank.example.com"},
		{BaseURL: "http://rerank.example.com", Model: "rerank-model"},
		{BaseURL: "https://user:pass@rerank.example.com", Model: "rerank-model"},
		{BaseURL: "ftp://rerank.example.com", Model: "rerank-model"},
	}
	for index, config := range cases {
		provider, err := NewHTTP(config)
		if err == nil || provider != nil {
			t.Fatalf("case %d accepted: provider=%#v err=%v", index, provider, err)
		}
		if strings.Contains(err.Error(), "pass") {
			t.Fatalf("case %d leaked credentials: %v", index, err)
		}
	}
	if _, err := NewHTTP(HTTPConfig{
		BaseURL: "http://127.0.0.1:8080",
		Model:   "rerank-model",
	}); err != nil {
		t.Fatalf("loopback HTTP rejected: %v", err)
	}
}
