package today

import (
	"context"
	"errors"
	"strings"
)

type ItemKind string

const (
	ItemKindTask  ItemKind = "task"
	ItemKindEvent ItemKind = "event"
)

type ItemStatus string

const (
	ItemStatusUnplanned ItemStatus = "unplanned"
	ItemStatusPlanned   ItemStatus = "planned"
	ItemStatusDone      ItemStatus = "done"
)

var (
	ErrItemNotFound     = errors.New("item not found")
	ErrInvalidItemInput = errors.New("invalid item input")
)

type ValidationError struct {
	Message string
}

func (e ValidationError) Error() string {
	return e.Message
}

type Item struct {
	ID          string     `json:"id"`
	Kind        ItemKind   `json:"kind"`
	Title       string     `json:"title"`
	Description *string    `json:"description,omitempty"`
	Status      ItemStatus `json:"status"`
	CategoryID  *string    `json:"categoryId,omitempty"`
	StartAt     *string    `json:"startAt,omitempty"`
	EndAt       *string    `json:"endAt,omitempty"`
	CompletedAt *string    `json:"completedAt,omitempty"`
	CreatedAt   string     `json:"createdAt"`
	UpdatedAt   string     `json:"updatedAt"`
}

type DeletedItem struct {
	ID        string `json:"id"`
	DeletedAt string `json:"deletedAt"`
}

type Category struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

type CreateItemInput struct {
	Title      string
	CategoryID *string
	StartAt    *string
	EndAt      *string
}

type UpdateItemInput struct {
	ID          string
	Title       *string
	Description *string
	CategoryID  *string
	StartAt     *string
	EndAt       *string
}

type Repository interface {
	ListToday(ctx context.Context, startAt, endAt string) ([]Item, error)
	GetItem(ctx context.Context, id string) (Item, error)
	ListCategories(ctx context.Context) ([]Category, error)
	CreateItem(ctx context.Context, input CreateItemInput) (Item, error)
	UpdateItem(ctx context.Context, input UpdateItemInput) (Item, error)
	CompleteItem(ctx context.Context, id string) (Item, error)
	UncompleteItem(ctx context.Context, id string) (Item, error)
	DeleteItem(ctx context.Context, id string) (DeletedItem, error)
	RestoreItem(ctx context.Context, id string) (Item, error)
}

func StatusForStart(startAt *string) ItemStatus {
	if startAt != nil && strings.TrimSpace(*startAt) != "" {
		return ItemStatusPlanned
	}
	return ItemStatusUnplanned
}

func RestoredStatus(startAt *string) ItemStatus {
	return StatusForStart(startAt)
}
