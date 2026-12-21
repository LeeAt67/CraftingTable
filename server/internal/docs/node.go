package docs

import (
	"context"
	"errors"
	"strings"
)

type NodeKind string

const (
	NodeKindFolder   NodeKind = "folder"
	NodeKindDocument NodeKind = "document"
)

var (
	ErrNodeNotFound     = errors.New("doc node not found")
	ErrInvalidInput     = errors.New("invalid doc node input")
	ErrContentTooLong   = errors.New("doc content too long")
	ErrInvalidCursor    = errors.New("invalid search cursor")
	ErrParentNotFolder  = errors.New("parent is not a folder")
	ErrInvalidMove      = errors.New("invalid node move")
	ErrFolderHasContent = errors.New("folder cannot store content")
)

const (
	MaxTitleRunes        = 200
	MaxContentRunes      = 200000
	DefaultDocumentTitle = "无标题文档"
	DefaultFolderTitle   = "未命名文件夹"
)

type NodeSummary struct {
	ID        string   `json:"id"`
	ParentID  *string  `json:"parentId"`
	Kind      NodeKind `json:"kind"`
	Title     string   `json:"title"`
	SortOrder int      `json:"sortOrder"`
	CreatedAt string   `json:"createdAt"`
	UpdatedAt string   `json:"updatedAt"`
}

type Node struct {
	NodeSummary
	Content string `json:"content"`
}

type CreateNodeInput struct {
	Kind            NodeKind
	ParentID        *string
	Title           string
	ClientRequestID *string
}

type RenameNodeInput struct {
	ID    string
	Title string
}

type MoveNodeInput struct {
	ID       string
	ParentID *string
}

type SaveContentInput struct {
	ID      string
	Content string
}

func NormalizeTitle(kind NodeKind, value string) string {
	title := strings.TrimSpace(value)
	if title != "" {
		return title
	}
	if kind == NodeKindFolder {
		return DefaultFolderTitle
	}
	return DefaultDocumentTitle
}

func IsValidKind(kind NodeKind) bool {
	return kind == NodeKindFolder || kind == NodeKindDocument
}

type Repository interface {
	ListTree(ctx context.Context) ([]NodeSummary, error)
	GetNode(ctx context.Context, id string) (Node, error)
	CreateNode(ctx context.Context, input CreateNodeInput) (Node, error)
	RenameNode(ctx context.Context, input RenameNodeInput) (NodeSummary, error)
	MoveNode(ctx context.Context, input MoveNodeInput) (NodeSummary, error)
	SaveContent(ctx context.Context, input SaveContentInput) (string, error)
	SoftDelete(ctx context.Context, id, deletedAt string) ([]string, error)
	AncestorIDs(ctx context.Context, id string) ([]string, error)
	Search(ctx context.Context, input SearchInput) (SearchPage, error)
}
