package core

import (
	"encoding/json"

	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

type StreamChunkKind string

const (
	StreamStart          StreamChunkKind = "start"
	StreamStartStep      StreamChunkKind = "start-step"
	StreamReasoningStart StreamChunkKind = "reasoning-start"
	StreamReasoningDelta StreamChunkKind = "reasoning-delta"
	StreamReasoningEnd   StreamChunkKind = "reasoning-end"
	StreamTextStart      StreamChunkKind = "text-start"
	StreamTextDelta      StreamChunkKind = "text-delta"
	StreamTextEnd        StreamChunkKind = "text-end"
	StreamToolCallStart  StreamChunkKind = "tool-call-start"
	StreamToolCallResult StreamChunkKind = "tool-call-result"
	StreamFinishStep     StreamChunkKind = "finish-step"
	StreamFinish         StreamChunkKind = "finish"
	StreamError          StreamChunkKind = "error"
)

type StreamChunk struct {
	Sequence           int
	Kind               StreamChunkKind
	RunID              string
	SessionID          string
	UserMessageID      string
	AssistantMessageID string
	PartID             string
	Text               string
	ToolCallID         string
	ToolName           string
	ToolVersion        string
	ToolArguments      json.RawMessage
	ToolResult         *ToolResult
	Status             domain.RunStatus
	Error              *domain.Error
}
