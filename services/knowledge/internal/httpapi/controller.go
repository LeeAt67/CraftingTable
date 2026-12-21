package httpapi

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/leeat/craftingtable/services/knowledge/internal/app"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

const maxJSONBodyBytes = 1 << 20

type SearchService interface {
	Search(context.Context, domain.SearchRequest) (domain.SearchResult, error)
}

type ControlService interface {
	Status(context.Context) (domain.Status, error)
	Connectors(context.Context) ([]domain.ConnectorSummary, error)
	RequestSync(context.Context, string) (int, error)
	Retry(context.Context, domain.RetryRequest) (int, error)
	Rebuild(context.Context, domain.RebuildRequest) (int, error)
	ListSources(context.Context, int) (domain.SourceListResult, error)
}

type HealthChecker interface {
	Ping(context.Context) error
}

type ControllerConfig struct {
	Search  SearchService
	Control ControlService
	Health  HealthChecker
	Token   string
	Logger  *slog.Logger
}

type Controller struct {
	search  SearchService
	control ControlService
	health  HealthChecker
	token   string
	logger  *slog.Logger
}

func NewController(config ControllerConfig) *Controller {
	logger := config.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Controller{
		search:  config.Search,
		control: config.Control,
		health:  config.Health,
		token:   strings.TrimSpace(config.Token),
		logger:  logger,
	}
}

func (c *Controller) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /healthz", c.healthz)
	mux.HandleFunc("GET /v1/status", c.authorize(c.status))
	mux.HandleFunc("GET /v1/connectors", c.authorize(c.connectors))
	mux.HandleFunc("GET /v1/sources", c.authorize(c.sources))
	mux.HandleFunc("POST /v1/search", c.authorize(c.searchKnowledge))
	mux.HandleFunc("POST /v1/sync", c.authorize(c.sync))
	mux.HandleFunc("POST /v1/retry", c.authorize(c.retry))
	mux.HandleFunc("POST /v1/rebuild", c.authorize(c.rebuild))
}

func (c *Controller) authorize(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		header := strings.TrimSpace(r.Header.Get("Authorization"))
		scheme, provided, found := strings.Cut(header, " ")
		expectedHash := sha256.Sum256([]byte(c.token))
		providedHash := sha256.Sum256([]byte(strings.TrimSpace(provided)))
		if c.token == "" || !found || !strings.EqualFold(scheme, "Bearer") ||
			subtle.ConstantTimeCompare(expectedHash[:], providedHash[:]) != 1 {
			fail(w, http.StatusUnauthorized, errorBody{
				Code:      "UNAUTHORIZED",
				Kind:      "authentication",
				Message:   "知识服务鉴权失败",
				Retryable: false,
			})
			return
		}
		next(w, r)
	}
}

