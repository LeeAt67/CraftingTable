package knowledge

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

type docsRepositoryStub struct {
	nodes []docs.NodeSummary
	byID  map[string]docs.Node
}

func (s *docsRepositoryStub) ListTree(context.Context) ([]docs.NodeSummary, error) {
	return s.nodes, nil
}

func (s *docsRepositoryStub) GetNode(_ context.Context, id string) (docs.Node, error) {
	node, exists := s.byID[id]
	if !exists {
		return docs.Node{}, docs.ErrNodeNotFound
	}
	return node, nil
}

func (s *docsRepositoryStub) CreateNode(context.Context, docs.CreateNodeInput) (docs.Node, error) {
	return docs.Node{}, nil
}

func (s *docsRepositoryStub) RenameNode(context.Context, docs.RenameNodeInput) (docs.NodeSummary, error) {
	return docs.NodeSummary{}, nil
}

func (s *docsRepositoryStub) MoveNode(context.Context, docs.MoveNodeInput) (docs.NodeSummary, error) {
	return docs.NodeSummary{}, nil
}

func (s *docsRepositoryStub) SaveContent(context.Context, docs.SaveContentInput) (string, error) {
	return "", nil
}

func (s *docsRepositoryStub) SoftDelete(context.Context, string, string) ([]string, error) {
	return nil, nil
}

func (s *docsRepositoryStub) AncestorIDs(context.Context, string) ([]string, error) {
	return nil, nil
}

func (s *docsRepositoryStub) Search(context.Context, docs.SearchInput) (docs.SearchPage, error) {
	return docs.SearchPage{}, nil
}

func internalKnowledgeHandler(repository docs.Repository) http.Handler {
	logger := slog.New(slog.NewTextHandler(&strings.Builder{}, nil))
	router := httpapi.NewRouter(logger)
	NewInternalController(repository, "internal-secret", logger).Register(router)
	return router.Handler()
}

func TestInternalKnowledgeControllerRequiresInternalToken(t *testing.T) {
	handler := internalKnowledgeHandler(&docsRepositoryStub{})
	request := httptest.NewRequest(http.MethodGet, "/internal/knowledge/manifest", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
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
	if envelope.Error.Code != "INTERNAL_UNAUTHORIZED" {
		t.Fatalf("code = %q", envelope.Error.Code)
	}
}

func TestInternalKnowledgeManifestOmitsDocumentContent(t *testing.T) {
	repository := &docsRepositoryStub{
		nodes: []docs.NodeSummary{
			{ID: "folder", Kind: docs.NodeKindFolder, Title: "工作", UpdatedAt: "2026-12-18T00:00:00Z"},
			{ID: "doc", ParentID: stringValue("folder"), Kind: docs.NodeKindDocument, Title: "部署记录", UpdatedAt: "2026-12-18T01:00:00Z"},
		},
	}
	handler := internalKnowledgeHandler(repository)
	request := httptest.NewRequest(http.MethodGet, "/internal/knowledge/manifest", nil)
	request.Header.Set("X-CraftingTable-Internal-Token", "internal-secret")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "content") {
		t.Fatalf("manifest leaked content field: %s", response.Body.String())
	}
	var envelope struct {
		Data struct {
			Nodes []struct {
				ID        string  `json:"id"`
				ParentID  *string `json:"parentId"`
				Kind      string  `json:"kind"`
				Title     string  `json:"title"`
				UpdatedAt string  `json:"updatedAt"`
			} `json:"nodes"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(envelope.Data.Nodes) != 2 ||
		envelope.Data.Nodes[1].ParentID == nil ||
		*envelope.Data.Nodes[1].ParentID != "folder" ||
		envelope.Data.Nodes[1].UpdatedAt != "2026-12-18T01:00:00Z" {
		t.Fatalf("nodes = %#v", envelope.Data.Nodes)
	}
}

func TestInternalKnowledgeDocumentReturnsBodyAndRejectsFolders(t *testing.T) {
	repository := &docsRepositoryStub{
		byID: map[string]docs.Node{
			"doc": {
				NodeSummary: docs.NodeSummary{
					ID:        "doc",
					Kind:      docs.NodeKindDocument,
					Title:     "部署记录",
					UpdatedAt: "2026-12-18T01:00:00Z",
				},
				Content: "# 部署\n正文",
			},
			"folder": {
				NodeSummary: docs.NodeSummary{
					ID:    "folder",
					Kind:  docs.NodeKindFolder,
					Title: "目录",
				},
			},
		},
	}
	handler := internalKnowledgeHandler(repository)
	request := httptest.NewRequest(http.MethodGet, "/internal/knowledge/documents/doc", nil)
	request.Header.Set("X-CraftingTable-Internal-Token", "internal-secret")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	var envelope struct {
		Data struct {
			ID        string `json:"id"`
			Title     string `json:"title"`
			Content   string `json:"content"`
			UpdatedAt string `json:"updatedAt"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if envelope.Data.ID != "doc" ||
		envelope.Data.Title != "部署记录" ||
		envelope.Data.Content != "# 部署\n正文" ||
		envelope.Data.UpdatedAt != "2026-12-18T01:00:00Z" {
		t.Fatalf("data = %#v", envelope.Data)
	}

	request = httptest.NewRequest(http.MethodGet, "/internal/knowledge/documents/folder", nil)
	request.Header.Set("X-CraftingTable-Internal-Token", "internal-secret")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNotFound {
		t.Fatalf("folder status = %d", response.Code)
	}
}

func stringValue(value string) *string { return &value }
