package access

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

type internalCreateTaskRequest struct {
	Title string `json:"title"`
	Goal  string `json:"goal"`
}

type internalTaskSourceSelection struct {
	Text string `json:"text"`
}

type internalTaskSourceRequest struct {
	Type      string                       `json:"type"`
	ID        string                       `json:"id"`
	Date      string                       `json:"date,omitempty"`
	Timezone  string                       `json:"timezone,omitempty"`
	Selection *internalTaskSourceSelection `json:"selection,omitempty"`
}

type internalCreateTaskFromSourceRequest struct {
	ClientRequestID string                    `json:"clientRequestId"`
	Source          internalTaskSourceRequest `json:"source"`
	Instruction     string                    `json:"instruction"`
}

func (c *InternalGatewayController) createTask(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCreateTaskRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil {
		failValidation(w, r, "任务参数无效")
		return
	}
	task, err := c.repository.CreateAgentTask(
		r.Context(),
		core.CreateTaskRecord{
			Title: request.Title,
			Goal:  request.Goal,
			Source: domain.TaskSource{
				Type: domain.TaskSourceManual,
			},
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"task": task})
}

func (c *InternalGatewayController) createTaskFromSource(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCreateTaskFromSourceRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.ClientRequestID) ||
		!validAgentIdentifier(request.Source.ID) {
		failValidation(w, r, "任务来源参数无效")
		return
	}
	sourceType := domain.TaskSourceType(strings.TrimSpace(request.Source.Type))
	if sourceType != domain.TaskSourceTodayItem &&
		sourceType != domain.TaskSourceDoc {
		failValidation(w, r, "任务来源类型无效")
		return
	}
	selectionText := ""
	if request.Source.Selection != nil {
		selectionText = request.Source.Selection.Text
	}
	hash, err := requestHash(request)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	task, session, err := c.repository.CreateAgentTaskFromSource(
		r.Context(),
		core.CreateTaskFromSourceRecord{
			Source: core.TaskSourceInput{
				Type:          sourceType,
				ID:            request.Source.ID,
				Date:          request.Source.Date,
				Timezone:      request.Source.Timezone,
				SelectionText: selectionText,
			},
			Instruction:     request.Instruction,
			ClientRequestID: request.ClientRequestID,
			RequestHash:     hash,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{
		"task":    task,
		"session": session,
	})
}

func (c *InternalGatewayController) listTasks(
	w http.ResponseWriter,
	r *http.Request,
) {
	status := domain.TaskStatus("")
	if rawStatus := strings.TrimSpace(r.URL.Query().Get("status")); rawStatus != "" {
		parsed, ok := domain.ParseTaskStatus(rawStatus)
		if !ok {
			failValidation(w, r, "任务状态无效")
			return
		}
		status = parsed
	}
	limit := 50
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 || parsed > 200 {
			failValidation(w, r, "任务数量无效")
			return
		}
		limit = parsed
	}
	tasks, err := c.repository.ListAgentTasks(
		r.Context(),
		core.TaskListFilter{Status: status, Limit: limit},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"items": tasks})
}

func (c *InternalGatewayController) getTask(
	w http.ResponseWriter,
	r *http.Request,
) {
	taskID := strings.TrimSpace(r.URL.Query().Get("taskId"))
	if !validAgentIdentifier(taskID) {
		failValidation(w, r, "任务标识无效")
		return
	}
	detail, err := c.repository.GetAgentTask(r.Context(), taskID)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{
		"task":     detail.Task,
		"sessions": detail.Sessions,
		"events":   detail.Events,
		"actions":  detail.Actions,
	})
}

type internalUpdateTaskRequest struct {
	TaskID          string  `json:"taskId"`
	Title           *string `json:"title,omitempty"`
	ProgressSummary *string `json:"progressSummary,omitempty"`
	Status          *string `json:"status,omitempty"`
}

func (c *InternalGatewayController) updateTask(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalUpdateTaskRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.TaskID) {
		failValidation(w, r, "任务更新参数无效")
		return
	}
	var status *domain.TaskStatus
	if request.Status != nil {
		parsed, ok := domain.ParseTaskStatus(*request.Status)
		if !ok || (parsed != domain.TaskOpen &&
			parsed != domain.TaskCompleted &&
			parsed != domain.TaskCancelled &&
			parsed != domain.TaskArchived) {
			failValidation(w, r, "任务状态不能直接设置")
			return
		}
		status = &parsed
	}
	task, err := c.repository.UpdateAgentTask(
		r.Context(),
		core.UpdateTaskRecord{
			TaskID:          request.TaskID,
			Title:           request.Title,
			ProgressSummary: request.ProgressSummary,
			Status:          status,
		},
	)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{"task": task})
}

type internalCreateTaskSessionRequest struct {
	TaskID          string `json:"taskId"`
	ClientRequestID string `json:"clientRequestId"`
}

func (c *InternalGatewayController) createTaskSession(
	w http.ResponseWriter,
	r *http.Request,
) {
	var request internalCreateTaskSessionRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil ||
		!validAgentIdentifier(request.TaskID) ||
		!validAgentIdentifier(request.ClientRequestID) {
		failValidation(w, r, "任务会话参数无效")
		return
	}
	hash, err := requestHash(request)
	if err != nil {
		c.fail(w, r, err)
		return
	}
	task, session, err := c.repository.CreateAgentTaskSession(
		r.Context(),
		core.CreateTaskSessionRecord{
			TaskID:          request.TaskID,
			ClientRequestID: request.ClientRequestID,
			RequestHash:     hash,
		},
	)
	if err != nil {
		if errors.Is(err, core.ErrTaskNotFound) {
			c.fail(w, r, err)
			return
		}
		c.fail(w, r, err)
		return
	}
	httpapi.OK(w, http.StatusOK, map[string]any{
		"task":    task,
		"session": session,
	})
}
