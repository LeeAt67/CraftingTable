package access

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

type internalProposeActionRequest struct {
	SessionID        string             `json:"sessionId"`
	RunID            string             `json:"runId,omitempty"`
	TaskID           string             `json:"taskId,omitempty"`
	ToolInvocationID string             `json:"toolInvocationId,omitempty"`
	IdempotencyKey   string             `json:"idempotencyKey"`
	Input            domain.ActionInput `json:"input"`
}

func (c *InternalGatewayController) proposeAction(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalProposeActionRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.SessionID) ||
		!validAgentIdentifier(request.IdempotencyKey) ||
		(request.RunID != "" && !validAgentIdentifier(request.RunID)) ||
		(request.TaskID != "" && !validAgentIdentifier(request.TaskID)) ||
		(request.ToolInvocationID != "" &&
			!validAgentIdentifier(request.ToolInvocationID)) {
		failValidation(w, r, "动作提案参数无效")
		return
	}
	action, err := c.repository.ProposeAgentAction(
		r.Context(),
		core.ProposeAgentActionRecord{
			SessionID:        request.SessionID,
			RunID:            request.RunID,
			TaskID:           request.TaskID,
			ToolInvocationID: request.ToolInvocationID,
			IdempotencyKey:   request.IdempotencyKey,
			Input:            request.Input,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"action": action})
}

func (c *InternalGatewayController) listActions(
	w http.ResponseWriter,
	r *http.Request,
) {
	query := r.URL.Query()
	taskID := strings.TrimSpace(query.Get("taskId"))
	sessionID := strings.TrimSpace(query.Get("sessionId"))
	if (taskID != "" && !validAgentIdentifier(taskID)) ||
		(sessionID != "" && !validAgentIdentifier(sessionID)) {
		failValidation(w, r, "动作列表筛选参数无效")
		return
	}
	status := domain.ActionStatus("")
	if rawStatus := strings.TrimSpace(query.Get("status")); rawStatus != "" {
		status = domain.ActionStatus(rawStatus)
		if !domain.ValidActionStatus(status) {
			failValidation(w, r, "动作状态无效")
			return
		}
	}
	limit := 100
	if rawLimit := strings.TrimSpace(query.Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 || parsed > 500 {
			failValidation(w, r, "动作数量无效")
			return
		}
		limit = parsed
	}
	actions, err := c.repository.ListAgentActions(
		r.Context(),
		core.AgentActionListFilter{
			TaskID:    taskID,
			SessionID: sessionID,
			Status:    status,
			Limit:     limit,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"items": actions})
}

func (c *InternalGatewayController) getAction(
	w http.ResponseWriter,
	r *http.Request,
) {
	actionID := strings.TrimSpace(r.URL.Query().Get("actionId"))
	if !validAgentIdentifier(actionID) {
		failValidation(w, r, "动作标识无效")
		return
	}
	action, err := c.repository.GetAgentAction(r.Context(), actionID)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"action": action})
}

type internalDecideActionRequest struct {
	ActionID string `json:"actionId"`
	Decision string `json:"decision"`
}

func (c *InternalGatewayController) decideAction(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalDecideActionRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.ActionID) {
		failValidation(w, r, "动作决策参数无效")
		return
	}
	decision := domain.ActionDecision(strings.TrimSpace(request.Decision))
	if decision != domain.ActionDecisionApprove &&
		decision != domain.ActionDecisionReject {
		failValidation(w, r, "动作决策必须为 approve 或 reject")
		return
	}
	action, err := c.repository.DecideAgentAction(
		r.Context(),
		core.DecideAgentActionRecord{
			ActionID: request.ActionID,
			Decision: decision,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"action": action})
}

type internalUndoActionRequest struct {
	ActionID string `json:"actionId"`
}

func (c *InternalGatewayController) undoAction(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalUndoActionRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.ActionID) {
		failValidation(w, r, "动作撤销参数无效")
		return
	}
	action, err := c.repository.UndoAgentAction(r.Context(), request.ActionID)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"action": action})
}
