package access

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

const internalTokenHeader = "X-CraftingTable-Internal-Token"

type InternalGatewayController struct {
	repository core.GatewayRepository
	token      string
	logger     *slog.Logger
}

func NewInternalGatewayController(
	repository core.GatewayRepository,
	token string,
	logger *slog.Logger,
) *InternalGatewayController {
	return &InternalGatewayController{
		repository: repository,
		token:      strings.TrimSpace(token),
		logger:     logger,
	}
}

func (c *InternalGatewayController) Register(router *httpapi.Router) {
	routes := map[string]http.HandlerFunc{
		"POST /internal/agent/session/create":          c.createSession,
		"GET /internal/agent/session/list":             c.listSessions,
		"GET /internal/agent/session/get":              c.getSession,
		"POST /internal/agent/run/create":              c.createRun,
		"POST /internal/agent/run/retry":               c.createRetryRun,
		"POST /internal/agent/run/update-parts":        c.updateParts,
		"POST /internal/agent/plan/save":               c.savePlan,
		"POST /internal/agent/run/complete":            c.completeRun,
		"POST /internal/agent/run/interrupt":           c.interruptRun,
		"POST /internal/agent/run/recover-interrupted": c.recoverInterrupted,
		"POST /internal/agent/model-step/create":       c.createModelStep,
		"POST /internal/agent/model-step/complete":     c.completeModelStep,
		"POST /internal/agent/tool-call/create":        c.createToolCall,
		"POST /internal/agent/tool-call/complete":      c.completeToolCall,
		"POST /internal/agent/memory/write":            c.writeMemory,
		"POST /internal/agent/memory/search":           c.searchMemories,
		"POST /internal/agent/memory/delete":           c.deleteMemory,
		"GET /internal/agent/memory/list":              c.listMemories,
		"POST /internal/agent/task/create":             c.createTask,
		"POST /internal/agent/task/create-from-source": c.createTaskFromSource,
		"GET /internal/agent/task/list":                c.listTasks,
		"GET /internal/agent/task/get":                 c.getTask,
		"POST /internal/agent/task/update":             c.updateTask,
		"POST /internal/agent/task/session/create":     c.createTaskSession,
		"POST /internal/agent/action/propose":          c.proposeAction,
		"GET /internal/agent/action/list":              c.listActions,
		"GET /internal/agent/action/get":               c.getAction,
		"POST /internal/agent/action/decide":           c.decideAction,
		"POST /internal/agent/action/undo":             c.undoAction,
	}
	for pattern, handler := range routes {
		router.Handle(pattern, c.authorize(handler))
	}
}

func (c *InternalGatewayController) authorize(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if c.token != "" {
			provided := r.Header.Get(internalTokenHeader)
			expectedHash := sha256.Sum256([]byte(c.token))
			providedHash := sha256.Sum256([]byte(provided))
			if subtle.ConstantTimeCompare(expectedHash[:], providedHash[:]) != 1 {
				c.unauthorized(w, r)
				return
			}
		} else if !isLoopbackRequest(r) {
			c.unauthorized(w, r)
			return
		}
		next(w, r)
	}
}

func (c *InternalGatewayController) unauthorized(
	w http.ResponseWriter,
	r *http.Request,
) {
	httpapi.Fail(w, r, http.StatusUnauthorized, httpapi.ErrorBody{
		Code:      "INTERNAL_UNAUTHORIZED",
		Kind:      "authentication",
		Message:   "内部接口鉴权失败",
		Retryable: false,
	})
}

func isLoopbackRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

type internalCreateSessionRequest struct {
	ClientRequestID string `json:"clientRequestId"`
	TaskID          string `json:"taskId,omitempty"`
}

func (c *InternalGatewayController) createSession(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCreateSessionRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.ClientRequestID) ||
		(request.TaskID != "" && !validAgentIdentifier(request.TaskID)) {
		failValidation(w, r, "会话参数无效")
		return
	}
	hash, err := requestHash(request)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	session, err := c.repository.CreateAgentSession(
		r.Context(),
		core.CreateSessionRecord{
			ClientRequestID: request.ClientRequestID,
			RequestHash:     hash,
			TaskID:          request.TaskID,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"session": session})
}

