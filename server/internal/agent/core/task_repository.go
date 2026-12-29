package core

import (
	"context"
	"errors"

	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

var (
	ErrTaskNotFound = errors.New("agent task not found")
	ErrTaskInvalid  = errors.New("agent task invalid")
)

type CreateTaskRecord struct {
	Title  string
	Goal   string
	Source domain.TaskSource
}

type UpdateTaskRecord struct {
	TaskID          string
	Title           *string
	ProgressSummary *string
	Status          *domain.TaskStatus
}

type TaskListFilter struct {
	Status domain.TaskStatus
	Limit  int
}

type CreateTaskSessionRecord struct {
	TaskID          string
	ClientRequestID string
	RequestHash     string
}

type TaskRepository interface {
	CreateAgentTask(context.Context, CreateTaskRecord) (domain.Task, error)
	ListAgentTasks(context.Context, TaskListFilter) ([]domain.Task, error)
	GetAgentTask(context.Context, string) (domain.TaskDetail, error)
	UpdateAgentTask(context.Context, UpdateTaskRecord) (domain.Task, error)
	CreateAgentTaskSession(
		context.Context,
		CreateTaskSessionRecord,
	) (domain.Task, domain.Session, error)
}
