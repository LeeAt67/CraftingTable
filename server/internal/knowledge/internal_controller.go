package knowledge

import (
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strings"

	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

const internalTokenHeader = "X-CraftingTable-Internal-Token"

type InternalController struct {
	service *docs.Service
	token   string
	logger  *slog.Logger
}

func NewInternalController(
	repository docs.Repository,
	token string,
	logger *slog.Logger,
) *InternalController {
	return &InternalController{
		service: docs.NewService(repository),
		token:   strings.TrimSpace(token),
		logger:  logger,
	}
}

func (c *InternalController) Register(router *httpapi.Router) {
	router.Handle(
		"GET /internal/knowledge/manifest",
		c.authorize(c.manifest),
	)
	router.Handle(
		"GET /internal/knowledge/documents/{id}",
		c.authorize(c.document),
	)
}

func (c *InternalController) authorize(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if c.token != "" {
			provided := r.Header.Get(internalTokenHeader)
			expectedHash := sha256.Sum256([]byte(c.token))
			providedHash := sha256.Sum256([]byte(provided))
			if subtle.ConstantTimeCompare(expectedHash[:], providedHash[:]) != 1 {
				c.unauthorized(w, r)
				return
			}
		} else if !isLoopbackRequest(r) {
			c.unauthorized(w, r)
			return
		}
		next(w, r)
	}
}

func (c *InternalController) unauthorized(w http.ResponseWriter, r *http.Request) {
	httpapi.Fail(w, r, http.StatusUnauthorized, httpapi.ErrorBody{
		Code:      "INTERNAL_UNAUTHORIZED",
		Kind:      "authentication",
		Message:   "内部接口鉴权失败",
		Retryable: false,
	})
}

type manifestNode struct {
	ID        string  `json:"id"`
	ParentID  *string `json:"parentId"`
	Kind      string  `json:"kind"`
	Title     string  `json:"title"`
	UpdatedAt string  `json:"updatedAt"`
}

func (c *InternalController) manifest(w http.ResponseWriter, r *http.Request) {
	nodes, err := c.service.ListTree(r.Context())
	if err != nil {
		c.internalError(w, r, err)
		return
	}
	result := make([]manifestNode, 0, len(nodes))
	for _, node := range nodes {
		result = append(result, manifestNode{
			ID:        node.ID,
			ParentID:  node.ParentID,
			Kind:      string(node.Kind),
			Title:     node.Title,
			UpdatedAt: node.UpdatedAt,
		})
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"nodes": result})
}

func (c *InternalController) document(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	node, err := c.service.GetNode(r.Context(), id)
	if err != nil {
		if errors.Is(err, docs.ErrNodeNotFound) {
			httpapi.Fail(w, r, http.StatusNotFound, httpapi.ErrorBody{
				Code:      "NOT_FOUND",
				Kind:      "not_found",
				Message:   "文档不存在或已被删除",
				Retryable: false,
			})
			return
		}
		c.internalError(w, r, err)
		return
	}
	if node.Kind != docs.NodeKindDocument {
		httpapi.Fail(w, r, http.StatusNotFound, httpapi.ErrorBody{
			Code:      "NOT_FOUND",
			Kind:      "not_found",
			Message:   "文档不存在或已被删除",
			Retryable: false,
		})
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{
		"id":        node.ID,
		"title":     node.Title,
		"content":   node.Content,
		"updatedAt": node.UpdatedAt,
	})
}

func (c *InternalController) internalError(
	w http.ResponseWriter,
	r *http.Request,
	err error,
) {
	if c.logger != nil {
		c.logger.Error(
			"internal knowledge request failed",
			"request_id", httpapi.RequestID(r),
			"error", err,
		)
	}
	httpapi.Fail(w, r, http.StatusInternalServerError, httpapi.ErrorBody{
		Code:      "INTERNAL_ERROR",
		Kind:      "unknown",
		Message:   "读取文档失败",
		Retryable: true,
	})
}

func isLoopbackRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
