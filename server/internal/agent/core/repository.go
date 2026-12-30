package core

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

var (
	ErrSessionNotFound         = errors.New("agent session not found")
	ErrRunNotFound             = errors.New("agent run not found")
	ErrSessionBusy             = errors.New("agent session busy")
	ErrIdempotencyConflict     = errors.New("agent idempotency conflict")
	ErrMessageNotRetryable     = errors.New("agent message not retryable")
	ErrRequestAlreadyProcessed = errors.New("agent request already processed")
	ErrMemoryNotFound          = errors.New("agent memory not found")
	ErrAgentPlanConflict       = errors.New("agent plan conflict")
)

type RunStateError struct {
	Err    error
	RunID  string
	Status domain.RunStatus
}

func (e *RunStateError) Error() string {
	return e.Err.Error()
}

func (e *RunStateError) Unwrap() error {
	return e.Err
}

type RequestIDConflictError struct {
	ClientRequestID string
}

func (e *RequestIDConflictError) Error() string {
	return "agent request id conflict"
}

func (e *RequestIDConflictError) Unwrap() error {
	return ErrIdempotencyConflict
}

type CreateSessionRecord struct {
	ClientRequestID string
	RequestHash     string
	TaskID          string
}

type CreateSendRunRecord struct {
	SessionID       string
	ClientRequestID string
	RequestHash     string
	UserMessageID   string
	UserParts       []string
}

type CreateRetryRunRecord struct {
	SessionID          string
	AssistantMessageID string
	ClientRequestID    string
	RequestHash        string
}

type FinalizeRunRecord struct {
	RunID              string
	Status             domain.RunStatus
	AssistantPartID    string
	AssistantText      string
	ReasoningPartID    string
	ReasoningText      string
	MessageStatus      domain.MessageStatus
	PartStatus         domain.PartStatus
	AgentError         *domain.Error
	TerminalEventType  string
	CompletedEventType string
}

type InterruptRunRecord struct {
	RunID           string
	AssistantPartID string
	AssistantText   string
	ReasoningPartID string
	ReasoningText   string
	AgentError      domain.Error
}

type CreateAgentModelStepRecord struct {
	RunID string
}

type CompleteAgentModelStepRecord struct {
	RunID           string
	StepID          string
	Status          string
	Text            string
	ErrorCode       string
	ContextSnapshot json.RawMessage
}

type SaveAgentPlanRecord struct {
	RunID string
	Plan  domain.AgentPlanSnapshot
}

type BeginAgentToolCallRecord struct {
	InvocationID   string
	RunID          string
	ParentStepID   string
	ProviderCallID string
	ToolName       string
	ToolVersion    string
	SkillName      string
	SkillVersion   string
	Arguments      json.RawMessage
	ArgumentsHash  string
}

type CompleteAgentToolCallRecord struct {
	RunID        string
	StepID       string
	Status       string
	Result       ToolResult
	EncodedBytes int
}

type WriteAgentMemoryRecord struct {
	SessionID string
	RunID     string
	Kind      domain.MemoryKind
	Key       string
	Content   string
}

type SearchAgentMemoriesRecord struct {
	SessionID string
	Query     string
	Kind      domain.MemoryKind
	Limit     int
}

type DeleteAgentMemoryRecord struct {
	SessionID string
	ID        string
}

type ListAgentMemoriesRecord struct {
	SessionID string
	Limit     int
}

type UpdateAgentRunPartsRecord struct {
	RunID         string
	AssistantText string
	ReasoningText string
}

type Repository interface {
	CreateAgentSession(context.Context, CreateSessionRecord) (domain.Session, error)
	ListAgentSessions(context.Context) ([]domain.Session, error)
	GetAgentSession(context.Context, string) (domain.SessionDetail, error)
	CreateAgentSendRun(context.Context, CreateSendRunRecord) (domain.RunExecution, error)
	CreateAgentRetryRun(context.Context, CreateRetryRunRecord) (domain.RunExecution, error)
	FinalizeAgentRun(context.Context, FinalizeRunRecord) error
	InterruptAgentRun(context.Context, InterruptRunRecord) error
	GetAgentRun(context.Context, string) (domain.Run, error)
	GetAgentRunExecution(context.Context, string) (domain.RunExecution, error)
	UpdateAgentRunParts(context.Context, UpdateAgentRunPartsRecord) error
	RecoverInterruptedAgentRuns(context.Context) (int, error)
	CreateAgentModelStep(context.Context, CreateAgentModelStepRecord) (domain.AgentStep, error)
	CompleteAgentModelStep(context.Context, CompleteAgentModelStepRecord) error
	SaveAgentPlan(context.Context, SaveAgentPlanRecord) error
	CreateAgentToolCall(context.Context, BeginAgentToolCallRecord) (domain.AgentStep, error)
	CompleteAgentToolCall(context.Context, CompleteAgentToolCallRecord) error
}

type MemoryRepository interface {
	WriteAgentMemory(context.Context, WriteAgentMemoryRecord) (domain.Memory, error)
	SearchAgentMemories(context.Context, SearchAgentMemoriesRecord) ([]domain.Memory, error)
	DeleteAgentMemory(context.Context, DeleteAgentMemoryRecord) error
	ListAgentMemories(context.Context, ListAgentMemoriesRecord) ([]domain.Memory, error)
}

type GatewayRepository interface {
	Repository
	MemoryRepository
	TaskRepository
	ActionRepository
}
