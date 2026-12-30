package core

import (
	"context"
	"errors"

	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

var (
	ErrActionNotFound         = errors.New("agent action not found")
	ErrActionInvalid          = errors.New("agent action invalid")
	ErrActionOwnershipInvalid = errors.New("agent action ownership invalid")
	ErrActionVersionConflict  = errors.New("agent action version conflict")
	ErrActionNotUndoable      = errors.New("agent action not undoable")
)

type ProposeAgentActionRecord struct {
	SessionID        string
	RunID            string
	TaskID           string
	ToolInvocationID string
	IdempotencyKey   string
	Input            domain.ActionInput
}

type AgentActionListFilter struct {
	TaskID    string
	SessionID string
	Status    domain.ActionStatus
	Limit     int
}

type DecideAgentActionRecord struct {
	ActionID string
	Decision domain.ActionDecision
}

type ActionRepository interface {
	ProposeAgentAction(
		context.Context,
		ProposeAgentActionRecord,
	) (domain.Action, error)
	ListAgentActions(
		context.Context,
		AgentActionListFilter,
	) ([]domain.Action, error)
	GetAgentAction(context.Context, string) (domain.Action, error)
	DecideAgentAction(
		context.Context,
		DecideAgentActionRecord,
	) (domain.Action, error)
	UndoAgentAction(context.Context, string) (domain.Action, error)
}