func (c *InternalGatewayController) listSessions(
	w http.ResponseWriter,
	r *http.Request,
) {
	sessions, err := c.repository.ListAgentSessions(r.Context())
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, sessions)
}

func (c *InternalGatewayController) getSession(
	w http.ResponseWriter,
	r *http.Request,
) {
	sessionID := strings.TrimSpace(r.URL.Query().Get("sessionId"))
	if !validAgentIdentifier(sessionID) {
		failValidation(w, r, "会话标识无效")
		return
	}
	detail, err := c.repository.GetAgentSession(r.Context(), sessionID)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, sessionDetailResponse{
		Session:           detail.Session,
		Messages:          detail.Messages,
		MessageParts:      messagePartResponses(detail.MessageParts),
		ToolInvocations:   detail.ToolInvocations,
		ActiveRun:         detail.ActiveRun,
		NextMessageCursor: detail.NextMessageCursor,
	})
}

type internalRunCreateRequest struct {
	SessionID       string                 `json:"sessionId"`
	ClientRequestID string                 `json:"clientRequestId"`
	UserMessage     internalRunUserMessage `json:"userMessage"`
}

type internalRunUserMessage struct {
	ID    string                   `json:"id"`
	Text  string                   `json:"text"`
	Parts []internalRunMessagePart `json:"parts,omitempty"`
}

type internalRunMessagePart struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type internalCreateRunResult struct {
	RunID              string           `json:"runId"`
	SessionID          string           `json:"sessionId"`
	UserMessageID      string           `json:"userMessageId"`
	AssistantMessageID string           `json:"assistantMessageId"`
	AssistantPartID    string           `json:"assistantPartId"`
	ReasoningPartID    string           `json:"reasoningPartId,omitempty"`
	InitialModelStepID string           `json:"initialModelStepId"`
	Status             domain.RunStatus `json:"status"`
	Replayed           bool             `json:"replayed"`
}

