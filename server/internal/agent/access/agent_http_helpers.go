package access

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

const (
	agentMaxIdentifier = 200
	agentMaxPartRunes  = 100_000
)

func validAgentIdentifier(value string) bool {
	trimmed := strings.TrimSpace(value)
	return trimmed != "" && utf8.RuneCountInString(trimmed) <= agentMaxIdentifier
}

func validTerminalToolStatus(value string) bool {
	switch strings.TrimSpace(value) {
	case "", "completed", "failed", "cancelled", "interrupted":
		return true
	}
	return false
}

func requestHash(value any) (string, error) {
	body, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:]), nil
}

type sessionDetailResponse struct {
	Session           domain.Session          `json:"session"`
	Messages          []domain.Message        `json:"messages"`
	MessageParts      []messagePartResponse   `json:"messageParts"`
	ToolInvocations   []domain.ToolInvocation `json:"toolInvocations"`
	ActiveRun         *domain.ActiveRun       `json:"activeRun"`
	NextMessageCursor *string                 `json:"nextMessageCursor"`
}

type messagePartResponse struct {
	ID        string             `json:"id"`
	MessageID string             `json:"messageId"`
	RunID     *string            `json:"runId,omitempty"`
	Index     int                `json:"index"`
	Type      domain.PartType    `json:"type"`
	Status    domain.PartStatus  `json:"status"`
	Content   messagePartContent `json:"content"`
	CreatedAt string             `json:"createdAt"`
	UpdatedAt string             `json:"updatedAt"`
}

type messagePartContent struct {
	Type  domain.PartType           `json:"type"`
	Text  *string                   `json:"text,omitempty"`
	Error *domain.Error             `json:"error,omitempty"`
	Plan  *domain.AgentPlanSnapshot `json:"plan,omitempty"`
}

func messagePartResponses(
	parts []domain.MessagePart,
) []messagePartResponse {
	responses := make([]messagePartResponse, 0, len(parts))
	for _, part := range parts {
		content := messagePartContent{
			Type:  part.Type,
			Error: part.Error,
			Plan:  part.Plan,
		}
		if part.Type == domain.PartText || part.Type == domain.PartReasoning {
			text := part.Text
			content.Text = &text
		}
		responses = append(responses, messagePartResponse{
			ID:        part.ID,
			MessageID: part.MessageID,
			RunID:     part.RunID,
			Index:     part.Index,
			Type:      part.Type,
			Status:    part.Status,
			Content:   content,
			CreatedAt: part.CreatedAt,
			UpdatedAt: part.UpdatedAt,
		})
	}
	return responses
}

func failValidation(w http.ResponseWriter, r *http.Request, message string) {
	httpapi.Fail(w, r, http.StatusBadRequest, httpapi.ErrorBody{
		Code:      "VALIDATION_ERROR",
		Kind:      "validation",
		Message:   message,
		Retryable: false,
	})
}

func writeAgentServiceError(
	w http.ResponseWriter,
	r *http.Request,
	err error,
	logger *slog.Logger,
) {
	status := http.StatusInternalServerError
	body := httpapi.ErrorBody{
		Code:      "AGENT_PERSISTENCE_FAILED",
		Kind:      "server",
		Message:   "Agent 数据保存失败",
		Retryable: true,
	}
	var runState *core.RunStateError
	if errors.As(err, &runState) {
		body.Details = map[string]any{
			"runId":  runState.RunID,
			"status": runState.Status,
		}
	}
	var requestConflict *core.RequestIDConflictError
	if errors.As(err, &requestConflict) {
		body.Details = map[string]any{
			"clientRequestId": requestConflict.ClientRequestID,
		}
	}
	switch {
	case errors.Is(err, core.ErrSessionNotFound):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusNotFound, "AGENT_SESSION_NOT_FOUND", "not_found",
			"会话不存在或已被删除", false
	case errors.Is(err, core.ErrRunNotFound):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusNotFound, "AGENT_RUN_NOT_FOUND", "not_found",
			"Agent 运行不存在", false
	case errors.Is(err, core.ErrSessionBusy):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_SESSION_BUSY", "conflict",
			"当前会话仍有回复正在生成", false
	case errors.Is(err, core.ErrRequestAlreadyProcessed):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_REQUEST_ALREADY_PROCESSED", "conflict",
			"该请求已经处理完成", false
	case errors.Is(err, core.ErrIdempotencyConflict):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_REQUEST_ID_CONFLICT", "conflict",
			"相同请求标识对应了不同请求内容", false
	case errors.Is(err, core.ErrMessageNotRetryable):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_MESSAGE_NOT_RETRYABLE", "conflict",
			"当前回复不能重试", false
	case errors.Is(err, core.ErrMemoryNotFound):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusNotFound, "AGENT_MEMORY_NOT_FOUND", "not_found",
			"记忆不存在或不属于当前会话", false
	case errors.Is(err, core.ErrAgentPlanConflict):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_PLAN_CONFLICT", "conflict",
			"同一运行不能更换计划标识", false
	case errors.Is(err, core.ErrTaskNotFound):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusNotFound, "AGENT_TASK_NOT_FOUND", "not_found",
			"任务不存在或已被删除", false
	case errors.Is(err, core.ErrTaskInvalid):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusBadRequest, "AGENT_TASK_INVALID", "validation",
			"任务参数无效", false
	case errors.Is(err, core.ErrTaskSourceNotFound):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusNotFound, "AGENT_TASK_SOURCE_NOT_FOUND", "not_found",
			"来源不存在或已被删除", false
	case errors.Is(err, core.ErrTaskSourceInvalid):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusBadRequest, "AGENT_TASK_SOURCE_INVALID", "validation",
			"来源类型或内容无效", false
	case errors.Is(err, core.ErrActionNotFound):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusNotFound, "AGENT_ACTION_NOT_FOUND", "not_found",
			"动作不存在或已被删除", false
	case errors.Is(err, core.ErrActionInvalid):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusBadRequest, "AGENT_ACTION_INVALID", "validation",
			actionErrorMessage(err, "动作参数无效"), false
	case errors.Is(err, core.ErrActionOwnershipInvalid):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusForbidden, "AGENT_ACTION_OWNERSHIP_INVALID",
			"authorization",
			"动作不属于当前会话、运行或任务", false
	case errors.Is(err, core.ErrActionVersionConflict):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_ACTION_VERSION_CONFLICT", "conflict",
			"目标已发生变化，请重新检查后再提出动作", false
	case errors.Is(err, core.ErrActionNotUndoable):
		status, body.Code, body.Kind, body.Message, body.Retryable =
			http.StatusConflict, "AGENT_ACTION_NOT_UNDOABLE", "conflict",
			"当前动作不可撤销", false
	}
	if logger != nil && status >= http.StatusInternalServerError {
		logger.Error(
			"agent persistence request failed",
			"request_id", httpapi.RequestID(r),
			"error", err,
		)
	}
	httpapi.Fail(w, r, status, body)
}

func actionErrorMessage(err error, fallback string) string {
	message := strings.TrimSpace(err.Error())
	prefix := core.ErrActionInvalid.Error()
	if strings.HasPrefix(message, prefix+": ") {
		if detail := strings.TrimSpace(strings.TrimPrefix(message, prefix+": ")); detail != "" {
			return detail
		}
	}
	return fallback
}
