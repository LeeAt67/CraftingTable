package access

import (
	"net/http"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/today"
)

type actionFixture struct {
	gateway *gatewayFixture
	taskID  string
	session domain.Session
}

func newActionFixture(t *testing.T) actionFixture {
	t.Helper()
	gateway := newGatewayFixture(t)
	var created gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	if status := gateway.request(
		http.MethodPost,
		"/internal/agent/task/create",
		internalGatewayTestToken,
		map[string]any{"title": "整理待办", "goal": "处理事项"},
		&created,
	); status != http.StatusOK {
		t.Fatalf("create task status = %d", status)
	}
	var session gatewayResponse[struct {
		Session domain.Session `json:"session"`
	}]
	if status := gateway.request(
		http.MethodPost,
		"/internal/agent/task/session/create",
		internalGatewayTestToken,
		map[string]any{
			"taskId":          created.Data.Task.ID,
			"clientRequestId": "action-task-session",
		},
		&session,
	); status != http.StatusOK {
		t.Fatalf("create task session status = %d", status)
	}
	return actionFixture{
		gateway: gateway,
		taskID:  created.Data.Task.ID,
		session: session.Data.Session,
	}
}

func (f actionFixture) propose(
	t *testing.T,
	key string,
	input map[string]any,
) domain.Action {
	t.Helper()
	var response gatewayResponse[struct {
		Action domain.Action `json:"action"`
	}]
	status := f.gateway.request(
		http.MethodPost,
		"/internal/agent/action/propose",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":      f.session.ID,
			"taskId":         f.taskID,
			"idempotencyKey": key,
			"input":          input,
		},
		&response,
	)
	if status != http.StatusOK {
		t.Fatalf("propose status = %d", status)
	}
	return response.Data.Action
}

func TestInternalActionProposeDecideUndoEndpoints(t *testing.T) {
	fixture := newActionFixture(t)
	item, err := fixture.gateway.sqlite.CreateItem(
		fixture.gateway.ctx,
		today.CreateItemInput{Title: "旧标题"},
	)
	if err != nil {
		t.Fatal(err)
	}
	action := fixture.propose(t, "run-1:call-1", map[string]any{
		"actionKind": "today.update_item",
		"targetId":   item.ID,
		"reason":     "让标题更准确",
		"title":      "新标题",
	})
	if action.ID == "" || action.Status != domain.ActionPending ||
		action.TaskID == nil || *action.TaskID != fixture.taskID ||
		action.RiskLevel != domain.ActionRiskMedium {
		t.Fatalf("proposed action = %#v", action)
	}
	stored, err := fixture.gateway.sqlite.GetItem(
		fixture.gateway.ctx,
		item.ID,
	)
	if err != nil || stored.Title != "旧标题" {
		t.Fatalf("item after propose = %#v, %v", stored, err)
	}

	replayed := fixture.propose(t, "run-1:call-1", map[string]any{
		"actionKind": "today.delete_item",
		"targetId":   item.ID,
		"reason":     "重复调用应返回原动作",
	})
	if replayed.ID != action.ID || replayed.Kind != action.Kind {
		t.Fatalf("replayed action = %#v", replayed)
	}

	var list gatewayResponse[struct {
		Items []domain.Action `json:"items"`
	}]
	status := fixture.gateway.request(
		http.MethodGet,
		"/internal/agent/action/list?taskId="+fixture.taskID+"&status=pending",
		internalGatewayTestToken,
		nil,
		&list,
	)
	if status != http.StatusOK || len(list.Data.Items) != 1 ||
		list.Data.Items[0].ID != action.ID {
		t.Fatalf("list status=%d items=%#v", status, list.Data.Items)
	}

	var fetched gatewayResponse[struct {
		Action domain.Action `json:"action"`
	}]
	status = fixture.gateway.request(
		http.MethodGet,
		"/internal/agent/action/get?actionId="+action.ID,
		internalGatewayTestToken,
		nil,
		&fetched,
	)
	if status != http.StatusOK || fetched.Data.Action.ID != action.ID {
		t.Fatalf("get status=%d action=%#v", status, fetched.Data.Action)
	}

	var decided gatewayResponse[struct {
		Action domain.Action `json:"action"`
	}]
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/decide",
		internalGatewayTestToken,
		map[string]any{"actionId": action.ID, "decision": "approve"},
		&decided,
	)
	if status != http.StatusOK ||
		decided.Data.Action.Status != domain.ActionExecuted ||
		decided.Data.Action.Result == nil ||
		decided.Data.Action.ExecutedAt == nil {
		t.Fatalf("decide status=%d action=%#v", status, decided.Data.Action)
	}
	updated, err := fixture.gateway.sqlite.GetItem(
		fixture.gateway.ctx,
		item.ID,
	)
	if err != nil || updated.Title != "新标题" {
		t.Fatalf("item after approve = %#v, %v", updated, err)
	}

	var undone gatewayResponse[struct {
		Action domain.Action `json:"action"`
	}]
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/undo",
		internalGatewayTestToken,
		map[string]any{"actionId": action.ID},
		&undone,
	)
	if status != http.StatusOK ||
		undone.Data.Action.Status != domain.ActionUndone {
		t.Fatalf("undo status=%d action=%#v", status, undone.Data.Action)
	}
	restored, err := fixture.gateway.sqlite.GetItem(
		fixture.gateway.ctx,
		item.ID,
	)
	if err != nil || restored.Title != "旧标题" {
		t.Fatalf("item after undo = %#v, %v", restored, err)
	}

	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/undo",
		internalGatewayTestToken,
		map[string]any{"actionId": action.ID},
		&undone,
	)
	if status != http.StatusOK ||
		undone.Data.Action.Status != domain.ActionUndone {
		t.Fatalf("idempotent undo status=%d action=%#v", status, undone.Data.Action)
	}
}

