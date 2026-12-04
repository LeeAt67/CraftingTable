package access

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"

	"github.com/leeat/craftingtable/server/internal/agent/core"
)

type uiToolCallStartPart struct {
	ID          string
	ToolCallID  string
	ToolName    string
	ToolVersion string
	Arguments   json.RawMessage
}

func (uiToolCallStartPart) UIStreamType() string {
	return "tool-call-start"
}

func (p uiToolCallStartPart) UIStreamJSON() ([]byte, error) {
	return json.Marshal(struct {
		Type        string          `json:"type"`
		ID          string          `json:"id"`
		ToolCallID  string          `json:"toolCallId"`
		ToolName    string          `json:"toolName"`
		ToolVersion string          `json:"toolVersion"`
		Arguments   json.RawMessage `json:"arguments"`
	}{
		Type:        "tool-call-start",
		ID:          p.ID,
		ToolCallID:  p.ToolCallID,
		ToolName:    p.ToolName,
		ToolVersion: p.ToolVersion,
		Arguments:   p.Arguments,
	})
}

type uiToolCallResultPart struct {
	ID          string
	ToolCallID  string
	ToolName    string
	ToolVersion string
	Arguments   json.RawMessage
	Result      core.ToolResult
}

func (uiToolCallResultPart) UIStreamType() string {
	return "tool-call-result"
}

func (p uiToolCallResultPart) UIStreamJSON() ([]byte, error) {
	status := "completed"
	if p.Result.IsError {
		status = "failed"
	}
	return json.Marshal(struct {
		Type        string          `json:"type"`
		ID          string          `json:"id"`
		ToolCallID  string          `json:"toolCallId"`
		ToolName    string          `json:"toolName"`
		ToolVersion string          `json:"toolVersion"`
		Arguments   json.RawMessage `json:"arguments"`
		Status      string          `json:"status"`
		Result      core.ToolResult `json:"result"`
	}{
		Type:        "tool-call-result",
		ID:          p.ID,
		ToolCallID:  p.ToolCallID,
		ToolName:    p.ToolName,
		ToolVersion: p.ToolVersion,
		Arguments:   p.Arguments,
		Status:      status,
		Result:      p.Result,
	})
}

func writeAgentStreamHeaders(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("x-vercel-ai-ui-message-stream", "v1")
	w.WriteHeader(http.StatusOK)
}

func writeAgentStreamEvent(
	w io.Writer,
	cursor int,
	part uiMessageStreamPart,
) error {
	data, err := part.UIStreamJSON()
	if err != nil {
		return fmt.Errorf("marshal %s event: %w", part.UIStreamType(), err)
	}
	if _, err := fmt.Fprintf(w, "id: %d\ndata: %s\n\n", cursor, data); err != nil {
		return fmt.Errorf("write %s event: %w", part.UIStreamType(), err)
	}
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	return nil
}

func writeAgentStreamDone(w io.Writer) error {
	if _, err := io.WriteString(w, "data: [DONE]\n\n"); err != nil {
		return fmt.Errorf("write agent stream done: %w", err)
	}
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	return nil
}

func writeAgentStreamHeartbeat(w io.Writer) error {
	if _, err := io.WriteString(w, ": keep-alive\n\n"); err != nil {
		return fmt.Errorf("write agent stream heartbeat: %w", err)
	}
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	return nil
}

func uiPartFromStreamChunk(chunk core.StreamChunk) uiMessageStreamPart {
	switch chunk.Kind {
	case core.StreamStart:
		return uiStartPart{
			MessageID: chunk.AssistantMessageID,
			MessageMetadata: uiStartMetadata{
				SessionID:          chunk.SessionID,
				AssistantMessageID: chunk.AssistantMessageID,
				RunID:              chunk.RunID,
				UserMessageID:      chunk.UserMessageID,
			},
		}
	case core.StreamStartStep:
		return uiStartStepPart{}
	case core.StreamReasoningStart:
		return uiReasoningStartPart{ID: chunk.PartID}
	case core.StreamReasoningDelta:
		return uiReasoningDeltaPart{ID: chunk.PartID, Delta: chunk.Text}
	case core.StreamReasoningEnd:
		return uiReasoningEndPart{ID: chunk.PartID}
	case core.StreamTextStart:
		return uiTextStartPart{ID: chunk.PartID}
	case core.StreamTextDelta:
		return uiTextDeltaPart{ID: chunk.PartID, Delta: chunk.Text}
	case core.StreamTextEnd:
		return uiTextEndPart{ID: chunk.PartID}
	case core.StreamToolCallStart:
		return uiToolCallStartPart{
			ID:          chunk.PartID,
			ToolCallID:  chunk.ToolCallID,
			ToolName:    chunk.ToolName,
			ToolVersion: chunk.ToolVersion,
			Arguments:   chunk.ToolArguments,
		}
	case core.StreamToolCallResult:
		if chunk.ToolResult == nil {
			return nil
		}
		return uiToolCallResultPart{
			ID:          chunk.PartID,
			ToolCallID:  chunk.ToolCallID,
			ToolName:    chunk.ToolName,
			ToolVersion: chunk.ToolVersion,
			Arguments:   chunk.ToolArguments,
			Result:      *chunk.ToolResult,
		}
	case core.StreamFinishStep:
		return uiFinishStepPart{}
	case core.StreamFinish:
		return uiFinishPart{
			FinishReason: "stop",
			MessageMetadata: uiFinishMetadata{
				RunID:  chunk.RunID,
				Status: string(chunk.Status),
			},
		}
	case core.StreamError:
		agentError := chunk.Error
		if agentError == nil {
			value := structToAgentError("模型生成失败")
			agentError = &value
		}
		return uiErrorPart{
			ErrorText:  agentError.Message,
			AgentError: *agentError,
		}
	default:
		return nil
	}
}
