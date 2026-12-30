package domain

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

type ActionKind string

const (
	ActionTodayCreateItem     ActionKind = "today.create_item"
	ActionTodayUpdateItem     ActionKind = "today.update_item"
	ActionTodayCompleteItem   ActionKind = "today.complete_item"
	ActionTodayUncompleteItem ActionKind = "today.uncomplete_item"
	ActionTodayDeleteItem     ActionKind = "today.delete_item"
	ActionTodayRestoreItem    ActionKind = "today.restore_item"
	ActionDocsCreateDocument  ActionKind = "docs.create_document"
	ActionDocsAppendContent   ActionKind = "docs.append_content"
)

type ActionStatus string

const (
	ActionPending    ActionStatus = "pending"
	ActionExecuted   ActionStatus = "executed"
	ActionRejected   ActionStatus = "rejected"
	ActionConflict   ActionStatus = "conflict"
	ActionFailed     ActionStatus = "failed"
	ActionCancelled  ActionStatus = "cancelled"
	ActionUndone     ActionStatus = "undone"
	ActionUndoFailed ActionStatus = "undo_failed"
)

type ActionTargetType string

const (
	ActionTargetTodayItem ActionTargetType = "today_item"
	ActionTargetDocNode   ActionTargetType = "doc_node"
	ActionTargetMemory    ActionTargetType = "memory"
	ActionTargetNone      ActionTargetType = "none"
)

type ActionRiskLevel string

const (
	ActionRiskLow    ActionRiskLevel = "low"
	ActionRiskMedium ActionRiskLevel = "medium"
	ActionRiskHigh   ActionRiskLevel = "high"
)

type ActionDecision string

const (
	ActionDecisionApprove ActionDecision = "approve"
	ActionDecisionReject  ActionDecision = "reject"
)

type Action struct {
	ID               string            `json:"id"`
	TaskID           *string           `json:"taskId,omitempty"`
	SessionID        string            `json:"sessionId"`
	RunID            *string           `json:"runId,omitempty"`
	ToolInvocationID *string           `json:"toolInvocationId,omitempty"`
	Kind             ActionKind        `json:"kind"`
	TargetType       *ActionTargetType `json:"targetType,omitempty"`
	TargetID         *string           `json:"targetId,omitempty"`
	ExpectedVersion  *string           `json:"expectedVersion,omitempty"`
	Input            json.RawMessage   `json:"input"`
	Preview          json.RawMessage   `json:"preview"`
	RiskLevel        ActionRiskLevel   `json:"riskLevel"`
	Status           ActionStatus      `json:"status"`
	IdempotencyKey   string            `json:"idempotencyKey"`
	Result           json.RawMessage   `json:"result,omitempty"`
	Undo             json.RawMessage   `json:"undo,omitempty"`
	UndoResult       json.RawMessage   `json:"undoResult,omitempty"`
	Error            json.RawMessage   `json:"error,omitempty"`
	DecidedAt        *string           `json:"decidedAt,omitempty"`
	ExecutedAt       *string           `json:"executedAt,omitempty"`
	UndoneAt         *string           `json:"undoneAt,omitempty"`
	CreatedAt        string            `json:"createdAt"`
	UpdatedAt        string            `json:"updatedAt"`
}

type ActionInput struct {
	ActionKind        ActionKind `json:"actionKind"`
	TargetID          string     `json:"targetId,omitempty"`
	ExpectedUpdatedAt string     `json:"expectedUpdatedAt,omitempty"`
	Reason            string     `json:"reason"`
	ItemKind          string     `json:"itemKind,omitempty"`
	Title             *string    `json:"title,omitempty"`
	Description       *string    `json:"description,omitempty"`
	CategoryID        *string    `json:"categoryId,omitempty"`
	StartAt           *string    `json:"startAt,omitempty"`
	EndAt             *string    `json:"endAt,omitempty"`
	Date              string     `json:"date,omitempty"`
	Timezone          string     `json:"timezone,omitempty"`
	ParentID          *string    `json:"parentId,omitempty"`
	Content           *string    `json:"content,omitempty"`
}

type ActionPreview struct {
	Title       string           `json:"title"`
	TargetLabel string           `json:"targetLabel,omitempty"`
	Changes     []ActionChange   `json:"changes,omitempty"`
	Diff        []ActionDiffLine `json:"diff,omitempty"`
	Impact      string           `json:"impact,omitempty"`
	Snapshot    json.RawMessage  `json:"snapshot,omitempty"`
}

type ActionChange struct {
	Field  string `json:"field"`
	Label  string `json:"label"`
	Before string `json:"before"`
	After  string `json:"after"`
}

type ActionDiffLine struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

func ValidActionKind(kind ActionKind) bool {
	switch kind {
	case ActionTodayCreateItem,
		ActionTodayUpdateItem,
		ActionTodayCompleteItem,
		ActionTodayUncompleteItem,
		ActionTodayDeleteItem,
		ActionTodayRestoreItem,
		ActionDocsCreateDocument,
		ActionDocsAppendContent:
		return true
	}
	return false
}

func ValidActionStatus(status ActionStatus) bool {
	switch status {
	case ActionPending,
		ActionExecuted,
		ActionRejected,
		ActionConflict,
		ActionFailed,
		ActionCancelled,
		ActionUndone,
		ActionUndoFailed:
		return true
	}
	return false
}

func ActionRiskForKind(kind ActionKind) (ActionRiskLevel, bool) {
	switch kind {
	case ActionTodayCreateItem,
		ActionTodayCompleteItem,
		ActionTodayUncompleteItem,
		ActionDocsCreateDocument:
		return ActionRiskLow, true
	case ActionTodayUpdateItem,
		ActionTodayRestoreItem,
		ActionDocsAppendContent:
		return ActionRiskMedium, true
	case ActionTodayDeleteItem:
		return ActionRiskHigh, true
	default:
		return "", false
	}
}

func (input ActionInput) Validate() error {
	if !ValidActionKind(input.ActionKind) {
		return fmt.Errorf("action kind is not allowed")
	}
	reason := strings.TrimSpace(input.Reason)
	if reason == "" || utf8.RuneCountInString(reason) > 1000 {
		return fmt.Errorf("action reason must be 1 to 1000 characters")
	}
	return nil
}