func (c *Controller) healthz(w http.ResponseWriter, r *http.Request) {
	if c.health == nil || c.health.Ping(r.Context()) != nil {
		fail(w, http.StatusServiceUnavailable, errorBody{
			Code:      "KNOWLEDGE_UNAVAILABLE",
			Kind:      "unavailable",
			Message:   "知识服务暂时不可用",
			Retryable: true,
		})
		return
	}
	ok(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (c *Controller) status(w http.ResponseWriter, r *http.Request) {
	status, err := c.control.Status(r.Context())
	if err != nil {
		c.unavailable(w, r, "load status", err)
		return
	}
	ok(w, http.StatusOK, status)
}

func (c *Controller) connectors(w http.ResponseWriter, r *http.Request) {
	connectors, err := c.control.Connectors(r.Context())
	if err != nil {
		c.unavailable(w, r, "list connectors", err)
		return
	}
	ok(w, http.StatusOK, map[string]any{"connectors": connectors})
}

func (c *Controller) sources(w http.ResponseWriter, r *http.Request) {
	limit := 0
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 50 {
			writeValidation(w, "INVALID_LIMIT", "来源数量超出范围")
			return
		}
		limit = parsed
	}
	result, err := c.control.ListSources(r.Context(), limit)
	if err != nil {
		c.controlError(w, r, err, "list sources")
		return
	}
	ok(w, http.StatusOK, result)
}

func (c *Controller) searchKnowledge(w http.ResponseWriter, r *http.Request) {
	var request domain.SearchRequest
	if err := decodeJSON(w, r, &request, false); err != nil {
		writeValidation(w, "INVALID_REQUEST", "搜索参数无效")
		return
	}
	result, err := c.search.Search(r.Context(), request)
	if err != nil {
		c.searchError(w, r, err)
		return
	}
	ok(w, http.StatusOK, result)
}

func (c *Controller) sync(w http.ResponseWriter, r *http.Request) {
	var request struct {
		ConnectorID string `json:"connectorId"`
	}
	if err := decodeJSON(w, r, &request, true); err != nil {
		writeValidation(w, "INVALID_REQUEST", "同步参数无效")
		return
	}
	count, err := c.control.RequestSync(r.Context(), strings.TrimSpace(request.ConnectorID))
	if err != nil {
		c.controlError(w, r, err, "request sync")
		return
	}
	ok(w, http.StatusAccepted, map[string]any{"accepted": count})
}

func (c *Controller) retry(w http.ResponseWriter, r *http.Request) {
	var request domain.RetryRequest
	if err := decodeJSON(w, r, &request, false); err != nil {
		writeValidation(w, "INVALID_REQUEST", "重试参数无效")
		return
	}
	count, err := c.control.Retry(r.Context(), request)
	if err != nil {
		c.controlError(w, r, err, "request retry")
		return
	}
	ok(w, http.StatusAccepted, map[string]any{"accepted": count})
}

func (c *Controller) rebuild(w http.ResponseWriter, r *http.Request) {
	var request domain.RebuildRequest
	if err := decodeJSON(w, r, &request, false); err != nil {
		writeValidation(w, "INVALID_REQUEST", "重建参数无效")
		return
	}
	count, err := c.control.Rebuild(r.Context(), request)
	if err != nil {
		c.controlError(w, r, err, "request rebuild")
		return
	}
	ok(w, http.StatusAccepted, map[string]any{"accepted": count})
}

func (c *Controller) searchError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, app.ErrInvalidQuery):
		writeValidation(w, "INVALID_QUERY", "查询不能为空且不能超过长度上限")
	case errors.Is(err, app.ErrInvalidRetrievalMode):
		writeValidation(w, "INVALID_RETRIEVAL_MODE", "不支持的检索模式")
	case errors.Is(err, app.ErrInvalidLimit):
		writeValidation(w, "INVALID_LIMIT", "检索数量超出范围")
	case errors.Is(err, domain.ErrConnectorNotFound):
		fail(w, http.StatusNotFound, errorBody{
			Code:      "CONNECTOR_NOT_FOUND",
			Kind:      "not_found",
			Message:   "来源连接器不存在",
			Retryable: false,
		})
	case errors.Is(err, domain.ErrConnectorSearchable):
		fail(w, http.StatusConflict, errorBody{
			Code:      "CONNECTOR_NOT_SEARCHABLE",
			Kind:      "conflict",
			Message:   "来源连接器当前不可检索",
			Retryable: false,
		})
	default:
		c.unavailable(w, r, "search knowledge", err)
	}
}

func (c *Controller) controlError(
	w http.ResponseWriter,
	r *http.Request,
	err error,
	operation string,
) {
	switch {
	case errors.Is(err, app.ErrInvalidRetryKind):
		writeValidation(w, "INVALID_RETRY_SELECTION", "重试类型无效")
	case errors.Is(err, app.ErrInvalidRebuildScope):
		writeValidation(w, "INVALID_REBUILD_SCOPE", "重建范围无效")
	case errors.Is(err, app.ErrSourceConnectorMismatch):
		writeValidation(w, "SOURCE_CONNECTOR_MISMATCH", "来源不属于指定连接器")
	case errors.Is(err, domain.ErrConnectorNotFound):
		fail(w, http.StatusNotFound, errorBody{
			Code:      "CONNECTOR_NOT_FOUND",
			Kind:      "not_found",
			Message:   "来源连接器不存在",
			Retryable: false,
		})
	case errors.Is(err, domain.ErrSourceNotFound):
		fail(w, http.StatusNotFound, errorBody{
			Code:      "SOURCE_NOT_FOUND",
			Kind:      "not_found",
			Message:   "来源文档不存在",
			Retryable: false,
		})
	default:
		c.unavailable(w, r, operation, err)
	}
}

func (c *Controller) unavailable(
	w http.ResponseWriter,
	r *http.Request,
	operation string,
	err error,
) {
	c.logger.Error(
		"knowledge request failed",
		"operation", operation,
		"error", err,
	)
	fail(w, http.StatusServiceUnavailable, errorBody{
		Code:      "KNOWLEDGE_UNAVAILABLE",
		Kind:      "unavailable",
		Message:   "知识服务暂时不可用",
		Retryable: true,
	})
}

type successEnvelope struct {
	Data any `json:"data"`
}

type errorEnvelope struct {
	Error errorBody `json:"error"`
}

type errorBody struct {
	Code      string `json:"code"`
	Kind      string `json:"kind"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

func ok(w http.ResponseWriter, status int, data any) {
	writeJSON(w, status, successEnvelope{Data: data})
}

func fail(w http.ResponseWriter, status int, body errorBody) {
	writeJSON(w, status, errorEnvelope{Error: body})
}

func writeValidation(w http.ResponseWriter, code string, message string) {
	fail(w, http.StatusBadRequest, errorBody{
		Code:      code,
		Kind:      "validation",
		Message:   message,
		Retryable: false,
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func decodeJSON(
	w http.ResponseWriter,
	r *http.Request,
	destination any,
	allowEmpty bool,
) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(destination); err != nil {
		if allowEmpty && errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("multiple JSON values")
	}
	return nil
}
