package domain

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

type TaskStatus string

const (
	TaskOpen               TaskStatus = "open"
	TaskInProgress         TaskStatus = "in_progress"
	TaskWaitingForApproval TaskStatus = "waiting_for_approval"
	TaskCompleted          TaskStatus = "completed"
	TaskCancelled          TaskStatus = "cancelled"
	TaskArchived           TaskStatus = "archived"
)

type TaskSourceType string

const (
	TaskSourceTodayItem TaskSourceType = "today_item"
	TaskSourceDoc       TaskSourceType = "doc"
	TaskSourceManual    TaskSourceType = "manual"
)

type TaskSource struct {
	Type      TaskSourceType  `json:"type"`
	ID        *string         `json:"id,omitempty"`
	Version   *string         `json:"version,omitempty"`
	Label     string          `json:"label,omitempty"`
	Excerpt   string          `json:"excerpt,omitempty"`
	Snapshot  json.RawMessage `json:"snapshot,omitempty"`
	Available *bool           `json:"available,omitempty"`
}

type Task struct {
	ID               string             `json:"id"`
	Title            string             `json:"title"`
	Goal             string             `json:"goal"`
	Status           TaskStatus         `json:"status"`
	Source           TaskSource         `json:"source"`
	PrimarySessionID *string            `json:"primarySessionId,omitempty"`
	Plan             *AgentPlanSnapshot `json:"plan,omitempty"`
	PlanRevision     int                `json:"planRevision"`
	ProgressSummary  string             `json:"progressSummary"`
	Result           json.RawMessage    `json:"result,omitempty"`
	CreatedAt        string             `json:"createdAt"`
	UpdatedAt        string             `json:"updatedAt"`
	CompletedAt      *string            `json:"completedAt,omitempty"`
	ArchivedAt       *string            `json:"archivedAt,omitempty"`
}

type TaskEvent struct {
	ID        string         `json:"id"`
	TaskID    string         `json:"taskId"`
	SessionID *string        `json:"sessionId,omitempty"`
	RunID     *string        `json:"runId,omitempty"`
	ActionID  *string        `json:"actionId,omitempty"`
	Type      string         `json:"type"`
	Payload   map[string]any `json:"payload"`
	CreatedAt string         `json:"createdAt"`
}

type TaskDetail struct {
	Task     Task        `json:"task"`
	Sessions []Session   `json:"sessions"`
	Events   []TaskEvent `json:"events"`
	Actions  []Action    `json:"actions"`
}

func ParseTaskStatus(value string) (TaskStatus, bool) {
	status := TaskStatus(strings.TrimSpace(value))
	return status, ValidTaskStatus(status)
}

func ValidTaskStatus(status TaskStatus) bool {
	switch status {
	case TaskOpen,
		TaskInProgress,
		TaskWaitingForApproval,
		TaskCompleted,
		TaskCancelled,
		TaskArchived:
		return true
	}
	return false
}

func ValidTaskSourceType(sourceType TaskSourceType) bool {
	switch sourceType {
	case TaskSourceTodayItem, TaskSourceDoc, TaskSourceManual:
		return true
	}
	return false
}

func (s TaskSource) Validate() error {
	if !ValidTaskSourceType(s.Type) {
		return fmt.Errorf("task source type is invalid")
	}
	if s.Type == TaskSourceManual && s.ID != nil && strings.TrimSpace(*s.ID) != "" {
		return fmt.Errorf("manual task must not have a source id")
	}
	if s.Type != TaskSourceManual &&
		(s.ID == nil || strings.TrimSpace(*s.ID) == "") {
		return fmt.Errorf("non-manual task requires a source id")
	}
	if utf8.RuneCountInString(s.Label) > 200 {
		return fmt.Errorf("task source label is too long")
	}
	if utf8.RuneCountInString(s.Excerpt) > 4000 {
		return fmt.Errorf("task source excerpt is too long")
	}
	return nil
}

func (t Task) Validate() error {
	title := strings.TrimSpace(t.Title)
	if title == "" || utf8.RuneCountInString(title) > 200 {
		return fmt.Errorf("task title must be 1 to 200 characters")
	}
	goal := strings.TrimSpace(t.Goal)
	if goal == "" || utf8.RuneCountInString(goal) > 4000 {
		return fmt.Errorf("task goal must be 1 to 4000 characters")
	}
	if !ValidTaskStatus(t.Status) {
		return fmt.Errorf("task status is invalid")
	}
	if err := t.Source.Validate(); err != nil {
		return err
	}
	if t.PlanRevision < 0 {
		return fmt.Errorf("task plan revision must not be negative")
	}
	if t.Plan != nil {
		if err := t.Plan.Validate(); err != nil {
			return err
		}
	}
	if utf8.RuneCountInString(t.ProgressSummary) > 2000 {
		return fmt.Errorf("task progress summary is too long")
	}
	return nil
}
