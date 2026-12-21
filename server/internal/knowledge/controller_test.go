package knowledge

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

type clientStub struct {
	searchRequest SearchRequest
	searchResult  SearchResult
	searchErr     error
	status        Status
	statusErr     error
	syncID        string
	syncCount     int
	syncErr       error
	retryRequest  RetryRequest
	retryCount    int
	retryErr      error
}

func (s *clientStub) Search(_ context.Context, request SearchRequest) (SearchResult, error) {
	s.searchRequest = request
	return s.searchResult, s.searchErr
}

func (s *clientStub) Status(context.Context) (Status, error) {
	return s.status, s.statusErr
}

func (s *clientStub) Sync(_ context.Context, connectorID string) (int, error) {
	s.syncID = connectorID
	return s.syncCount, s.syncErr
}

func (s *clientStub) Retry(_ context.Context, request RetryRequest) (int, error) {
	s.retryRequest = request
	return s.retryCount, s.retryErr
}

func bffKnowledgeHandler(client KnowledgeClient) http.Handler {
	logger := slog.New(slog.NewTextHandler(&strings.Builder{}, nil))
	router := httpapi.NewRouter(logger)
	NewController(client, logger).Register(router)
	return router.Handler()
}

func TestBFFSearchForcesDocumentsConnector(t *testing.T) {
	client := &clientStub{
		searchResult: SearchResult{
			Query:         "部署",
			RequestedMode: "hybrid",
			RetrievalMode: "text",
			Items:         []SearchItem{},
			Warnings:      []Warning{},
			LowConfidence: true,
		},
	}
	handler := bffKnowledgeHandler(client)
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/knowledge/search",
		strings.NewReader(`{"query":"部署","mode":"text","limit":8,"connectorId":"other"}`),
	)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if client.searchRequest.Query != "部署" ||
		client.searchRequest.Mode != "text" ||
		client.searchRequest.Limit != 8 ||
		client.searchRequest.ConnectorID != "documents" {
		t.Fatalf("search request = %#v", client.searchRequest)
	}
	var envelope struct {
		Data SearchResult `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if envelope.Data.Query != "部署" || !envelope.Data.LowConfidence {
		t.Fatalf("response = %#v", envelope.Data)
	}
}

func TestBFFMapsUnavailableToStable503(t *testing.T) {
	client := &clientStub{searchErr: ErrUnavailable}
	handler := bffKnowledgeHandler(client)
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/knowledge/search",
		strings.NewReader(`{"query":"部署"}`),
	)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	var envelope struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if envelope.Error.Code != "KNOWLEDGE_UNAVAILABLE" {
		t.Fatalf("code = %q", envelope.Error.Code)
	}
}

func TestBFFStatusSyncAndRetryUseDocumentsScope(t *testing.T) {
	client := &clientStub{
		status: Status{
			Service:    "ok",
			Connectors: []ConnectorSummary{},
		},
		syncCount:  1,
		retryCount: 2,
	}
	handler := bffKnowledgeHandler(client)

	statusResponse := httptest.NewRecorder()
	handler.ServeHTTP(
		statusResponse,
		httptest.NewRequest(http.MethodGet, "/api/v1/knowledge/status", nil),
	)
	if statusResponse.Code != http.StatusOK {
		t.Fatalf("status route = %d", statusResponse.Code)
	}

	syncResponse := httptest.NewRecorder()
	handler.ServeHTTP(
		syncResponse,
		httptest.NewRequest(http.MethodPost, "/api/v1/knowledge/sync", nil),
	)
	if syncResponse.Code != http.StatusAccepted || client.syncID != "documents" {
		t.Fatalf("sync = %d, id = %q", syncResponse.Code, client.syncID)
	}

	retryResponse := httptest.NewRecorder()
	handler.ServeHTTP(
		retryResponse,
		httptest.NewRequest(
			http.MethodPost,
			"/api/v1/knowledge/retry",
			strings.NewReader(`{"sourceId":"source-1","kind":"embed"}`),
		),
	)
	if retryResponse.Code != http.StatusAccepted ||
		client.retryRequest.ConnectorID != "documents" ||
		client.retryRequest.SourceID != "source-1" ||
		client.retryRequest.Kind != "embed" {
		t.Fatalf("retry = %d, request = %#v", retryResponse.Code, client.retryRequest)
	}
}

func TestBFFPreservesSafeRemoteValidationCode(t *testing.T) {
	client := &clientStub{
		searchErr: &RemoteError{
			Status:  http.StatusBadRequest,
			Code:    "INVALID_QUERY",
			Message: "bad input",
		},
	}
	handler := bffKnowledgeHandler(client)
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/knowledge/search",
		strings.NewReader(`{"query":""}`),
	)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", response.Code)
	}
	var envelope struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if envelope.Error.Code != "INVALID_QUERY" {
		t.Fatalf("code = %q", envelope.Error.Code)
	}
}

func TestBFFHandlesUnknownClientErrorsAs503(t *testing.T) {
	client := &clientStub{statusErr: errors.New("boom")}
	handler := bffKnowledgeHandler(client)
	response := httptest.NewRecorder()
	handler.ServeHTTP(
		response,
		httptest.NewRequest(http.MethodGet, "/api/v1/knowledge/status", nil),
	)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d", response.Code)
	}
}
