package embedding

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBuildProfileIsStableAndChangesWithVectorSpace(t *testing.T) {
	first, err := BuildProfile("openai_compatible", "https://api.example.com/v1", "embed-model", 8)
	if err != nil {
		t.Fatalf("first profile: %v", err)
	}
	second, err := BuildProfile("openai_compatible", "HTTPS://API.EXAMPLE.COM/v1/", "embed-model", 8)
	if err != nil {
		t.Fatalf("second profile: %v", err)
	}
	if first.ID == "" || first.ID != second.ID {
		t.Fatalf("profile IDs = %q, %q", first.ID, second.ID)
	}

	variants := []struct {
		name       string
		baseURL    string
		model      string
		dimensions int
	}{
		{name: "endpoint", baseURL: "https://other.example.com/v1", model: "embed-model", dimensions: 8},
		{name: "model", baseURL: "https://api.example.com/v1", model: "other-model", dimensions: 8},
		{name: "dimensions", baseURL: "https://api.example.com/v1", model: "embed-model", dimensions: 16},
	}
	for _, variant := range variants {
		t.Run(variant.name, func(t *testing.T) {
			changed, err := BuildProfile(
				"openai_compatible",
				variant.baseURL,
				variant.model,
				variant.dimensions,
			)
			if err != nil {
				t.Fatalf("build profile: %v", err)
			}
			if changed.ID == first.ID {
				t.Fatalf("profile ID did not change for %s", variant.name)
			}
		})
	}
}

func TestEmbeddingInputAndHashAreDeterministic(t *testing.T) {
	input := Input("部署记录", []string{"故障排查", "数据库"}, "正文")
	if input != "部署记录\n\n故障排查 / 数据库\n\n正文" {
		t.Fatalf("Input() = %q", input)
	}
	if HashInput(input) != HashInput(input) {
		t.Fatal("hash is not deterministic")
	}
	if HashInput(input) == HashInput(Input("改名", []string{"故障排查", "数据库"}, "正文")) {
		t.Fatal("title did not change input hash")
	}
	if HashInput(input) == HashInput(Input("部署记录", []string{"故障排查"}, "正文")) {
		t.Fatal("heading path did not change input hash")
	}
}

func TestOpenAICompatibleTransportPolicy(t *testing.T) {
	if _, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    "http://api.example.com/v1",
		Model:      "embed-model",
		Dimensions: 8,
	}); !errors.Is(err, ErrInvalidConfig) {
		t.Fatalf("remote http error = %v", err)
	}
	if _, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    "http://127.0.0.1:11434/v1",
		Model:      "embed-model",
		Dimensions: 8,
	}); err != nil {
		t.Fatalf("loopback http rejected: %v", err)
	}
	if _, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    "ftp://127.0.0.1/v1",
		Model:      "embed-model",
		Dimensions: 8,
	}); !errors.Is(err, ErrInvalidConfig) {
		t.Fatalf("ftp error = %v", err)
	}
}

func TestOpenAICompatibleEmbedValidatesRequestAndDimensions(t *testing.T) {
	var received map[string]any
	var authorization string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embeddings" {
			t.Fatalf("path = %q", r.URL.Path)
		}
		authorization = r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": []map[string]any{
				{"index": 0, "embedding": []float64{0.1, 0.2, 0.3}},
				{"index": 1, "embedding": []float64{0.4, 0.5, 0.6}},
			},
		})
	}))
	defer server.Close()

	provider, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    server.URL + "/v1",
		APIKey:     "provider-secret",
		Model:      "embed-model",
		Dimensions: 3,
		Client:     server.Client(),
	})
	if err != nil {
		t.Fatalf("provider: %v", err)
	}
	vectors, err := provider.Embed(context.Background(), []string{"第一段", "第二段"})
	if err != nil {
		t.Fatalf("Embed: %v", err)
	}
	if len(vectors) != 2 || len(vectors[0]) != 3 || vectors[1][2] != float32(0.6) {
		t.Fatalf("vectors = %#v", vectors)
	}
	if authorization != "Bearer provider-secret" {
		t.Fatalf("authorization = %q", authorization)
	}
	if received["model"] != "embed-model" {
		t.Fatalf("request model = %#v", received["model"])
	}
	inputs, ok := received["input"].([]any)
	if !ok || len(inputs) != 2 || inputs[0] != "第一段" {
		t.Fatalf("request input = %#v", received["input"])
	}

	badDimensionServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": []map[string]any{{"index": 0, "embedding": []float64{0.1, 0.2}}},
		})
	}))
	defer badDimensionServer.Close()
	bad, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    badDimensionServer.URL,
		Model:      "embed-model",
		Dimensions: 3,
		Client:     badDimensionServer.Client(),
	})
	if err != nil {
		t.Fatalf("bad provider: %v", err)
	}
	if _, err := bad.Embed(context.Background(), []string{"一"}); !errors.Is(err, ErrDimensionMismatch) {
		t.Fatalf("dimension error = %v", err)
	}
}

func TestOpenAICompatibleEmbedClassifiesRateLimitAndCancellation(t *testing.T) {
	rateLimited := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer rateLimited.Close()
	provider, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    rateLimited.URL,
		Model:      "embed-model",
		Dimensions: 3,
		Client:     rateLimited.Client(),
	})
	if err != nil {
		t.Fatalf("provider: %v", err)
	}
	if _, err := provider.Embed(context.Background(), []string{"一"}); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("rate limit error = %v", err)
	}

	blocked := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-blocked
	}))
	defer func() {
		close(blocked)
		slow.Close()
	}()
	provider, err = NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    slow.URL,
		Model:      "embed-model",
		Dimensions: 3,
		Client:     slow.Client(),
	})
	if err != nil {
		t.Fatalf("slow provider: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = provider.Embed(ctx, []string{"一"})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("cancel error = %v", err)
	}
}

func TestOpenAICompatibleRejectsTrailingResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("x", MaxEmbeddingResponseBytes+1)))
	}))
	defer server.Close()
	provider, err := NewOpenAICompatible(OpenAICompatibleConfig{
		BaseURL:    server.URL,
		Model:      "embed-model",
		Dimensions: 3,
		Client:     server.Client(),
	})
	if err != nil {
		t.Fatalf("provider: %v", err)
	}
	if _, err := provider.Embed(context.Background(), []string{"一"}); err == nil {
		t.Fatal("oversized response accepted")
	}
}