func TestInternalActionErrorsRejectConflictAndCancel(t *testing.T) {
	fixture := newActionFixture(t)
	item, err := fixture.gateway.sqlite.CreateItem(
		fixture.gateway.ctx,
		today.CreateItemInput{Title: "原标题"},
	)
	if err != nil {
		t.Fatal(err)
	}

	var proposed gatewayResponse[struct {
		Action domain.Action `json:"action"`
	}]
	status := fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/propose",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":      fixture.session.ID,
			"taskId":         "another-task",
			"idempotencyKey": "ownership-key",
			"input": map[string]any{
				"actionKind": "today.update_item",
				"targetId":   item.ID,
				"reason":     "越权任务",
				"title":      "不允许",
			},
		},
		&gatewayErrorResponse{},
	)
	if status != http.StatusForbidden {
		t.Fatalf("ownership status = %d, want 403", status)
	}

	var conflictError gatewayErrorResponse
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/propose",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":      fixture.session.ID,
			"taskId":         fixture.taskID,
			"idempotencyKey": "stale-key",
			"input": map[string]any{
				"actionKind":        "today.update_item",
				"targetId":          item.ID,
				"expectedUpdatedAt": "2000-01-01T00:00:00.000Z",
				"reason":            "过期版本",
				"title":             "不允许",
			},
		},
		&conflictError,
	)
	if status != http.StatusConflict ||
		conflictError.Error.Code != "AGENT_ACTION_VERSION_CONFLICT" {
		t.Fatalf("stale propose status=%d error=%#v", status, conflictError.Error)
	}

	action := fixture.propose(t, "conflict-key", map[string]any{
		"actionKind": "today.update_item",
		"targetId":   item.ID,
		"reason":     "改标题",
		"title":      "提议标题",
	})
	manual := "用户已改"
	if _, err := fixture.gateway.sqlite.UpdateItem(
		fixture.gateway.ctx,
		today.UpdateItemInput{ID: item.ID, Title: &manual},
	); err != nil {
		t.Fatal(err)
	}
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/decide",
		internalGatewayTestToken,
		map[string]any{"actionId": action.ID, "decision": "approve"},
		&proposed,
	)
	if status != http.StatusOK ||
		proposed.Data.Action.Status != domain.ActionConflict {
		t.Fatalf("conflict decide status=%d action=%#v", status, proposed.Data.Action)
	}

	rejectAction := fixture.propose(t, "reject-key", map[string]any{
		"actionKind": "today.update_item",
		"targetId":   item.ID,
		"reason":     "改标题",
		"title":      "准备拒绝",
	})
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/decide",
		internalGatewayTestToken,
		map[string]any{"actionId": rejectAction.ID, "decision": "reject"},
		&proposed,
	)
	if status != http.StatusOK ||
		proposed.Data.Action.Status != domain.ActionRejected {
		t.Fatalf("reject status=%d action=%#v", status, proposed.Data.Action)
	}
	var notUndoable gatewayErrorResponse
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/action/undo",
		internalGatewayTestToken,
		map[string]any{"actionId": rejectAction.ID},
		&notUndoable,
	)
	if status != http.StatusConflict ||
		notUndoable.Error.Code != "AGENT_ACTION_NOT_UNDOABLE" {
		t.Fatalf("rejected undo status=%d error=%#v", status, notUndoable.Error)
	}

	pending := fixture.propose(t, "cancel-key", map[string]any{
		"actionKind": "today.complete_item",
		"targetId":   item.ID,
		"reason":     "完成事项",
	})
	status = fixture.gateway.request(
		http.MethodPost,
		"/internal/agent/task/update",
		internalGatewayTestToken,
		map[string]any{"taskId": fixture.taskID, "status": "cancelled"},
		&proposed,
	)
	if status != http.StatusOK {
		t.Fatalf("cancel task status = %d", status)
	}
	var cancelledResponse gatewayResponse[struct {
		Action domain.Action `json:"action"`
	}]
	status = fixture.gateway.request(
		http.MethodGet,
		"/internal/agent/action/get?actionId="+pending.ID,
		internalGatewayTestToken,
		nil,
		&cancelledResponse,
	)
	if status != http.StatusOK ||
		cancelledResponse.Data.Action.Status != domain.ActionCancelled {
		t.Fatalf(
			"cancelled action status=%d action=%#v",
			status,
			cancelledResponse.Data.Action,
		)
	}

	var detail gatewayResponse[struct {
		Actions []domain.Action `json:"actions"`
	}]
	status = fixture.gateway.request(
		http.MethodGet,
		"/internal/agent/task/get?taskId="+fixture.taskID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK || len(detail.Data.Actions) != 3 {
		t.Fatalf("task detail status=%d actions=%#v", status, detail.Data.Actions)
	}
}
