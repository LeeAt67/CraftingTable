package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/services/knowledge/internal/app"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

type searchServiceStub struct {
	result  domain.SearchResult
	err     error
	request domain.SearchRequest
}

func (s *searchServiceStub) Search(
	_ context.Context,
	request domain.SearchRequest,
) (domain.SearchResult, error) {
	s.request = request
	return s.result, s.err
}

type controlServiceStub struct {
	status         domain.Status
	statusErr      error
	connectors     []domain.ConnectorSummary
	connectorsErr  error
	syncCount      int
	syncErr        error
	syncID         string
	retryCount     int
	retryErr       error
	retryRequest   domain.RetryRequest
	rebuildCount   int
	rebuildErr     error
	rebuildRequest domain.RebuildRequest

	sources      domain.SourceListResult
	sourcesErr   error
	sourcesLimit int
}

func (s *controlServiceStub) Status(context.Context) (domain.Status, error) {
	return s.status, s.statusErr
}

func (s *controlServiceStub) Connectors(context.Context) ([]domain.ConnectorSummary, error) {
	return s.connectors, s.connectorsErr
}

func (s *controlServiceStub) RequestSync(
	_ context.Context,
	connectorID string,
) (int, error) {
	s.syncID = connectorID
	return s.syncCount, s.syncErr
}

func (s *controlServiceStub) Retry(
	_ context.Context,
	request domain.RetryRequest,
) (int, error) {
	s.retryRequest = request
	return s.retryCount, s.retryErr
}

func (s *controlServiceStub) Rebuild(
	_ context.Context,
	request domain.RebuildRequest,
) (int, error) {
	s.rebuildRequest = request
	return s.rebuildCount, s.rebuildErr
}

func (s *controlServiceStub) ListSources(
	_ context.Context,
	limit int,
) (domain.SourceListResult, error) {
	s.sourcesLimit = limit
	return s.sources, s.sourcesErr
}

