package knowledge

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

const documentsConnectorID = "documents"

type KnowledgeClient interface {
	Search(context.Context, SearchRequest) (SearchResult, error)
	Status(context.Context) (Status, error)
	Sync(context.Context, string) (int, error)
	Retry(context.Context, RetryRequest) (int, error)
}

type Controller struct {
	client KnowledgeClient
	logger *slog.Logger
}

func NewController(client KnowledgeClient, logger *slog.Logger) *Controller {
	return &Controller{client: client, logger: logger}
}

func (c *Controller) Register(router *httpapi.Router) {
	router.Handle("POST /api/v1/knowledge/search", c.search)
	router.Handle("GET /api/v1/knowledge/status", c.status)
	router.Handle("POST /api/v1/knowledge/sync", c.sync)
	router.Handle("POST /api/v1/knowledge/retry", c.retry)
}

type bffSearchRequest struct {
	Query string `json:"query"`
	Mode  string `json:"mode"`
	Limit int    `json:"limit"`
}

func (c *Controller) search(w http.ResponseWriter, r *http.Request) {
	var request bffSearchRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil {
		c.validation(w, r, "INVALID_REQUEST", "搜索参数无效")
		return
	}
	result, err := c.client.Search(r.Context(), SearchRequest{
		Query:       strings.TrimSpace(request.Query),
		Mode:        strings.TrimSpace(request.Mode),
		ConnectorID: documentsConnectorID,
		Limit:       request.Limit,
	})
	if err != nil {
		c.writeError(w, r, err, "知识检索失败")
		return
	}
	httpapi.OK(w, http.StatusOK, result)
}

func (c *Controller) status(w http.ResponseWriter, r *http.Request) {
	status, err := c.client.Status(r.Context())
	if err != nil {
		c.writeError(w, r, err, "加载知识库状态失败")
		return
	}
	httpapi.OK(w, http.StatusOK, status)
}

func (c *Controller) sync(w http.ResponseWriter, r *http.Request) {
	count, err := c.client.Sync(r.Context(), documentsConnectorID)
	if err != nil {
		c.writeError(w, r, err, "触发知识同步失败")
		return
	}
	httpapi.OK(w, http.StatusAccepted, map[string]any{"accepted": count})
}

type bffRetryRequest struct {
	SourceID string `json:"sourceId"`
	Kind     string `json:"kind"`
}

func (c *Controller) retry(w http.ResponseWriter, r *http.Request) {
	var request bffRetryRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil {
		c.validation(w, r, "INVALID_REQUEST", "重试参数无效")
		return
	}
	count, err := c.client.Retry(r.Context(), RetryRequest{
		SourceID:    strings.TrimSpace(request.SourceID),
		ConnectorID: documentsConnectorID,
		Kind:        strings.TrimSpace(request.Kind),
	})
	if err != nil {
		c.writeError(w, r, err, "重试知识任务失败")
		return
	}
	httpapi.OK(w, http.StatusAccepted, map[string]any{"accepted": count})
}

func (c *Controller) validation(
	w http.ResponseWriter,
	r *http.Request,
	code string,
	message string,
) {
	httpapi.Fail(w, r, http.StatusBadRequest, httpapi.ErrorBody{
		Code:      code,
		Kind:      "validation",
		Message:   message,
		Retryable: false,
	})
}

func (c *Controller) writeError(
	w http.ResponseWriter,
	r *http.Request,
	err error,
	fallback string,
) {
	var remote *RemoteError
	if errors.As(err, &remote) {
		switch remote.Code {
		case "INVALID_QUERY", "INVALID_RETRIEVAL_MODE", "INVALID_LIMIT",
			"INVALID_RETRY_SELECTION", "SOURCE_CONNECTOR_MISMATCH":
			c.validation(w, r, remote.Code, "知识检索参数无效")
			return
		case "SOURCE_NOT_FOUND", "CONNECTOR_NOT_FOUND":
			httpapi.Fail(w, r, http.StatusNotFound, httpapi.ErrorBody{
				Code:      remote.Code,
				Kind:      "not_found",
				Message:   "知识资源不存在",
				Retryable: false,
			})
			return
		case "CONNECTOR_NOT_SEARCHABLE":
			httpapi.Fail(w, r, http.StatusConflict, httpapi.ErrorBody{
				Code:      remote.Code,
				Kind:      "conflict",
				Message:   "文档来源当前不可检索",
				Retryable: false,
			})
			return
		}
	}
	if c.logger != nil {
		c.logger.Warn(
			"knowledge service request unavailable",
			"request_id", httpapi.RequestID(r),
			"operation", fallback,
		)
	}
	httpapi.Fail(w, r, http.StatusServiceUnavailable, httpapi.ErrorBody{
		Code:      "KNOWLEDGE_UNAVAILABLE",
		Kind:      "unavailable",
		Message:   fallback,
		Retryable: true,
	})
}