func (c *InternalGatewayController) createRun(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalRunCreateRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil {
		failValidation(w, r, "运行参数无效")
		return
	}
	parts, message := internalUserParts(request.UserMessage)
	if !validAgentIdentifier(request.SessionID) ||
		!validAgentIdentifier(request.ClientRequestID) ||
		!validAgentIdentifier(request.UserMessage.ID) ||
		message != "" {
		if message == "" {
			message = "运行关联标识无效"
		}
		failValidation(w, r, message)
		return
	}
	hash, err := requestHash(request)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	execution, err := c.repository.CreateAgentSendRun(
		r.Context(),
		core.CreateSendRunRecord{
			SessionID:       request.SessionID,
			ClientRequestID: request.ClientRequestID,
			RequestHash:     hash,
			UserMessageID:   request.UserMessage.ID,
			UserParts:       parts,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, newInternalCreateRunResult(execution))
}

type internalRetryRunRequest struct {
	SessionID          string `json:"sessionId"`
	AssistantMessageID string `json:"assistantMessageId"`
	ClientRequestID    string `json:"clientRequestId"`
}

func (c *InternalGatewayController) createRetryRun(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalRetryRunRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.SessionID) ||
		!validAgentIdentifier(request.AssistantMessageID) ||
		!validAgentIdentifier(request.ClientRequestID) {
		failValidation(w, r, "重试运行参数无效")
		return
	}
	hash, err := requestHash(request)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	execution, err := c.repository.CreateAgentRetryRun(
		r.Context(),
		core.CreateRetryRunRecord{
			SessionID:          request.SessionID,
			AssistantMessageID: request.AssistantMessageID,
			ClientRequestID:    request.ClientRequestID,
			RequestHash:        hash,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, newInternalCreateRunResult(execution))
}

func internalUserParts(message internalRunUserMessage) ([]string, string) {
	if len(message.Parts) > 0 {
		parts := make([]string, 0, len(message.Parts))
		total := 0
		for _, part := range message.Parts {
			if part.Type != string(domain.PartText) ||
				strings.TrimSpace(part.Text) == "" {
				return nil, "用户消息正文无效"
			}
			total += utf8.RuneCountInString(part.Text)
			if total > agentMaxPartRunes {
				return nil, "用户消息正文超出限制"
			}
			parts = append(parts, part.Text)
		}
		return parts, ""
	}
	if strings.TrimSpace(message.Text) == "" ||
		utf8.RuneCountInString(message.Text) > agentMaxPartRunes {
		return nil, "用户消息正文无效"
	}
	return []string{message.Text}, ""
}

func newInternalCreateRunResult(
	execution domain.RunExecution,
) internalCreateRunResult {
	return internalCreateRunResult{
		RunID:              execution.Run.ID,
		SessionID:          execution.Run.SessionID,
		UserMessageID:      execution.Run.UserMessageID,
		AssistantMessageID: execution.Run.AssistantMessageID,
		AssistantPartID:    execution.AssistantPartID,
		ReasoningPartID:    execution.ReasoningPartID,
		InitialModelStepID: execution.ModelStepID,
		Status:             execution.Run.Status,
		Replayed:           execution.Replayed,
	}
}

type internalUpdatePartsRequest struct {
	RunID         string `json:"runId"`
	AssistantText string `json:"assistantText"`
	ReasoningText string `json:"reasoningText"`
}

func (c *InternalGatewayController) updateParts(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalUpdatePartsRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) {
		failValidation(w, r, "运行文本参数无效")
		return
	}
	if _, err := c.repository.GetAgentRunExecution(r.Context(), request.RunID); err != nil {
		c.fail(w, r, err)
		return
	}
	if err := c.repository.UpdateAgentRunParts(
		r.Context(),
		core.UpdateAgentRunPartsRecord{
			RunID:         request.RunID,
			AssistantText: request.AssistantText,
			ReasoningText: request.ReasoningText,
		},
	); err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type internalSavePlanRequest struct {
	RunID string                   `json:"runId"`
	Plan  domain.AgentPlanSnapshot `json:"plan"`
}

func (c *InternalGatewayController) savePlan(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalSavePlanRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) ||
		request.Plan.Validate() != nil {
		failValidation(w, r, "计划参数无效")
		return
	}
	if err := c.repository.SaveAgentPlan(
		r.Context(),
		core.SaveAgentPlanRecord{
			RunID: request.RunID,
			Plan:  request.Plan,
		},
	); err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type internalCompleteRunRequest struct {
	RunID         string `json:"runId"`
	Status        string `json:"status"`
	AssistantText string `json:"assistantText"`
	ReasoningText string `json:"reasoningText"`
	ErrorCode     string `json:"errorCode"`
	ErrorMessage  string `json:"errorMessage"`
}

func (c *InternalGatewayController) completeRun(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCompleteRunRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) {
		failValidation(w, r, "运行终态参数无效")
		return
	}
	runStatus, messageStatus, partStatus, ok := internalTerminalStatuses(
		request.Status,
	)
	if !ok {
		failValidation(w, r, "运行终态无效")
		return
	}
	execution, err := c.repository.GetAgentRunExecution(r.Context(), request.RunID)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	var agentError *domain.Error
	if runStatus == domain.RunFailed || runStatus == domain.RunInterrupted {
		code := strings.TrimSpace(request.ErrorCode)
		if code == "" {
			code = "AGENT_RUN_FAILED"
		}
		message := strings.TrimSpace(request.ErrorMessage)
		if message == "" {
			message = "Agent 运行失败"
		}
		value := domain.NewError(code, "server", message, false)
		agentError = &value
	}
	err = c.repository.FinalizeAgentRun(
		r.Context(),
		core.FinalizeRunRecord{
			RunID:              request.RunID,
			Status:             runStatus,
			AssistantPartID:    execution.AssistantPartID,
			AssistantText:      request.AssistantText,
			ReasoningPartID:    execution.ReasoningPartID,
			ReasoningText:      request.ReasoningText,
			MessageStatus:      messageStatus,
			PartStatus:         partStatus,
			AgentError:         agentError,
			TerminalEventType:  internalTerminalEventType(runStatus),
			CompletedEventType: "run.completed",
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func internalTerminalStatuses(
	value string,
) (domain.RunStatus, domain.MessageStatus, domain.PartStatus, bool) {
	switch domain.RunStatus(strings.TrimSpace(value)) {
	case domain.RunCompleted:
		return domain.RunCompleted, domain.MessageComplete, domain.PartComplete, true
	case domain.RunFailed:
		return domain.RunFailed, domain.MessageFailed, domain.PartFailed, true
	case domain.RunCancelled:
		return domain.RunCancelled, domain.MessageCancelled, domain.PartCancelled, true
	case domain.RunInterrupted:
		return domain.RunInterrupted, domain.MessageInterrupted,
			domain.PartInterrupted, true
	default:
		return "", "", "", false
	}
}

func internalTerminalEventType(status domain.RunStatus) string {
	switch status {
	case domain.RunCompleted:
		return "run.completed"
	case domain.RunFailed:
		return "run.failed"
	case domain.RunCancelled:
		return "run.cancelled"
	default:
		return "run.interrupted"
	}
}

type internalInterruptRunRequest struct {
	RunID         string `json:"runId"`
	AssistantText string `json:"assistantText"`
	ReasoningText string `json:"reasoningText"`
	ErrorCode     string `json:"errorCode"`
	ErrorMessage  string `json:"errorMessage"`
}

func (c *InternalGatewayController) interruptRun(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalInterruptRunRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) {
		failValidation(w, r, "中断参数无效")
		return
	}
	execution, err := c.repository.GetAgentRunExecution(r.Context(), request.RunID)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	code := strings.TrimSpace(request.ErrorCode)
	if code == "" {
		code = "AGENT_RUN_INTERRUPTED"
	}
	message := strings.TrimSpace(request.ErrorMessage)
	if message == "" {
		message = "Agent 运行已中断"
	}
	err = c.repository.InterruptAgentRun(
		r.Context(),
		core.InterruptRunRecord{
			RunID:           request.RunID,
			AssistantPartID: execution.AssistantPartID,
			AssistantText:   request.AssistantText,
			ReasoningPartID: execution.ReasoningPartID,
			ReasoningText:   request.ReasoningText,
			AgentError: domain.NewError(
				code,
				"server",
				message,
				false,
			),
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (c *InternalGatewayController) recoverInterrupted(
	w http.ResponseWriter,
	r *http.Request,
) {
	count, err := c.repository.RecoverInterruptedAgentRuns(r.Context())
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]int{"recovered": count})
}

type internalCreateModelStepRequest struct {
	RunID string `json:"runId"`
}

func (c *InternalGatewayController) createModelStep(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCreateModelStepRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) {
		failValidation(w, r, "模型步骤参数无效")
		return
	}
	step, err := c.repository.CreateAgentModelStep(
		r.Context(),
		core.CreateAgentModelStepRecord{RunID: request.RunID},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{
		"id":         step.ID,
		"runId":      step.RunID,
		"stepNumber": step.Index,
	})
}

type internalCompleteModelStepRequest struct {
	RunID           string          `json:"runId"`
	StepID          string          `json:"stepId"`
	Status          string          `json:"status"`
	Text            string          `json:"text"`
	ErrorCode       string          `json:"errorCode"`
	ContextSnapshot json.RawMessage `json:"contextSnapshot"`
}

func (c *InternalGatewayController) completeModelStep(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCompleteModelStepRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) ||
		!validAgentIdentifier(request.StepID) ||
		!validOptionalContextSnapshot(request.ContextSnapshot) {
		failValidation(w, r, "模型步骤参数无效")
		return
	}
	if err := c.repository.CompleteAgentModelStep(
		r.Context(),
		core.CompleteAgentModelStepRecord{
			RunID:           request.RunID,
			StepID:          request.StepID,
			Status:          request.Status,
			Text:            request.Text,
			ErrorCode:       request.ErrorCode,
			ContextSnapshot: request.ContextSnapshot,
		},
	); err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validOptionalContextSnapshot(raw json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return true
	}
	var object map[string]json.RawMessage
	return json.Unmarshal([]byte(trimmed), &object) == nil && object != nil
}

type internalCreateToolCallRequest struct {
	InvocationID   string          `json:"invocationId"`
	RunID          string          `json:"runId"`
	ParentStepID   string          `json:"parentStepId"`
	ProviderCallID string          `json:"providerCallId"`
	ToolName       string          `json:"toolName"`
	ToolVersion    string          `json:"toolVersion"`
	SkillName      string          `json:"skillName"`
	SkillVersion   string          `json:"skillVersion"`
	Arguments      json.RawMessage `json:"arguments"`
}

func (c *InternalGatewayController) createToolCall(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCreateToolCallRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.InvocationID) ||
		!validAgentIdentifier(request.RunID) ||
		!validAgentIdentifier(request.ParentStepID) ||
		!validAgentIdentifier(request.ProviderCallID) ||
		strings.TrimSpace(request.ToolName) == "" {
		failValidation(w, r, "工具调用参数无效")
		return
	}
	if len(request.Arguments) == 0 {
		request.Arguments = json.RawMessage(`{}`)
	}
	step, err := c.repository.CreateAgentToolCall(
		r.Context(),
		core.BeginAgentToolCallRecord{
			InvocationID:   request.InvocationID,
			RunID:          request.RunID,
			ParentStepID:   request.ParentStepID,
			ProviderCallID: request.ProviderCallID,
			ToolName:       request.ToolName,
			ToolVersion:    request.ToolVersion,
			SkillName:      request.SkillName,
			SkillVersion:   request.SkillVersion,
			Arguments:      request.Arguments,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{
		"stepId": step.ID,
		"runId":  step.RunID,
	})
}

type internalAgentToolResult struct {
	Type   string          `json:"type"`
	Output json.RawMessage `json:"output"`
	Error  *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

type internalCompleteToolCallRequest struct {
	RunID        string                  `json:"runId"`
	StepID       string                  `json:"stepId"`
	Status       string                  `json:"status"`
	Result       internalAgentToolResult `json:"result"`
	EncodedBytes int                     `json:"encodedBytes"`
}

func (c *InternalGatewayController) completeToolCall(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCompleteToolCallRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.RunID) ||
		!validAgentIdentifier(request.StepID) ||
		!validTerminalToolStatus(request.Status) {
		failValidation(w, r, "工具结果参数无效")
		return
	}
	result := core.ToolResult{EncodedBytes: request.EncodedBytes}
	switch request.Result.Type {
	case "result":
		var output any = map[string]any{}
		if len(request.Result.Output) > 0 {
			if err := json.Unmarshal(request.Result.Output, &output); err != nil {
				failValidation(w, r, "工具结果正文无效")
				return
			}
		}
		result.Content = []core.ToolResultContent{{Type: "json", JSON: output}}
	case "error":
		if request.Result.Error == nil ||
			strings.TrimSpace(request.Result.Error.Code) == "" {
			failValidation(w, r, "工具错误结果无效")
			return
		}
		result.IsError = true
		result.Error = &core.ToolError{
			Code:      request.Result.Error.Code,
			Kind:      "tool",
			Message:   request.Result.Error.Message,
			Retryable: false,
		}
	default:
		failValidation(w, r, "工具结果类型无效")
		return
	}
	if err := c.repository.CompleteAgentToolCall(
		r.Context(),
		core.CompleteAgentToolCallRecord{
			RunID:        request.RunID,
			StepID:       request.StepID,
			Status:       request.Status,
			Result:       result,
			EncodedBytes: request.EncodedBytes,
		},
	); err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type internalWriteMemoryRequest struct {
	SessionID string `json:"sessionId"`
	RunID     string `json:"runId"`
	Kind      string `json:"kind"`
	Key       string `json:"key"`
	Content   string `json:"content"`
}

func (c *InternalGatewayController) writeMemory(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalWriteMemoryRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.SessionID) ||
		(request.RunID != "" && !validAgentIdentifier(request.RunID)) {
		failValidation(w, r, "记忆参数无效")
		return
	}
	kind, ok := parseMemoryKind(request.Kind)
	if !ok {
		failValidation(w, r, "记忆类型无效")
		return
	}
	content := strings.TrimSpace(request.Content)
	contentLength := utf8.RuneCountInString(content)
	if contentLength < 1 || contentLength > 2_000 {
		failValidation(w, r, "记忆内容长度必须为 1 到 2000 个字符")
		return
	}
	key := strings.TrimSpace(request.Key)
	if utf8.RuneCountInString(key) > 64 {
		failValidation(w, r, "记忆键长度不能超过 64 个字符")
		return
	}
	memory, err := c.repository.WriteAgentMemory(
		r.Context(),
		core.WriteAgentMemoryRecord{
			SessionID: request.SessionID,
			RunID:     request.RunID,
			Kind:      kind,
			Key:       key,
			Content:   content,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, memory)
}

type internalSearchMemoriesRequest struct {
	SessionID string `json:"sessionId"`
	Query     string `json:"query"`
	Kind      string `json:"kind"`
	Limit     int    `json:"limit"`
}

func (c *InternalGatewayController) searchMemories(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalSearchMemoriesRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.SessionID) {
		failValidation(w, r, "记忆检索参数无效")
		return
	}
	query := strings.TrimSpace(request.Query)
	queryLength := utf8.RuneCountInString(query)
	if queryLength < 1 || queryLength > 500 {
		failValidation(w, r, "记忆检索关键词长度必须为 1 到 500 个字符")
		return
	}
	kind := domain.MemoryKind("")
	if strings.TrimSpace(request.Kind) != "" {
		parsed, ok := parseMemoryKind(request.Kind)
		if !ok {
			failValidation(w, r, "记忆类型无效")
			return
		}
		kind = parsed
	}
	limit, ok := normalizeMemoryLimit(request.Limit, 5, 20)
	if !ok {
		failValidation(w, r, "记忆检索数量无效")
		return
	}
	memories, err := c.repository.SearchAgentMemories(
		r.Context(),
		core.SearchAgentMemoriesRecord{
			SessionID: request.SessionID,
			Query:     query,
			Kind:      kind,
			Limit:     limit,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"items": memories})
}

type internalDeleteMemoryRequest struct {
	SessionID string `json:"sessionId"`
	ID        string `json:"id"`
}

func (c *InternalGatewayController) deleteMemory(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalDeleteMemoryRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.SessionID) ||
		!validAgentIdentifier(request.ID) {
		failValidation(w, r, "删除记忆参数无效")
		return
	}
	if err := c.repository.DeleteAgentMemory(
		r.Context(),
		core.DeleteAgentMemoryRecord{
			SessionID: request.SessionID,
			ID:        request.ID,
		},
	); err != nil {
		c.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (c *InternalGatewayController) listMemories(
	w http.ResponseWriter,
	r *http.Request,
) {
	sessionID := strings.TrimSpace(r.URL.Query().Get("sessionId"))
	if !validAgentIdentifier(sessionID) {
		failValidation(w, r, "会话标识无效")
		return
	}
	limit := 8
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 || parsed > 50 {
			failValidation(w, r, "记忆数量无效")
			return
		}
		limit = parsed
	}
	memories, err := c.repository.ListAgentMemories(
		r.Context(),
		core.ListAgentMemoriesRecord{
			SessionID: sessionID,
			Limit:     limit,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"items": memories})
}

func parseMemoryKind(raw string) (domain.MemoryKind, bool) {
	kind := domain.MemoryKind(strings.TrimSpace(raw))
	switch kind {
	case domain.MemoryPreference,
		domain.MemoryFact,
		domain.MemoryProfile,
		domain.MemoryBehavior,
		domain.MemoryExperience:
		return kind, true
	}
	return "", false
}

func normalizeMemoryLimit(value int, fallback int, maximum int) (int, bool) {
	if value == 0 {
		return fallback, true
	}
	if value < 1 || value > maximum {
		return 0, false
	}
	return value, true
}

func (c *InternalGatewayController) fail(
	w http.ResponseWriter,
	r *http.Request,
	err error,
) {
	if errors.Is(err, core.ErrRunNotFound) &&
		!errors.Is(err, core.ErrSessionNotFound) {
		writeAgentServiceError(w, r, err, c.logger)
		return
	}
	writeAgentServiceError(w, r, err, c.logger)
}