func TestControllerListsSourcesAndValidatesLimit(t *testing.T) {
	control := &controlServiceStub{
		sources: domain.SourceListResult{
			Items: []domain.IndexedSource{
				{
					ConnectorID: "documents",
					SourceKind:  "document",
					ExternalID:  "doc-1",
					Title:       "部署记录",
					Path:        []domain.PathSegment{{ID: "folder-1", Title: "工作"}},
					MIMEType:    "text/markdown",
				},
			},
			Total: 3,
			Limit: 20,
		},
	}
	handler := newTestController(&searchServiceStub{}, control, healthStub{})

	response := requestWithToken(t, handler, http.MethodGet, "/v1/sources", "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if control.sourcesLimit != 0 {
		t.Fatalf("default parsed limit = %d", control.sourcesLimit)
	}
	var envelope struct {
		Data domain.SourceListResult `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode sources: %v", err)
	}
	if envelope.Data.Total != 3 || len(envelope.Data.Items) != 1 ||
		envelope.Data.Items[0].Title != "部署记录" ||
		len(envelope.Data.Items[0].Path) != 1 {
		t.Fatalf("sources = %#v", envelope.Data)
	}

	response = requestWithToken(t, handler, http.MethodGet, "/v1/sources?limit=7", "")
	if response.Code != http.StatusOK || control.sourcesLimit != 7 {
		t.Fatalf("explicit limit status = %d parsed = %d", response.Code, control.sourcesLimit)
	}
	for _, bad := range []string{"0", "-1", "51", "abc"} {
		response = requestWithToken(t, handler, http.MethodGet, "/v1/sources?limit="+bad, "")
		if response.Code != http.StatusBadRequest {
			t.Fatalf("limit %q status = %d", bad, response.Code)
		}
		assertErrorCode(t, response.Body.Bytes(), "INVALID_LIMIT")
	}
}

type healthStub struct {
	err error
}

func (h healthStub) Ping(context.Context) error {
	return h.err
}

func newTestController(
	search *searchServiceStub,
	control *controlServiceStub,
	health healthStub,
) http.Handler {
	controller := NewController(ControllerConfig{
		Search:  search,
		Control: control,
		Health:  health,
		Token:   "secret",
		Logger:  slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)),
	})
	mux := http.NewServeMux()
	controller.Register(mux)
	return mux
}

func TestControllerRejectsMissingOrWrongBearerToken(t *testing.T) {
	handler := newTestController(&searchServiceStub{}, &controlServiceStub{}, healthStub{})
	for _, token := range []string{"", "wrong"} {
		request := httptest.NewRequest(http.MethodGet, "/v1/status", nil)
		if token != "" {
			request.Header.Set("Authorization", "Bearer "+token)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("token %q status = %d", token, response.Code)
		}
		assertErrorCode(t, response.Body.Bytes(), "UNAUTHORIZED")
	}
}

func TestControllerHealthzReportsDatabaseFailureWithoutDetails(t *testing.T) {
	handler := newTestController(
		&searchServiceStub{},
		&controlServiceStub{},
		healthStub{err: errors.New("postgres password=secret unavailable")},
	)
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("health status = %d", response.Code)
	}
	if strings.Contains(response.Body.String(), "password") {
		t.Fatalf("health response leaked internals: %s", response.Body.String())
	}
	assertErrorCode(t, response.Body.Bytes(), "KNOWLEDGE_UNAVAILABLE")
}

func TestControllerSearchSuccessAndStableValidationErrors(t *testing.T) {
	search := &searchServiceStub{
		result: domain.SearchResult{
			Query:         "部署",
			RequestedMode: "hybrid",
			RetrievalMode: "text",
			Items:         []domain.SearchItem{},
			Warnings:      []domain.Warning{},
			LowConfidence: true,
		},
	}
	handler := newTestController(search, &controlServiceStub{}, healthStub{})
	response := requestWithToken(
		t,
		handler,
		http.MethodPost,
		"/v1/search",
		`{"query":"部署","mode":"text","connectorId":"documents","limit":5}`,
	)
	if response.Code != http.StatusOK {
		t.Fatalf("search status = %d, body = %s", response.Code, response.Body.String())
	}
	if search.request.Query != "部署" ||
		search.request.Mode != "text" ||
		search.request.ConnectorID != "documents" ||
		search.request.Limit != 5 {
		t.Fatalf("search request = %#v", search.request)
	}
	var envelope struct {
		Data domain.SearchResult `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if envelope.Data.RetrievalMode != "text" {
		t.Fatalf("search data = %#v", envelope.Data)
	}
	if !envelope.Data.LowConfidence {
		t.Fatalf("lowConfidence was not serialized: %#v", envelope.Data)
	}

	cases := []struct {
		err  error
		code string
		http int
	}{
		{app.ErrInvalidQuery, "INVALID_QUERY", http.StatusBadRequest},
		{app.ErrInvalidRetrievalMode, "INVALID_RETRIEVAL_MODE", http.StatusBadRequest},
		{app.ErrInvalidLimit, "INVALID_LIMIT", http.StatusBadRequest},
		{domain.ErrConnectorNotFound, "CONNECTOR_NOT_FOUND", http.StatusNotFound},
		{domain.ErrConnectorSearchable, "CONNECTOR_NOT_SEARCHABLE", http.StatusConflict},
	}
	for _, test := range cases {
		search.err = test.err
		response = requestWithToken(
			t,
			handler,
			http.MethodPost,
			"/v1/search",
			`{"query":"secret query text"}`,
		)
		if response.Code != test.http {
			t.Fatalf("%s status = %d, body = %s", test.code, response.Code, response.Body.String())
		}
		assertErrorCode(t, response.Body.Bytes(), test.code)
		if strings.Contains(response.Body.String(), "secret query text") {
			t.Fatalf("error leaked query: %s", response.Body.String())
		}
	}

	search.err = errors.New("database connection refused")
	response = requestWithToken(
		t,
		handler,
		http.MethodPost,
		"/v1/search",
		`{"query":"部署"}`,
	)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("unavailable status = %d", response.Code)
	}
	assertErrorCode(t, response.Body.Bytes(), "KNOWLEDGE_UNAVAILABLE")
	if strings.Contains(response.Body.String(), "database") {
		t.Fatalf("error leaked database detail: %s", response.Body.String())
	}
}

func TestControllerControlRoutesReturnAccepted(t *testing.T) {
	control := &controlServiceStub{
		syncCount:    1,
		retryCount:   2,
		rebuildCount: 3,
	}
	handler := newTestController(&searchServiceStub{}, control, healthStub{})

	response := requestWithToken(
		t,
		handler,
		http.MethodPost,
		"/v1/sync",
		`{"connectorId":"documents"}`,
	)
	if response.Code != http.StatusAccepted || control.syncID != "documents" {
		t.Fatalf("sync = %d, id = %q, body = %s", response.Code, control.syncID, response.Body.String())
	}
	assertAcceptedCount(t, response.Body.Bytes(), 1)

	response = requestWithToken(
		t,
		handler,
		http.MethodPost,
		"/v1/retry",
		`{"sourceId":"source-1","connectorId":"documents","kind":"embed"}`,
	)
	if response.Code != http.StatusAccepted ||
		control.retryRequest.SourceID != "source-1" ||
		control.retryRequest.Kind != "embed" {
		t.Fatalf("retry = %d, request = %#v", response.Code, control.retryRequest)
	}
	assertAcceptedCount(t, response.Body.Bytes(), 2)

	response = requestWithToken(
		t,
		handler,
		http.MethodPost,
		"/v1/rebuild",
		`{"scope":"embeddings","connectorId":"documents"}`,
	)
	if response.Code != http.StatusAccepted ||
		control.rebuildRequest.Scope != "embeddings" {
		t.Fatalf("rebuild = %d, request = %#v", response.Code, control.rebuildRequest)
	}
	assertAcceptedCount(t, response.Body.Bytes(), 3)
}

func TestControllerMapsControlValidationAndNotFoundErrors(t *testing.T) {
	control := &controlServiceStub{retryErr: app.ErrInvalidRetryKind}
	handler := newTestController(&searchServiceStub{}, control, healthStub{})

	response := requestWithToken(t, handler, http.MethodPost, "/v1/retry", `{"kind":"bad"}`)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("invalid retry status = %d", response.Code)
	}
	assertErrorCode(t, response.Body.Bytes(), "INVALID_RETRY_SELECTION")

	control.retryErr = app.ErrSourceConnectorMismatch
	response = requestWithToken(t, handler, http.MethodPost, "/v1/retry", `{}`)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("source mismatch status = %d", response.Code)
	}
	assertErrorCode(t, response.Body.Bytes(), "SOURCE_CONNECTOR_MISMATCH")

	control.retryErr = domain.ErrSourceNotFound
	response = requestWithToken(t, handler, http.MethodPost, "/v1/retry", `{}`)
	if response.Code != http.StatusNotFound {
		t.Fatalf("source not found status = %d", response.Code)
	}
	assertErrorCode(t, response.Body.Bytes(), "SOURCE_NOT_FOUND")

	control.rebuildErr = app.ErrInvalidRebuildScope
	response = requestWithToken(t, handler, http.MethodPost, "/v1/rebuild", `{"scope":"bad"}`)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("invalid rebuild status = %d", response.Code)
	}
	assertErrorCode(t, response.Body.Bytes(), "INVALID_REBUILD_SCOPE")
}

func requestWithToken(
	t *testing.T,
	handler http.Handler,
	method string,
	path string,
	body string,
) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer secret")
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func assertErrorCode(t *testing.T, body []byte, code string) {
	t.Helper()
	var envelope struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		t.Fatalf("decode error envelope: %v, body = %s", err, string(body))
	}
	if envelope.Error.Code != code {
		t.Fatalf("error code = %q, want %q, body = %s", envelope.Error.Code, code, string(body))
	}
}

func assertAcceptedCount(t *testing.T, body []byte, count int) {
	t.Helper()
	var envelope struct {
		Data struct {
			Accepted int `json:"accepted"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		t.Fatalf("decode accepted envelope: %v, body = %s", err, string(body))
	}
	if envelope.Data.Accepted != count {
		t.Fatalf("accepted = %d, want %d", envelope.Data.Accepted, count)
	}
}
