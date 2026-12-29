package access

import (
	"net/http"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/today"
)

func TestInternalTaskEndpoints(t *testing.T) {
	fixture := newGatewayFixture(t)

	var created gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/task/create",
		internalGatewayTestToken,
		map[string]any{"title": "准备评审", "goal": "整理材料"},
		&created,
	)
	if status != http.StatusOK {
		t.Fatalf("create status = %d", status)
	}
	task := created.Data.Task
	if task.ID == "" || task.Status != domain.TaskOpen {
		t.Fatalf("created task = %#v", task)
	}

	var list gatewayResponse[struct {
		Items []domain.Task `json:"items"`
	}]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/task/list?status=open&limit=10",
		internalGatewayTestToken,
		nil,
		&list,
	)
	if status != http.StatusOK || len(list.Data.Items) != 1 {
		t.Fatalf("list status=%d items=%#v", status, list.Data.Items)
	}

	var updated gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/update",
		internalGatewayTestToken,
		map[string]any{
			"taskId":          task.ID,
			"progressSummary": "已完成第一步",
			"status":          "completed",
		},
		&updated,
	)
	if status != http.StatusOK ||
		updated.Data.Task.Status != domain.TaskCompleted ||
		updated.Data.Task.ProgressSummary != "已完成第一步" {
		t.Fatalf("update status=%d task=%#v", status, updated.Data.Task)
	}

	var detail gatewayResponse[struct {
		Task     domain.Task        `json:"task"`
		Sessions []domain.Session   `json:"sessions"`
		Events   []domain.TaskEvent `json:"events"`
		Actions  []any              `json:"actions"`
	}]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/task/get?taskId="+task.ID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK ||
		detail.Data.Task.ID != task.ID ||
		detail.Data.Actions == nil ||
		len(detail.Data.Events) < 2 {
		t.Fatalf("detail status=%d data=%#v", status, detail.Data)
	}
}

func TestInternalTaskSessionAndRunBinding(t *testing.T) {
	fixture := newGatewayFixture(t)
	var created gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	fixture.request(
		http.MethodPost,
		"/internal/agent/task/create",
		internalGatewayTestToken,
		map[string]any{"title": "任务", "goal": "目标"},
		&created,
	)
	taskID := created.Data.Task.ID

	var sessionCreated gatewayResponse[struct {
		Task    domain.Task    `json:"task"`
		Session domain.Session `json:"session"`
	}]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/task/session/create",
		internalGatewayTestToken,
		map[string]any{
			"taskId":          taskID,
			"clientRequestId": "task-session-request",
		},
		&sessionCreated,
	)
	if status != http.StatusOK ||
		sessionCreated.Data.Session.TaskID == nil ||
		*sessionCreated.Data.Session.TaskID != taskID {
		t.Fatalf("session create status=%d data=%#v", status, sessionCreated.Data)
	}

	var replay gatewayResponse[struct {
		Session domain.Session `json:"session"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/session/create",
		internalGatewayTestToken,
		map[string]any{
			"taskId":          taskID,
			"clientRequestId": "task-session-request",
		},
		&replay,
	)
	if status != http.StatusOK ||
		replay.Data.Session.ID != sessionCreated.Data.Session.ID {
		t.Fatalf("idempotent replay status=%d data=%#v", status, replay.Data)
	}

	var secondTask gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	fixture.request(
		http.MethodPost,
		"/internal/agent/task/create",
		internalGatewayTestToken,
		map[string]any{"title": "第二个任务", "goal": "目标"},
		&secondTask,
	)
	var conflict gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/session/create",
		internalGatewayTestToken,
		map[string]any{
			"taskId":          secondTask.Data.Task.ID,
			"clientRequestId": "task-session-request",
		},
		&conflict,
	)
	if status != http.StatusConflict {
		t.Fatalf("session request conflict status = %d, want 409", status)
	}

	var runCreated gatewayResponse[gatewayCreateRunResult]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       sessionCreated.Data.Session.ID,
			"clientRequestId": "task-run-request",
			"userMessage": map[string]any{
				"id":   "task-user-message",
				"text": "开始",
			},
		},
		&runCreated,
	)
	if status != http.StatusOK {
		t.Fatalf("run create status = %d", status)
	}
	var detail gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/task/get?taskId="+taskID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK || detail.Data.Task.Status != domain.TaskInProgress {
		t.Fatalf("task after run status=%d task=%#v", status, detail.Data.Task)
	}
}

func TestInternalTaskFromSourceEndpoints(t *testing.T) {
	fixture := newGatewayFixture(t)
	item, err := fixture.sqlite.CreateItem(fixture.ctx, today.CreateItemInput{
		Title: "准备周会",
	})
	if err != nil {
		t.Fatalf("create today item: %v", err)
	}
	var created gatewayResponse[struct {
		Task    domain.Task    `json:"task"`
		Session domain.Session `json:"session"`
	}]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/task/create-from-source",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "from-source-1",
			"source": map[string]any{
				"type":     "today_item",
				"id":       item.ID,
				"date":     "2026-12-29",
				"timezone": "Asia/Shanghai",
			},
			"instruction": "帮我拆解并安排到明天",
		},
		&created,
	)
	if status != http.StatusOK {
		t.Fatalf("create from source status = %d", status)
	}
	if created.Data.Task.Title != "准备周会" ||
		created.Data.Task.Goal != "帮我拆解并安排到明天" ||
		created.Data.Task.Source.ID == nil ||
		*created.Data.Task.Source.ID != item.ID ||
		created.Data.Task.PrimarySessionID == nil ||
		*created.Data.Task.PrimarySessionID != created.Data.Session.ID ||
		created.Data.Session.TaskID == nil ||
		*created.Data.Session.TaskID != created.Data.Task.ID {
		t.Fatalf("created = %#v", created.Data)
	}

	var replay gatewayResponse[struct {
		Task    domain.Task    `json:"task"`
		Session domain.Session `json:"session"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/create-from-source",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "from-source-1",
			"source": map[string]any{
				"type":     "today_item",
				"id":       item.ID,
				"date":     "2026-12-29",
				"timezone": "Asia/Shanghai",
			},
			"instruction": "帮我拆解并安排到明天",
		},
		&replay,
	)
	if status != http.StatusOK ||
		replay.Data.Task.ID != created.Data.Task.ID ||
		replay.Data.Session.ID != created.Data.Session.ID {
		t.Fatalf("replay status=%d data=%#v", status, replay.Data)
	}

	doc, err := fixture.sqlite.CreateNode(fixture.ctx, docs.CreateNodeInput{
		Kind:  docs.NodeKindDocument,
		Title: "评审文档",
	})
	if err != nil {
		t.Fatalf("create doc: %v", err)
	}
	if _, err := fixture.sqlite.SaveContent(fixture.ctx, docs.SaveContentInput{
		ID:      doc.ID,
		Content: "正文内容",
	}); err != nil {
		t.Fatalf("save doc content: %v", err)
	}
	var docCreated gatewayResponse[struct {
		Task    domain.Task    `json:"task"`
		Session domain.Session `json:"session"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/create-from-source",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "from-source-doc",
			"source": map[string]any{
				"type": "doc",
				"id":   doc.ID,
				"selection": map[string]any{
					"text": "选中的内容",
				},
			},
			"instruction": "把这段整理成行动项",
		},
		&docCreated,
	)
	if status != http.StatusOK ||
		docCreated.Data.Task.Source.Type != domain.TaskSourceDoc ||
		docCreated.Data.Task.Source.Excerpt != "选中的内容" {
		t.Fatalf("doc source status=%d data=%#v", status, docCreated.Data)
	}

	var missing gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/create-from-source",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "from-source-missing",
			"source": map[string]any{
				"type": "today_item",
				"id":   "missing-item",
			},
		},
		&missing,
	)
	if status != http.StatusNotFound ||
		missing.Error.Code != "AGENT_TASK_SOURCE_NOT_FOUND" {
		t.Fatalf("missing source status=%d error=%#v", status, missing.Error)
	}

	folder, err := fixture.sqlite.CreateNode(fixture.ctx, docs.CreateNodeInput{
		Kind:  docs.NodeKindFolder,
		Title: "文件夹",
	})
	if err != nil {
		t.Fatalf("create folder: %v", err)
	}
	var invalid gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/create-from-source",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "from-source-folder",
			"source": map[string]any{
				"type": "doc",
				"id":   folder.ID,
			},
		},
		&invalid,
	)
	if status != http.StatusBadRequest ||
		invalid.Error.Code != "AGENT_TASK_SOURCE_INVALID" {
		t.Fatalf("folder source status=%d error=%#v", status, invalid.Error)
	}
}

func TestInternalTaskErrorsAndSessionCreateLookup(t *testing.T) {
	fixture := newGatewayFixture(t)

	var notFound gatewayErrorResponse
	status := fixture.request(
		http.MethodGet,
		"/internal/agent/task/get?taskId=missing",
		internalGatewayTestToken,
		nil,
		&notFound,
	)
	if status != http.StatusNotFound ||
		notFound.Error.Code != "AGENT_TASK_NOT_FOUND" {
		t.Fatalf("missing task status=%d error=%#v", status, notFound.Error)
	}

	var invalid gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/task/update",
		internalGatewayTestToken,
		map[string]any{"taskId": "missing", "status": "in_progress"},
		&invalid,
	)
	if status != http.StatusBadRequest {
		t.Fatalf("direct status update = %d, want 400", status)
	}

	var created gatewayResponse[struct {
		Task domain.Task `json:"task"`
	}]
	fixture.request(
		http.MethodPost,
		"/internal/agent/task/create",
		internalGatewayTestToken,
		map[string]any{"title": "任务", "goal": "目标"},
		&created,
	)
	var session gatewayResponse[struct {
		Session domain.Session `json:"session"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/session/create",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "session-create-with-task",
			"taskId":          created.Data.Task.ID,
		},
		&session,
	)
	if status != http.StatusOK ||
		session.Data.Session.TaskID == nil ||
		*session.Data.Session.TaskID != created.Data.Task.ID {
		t.Fatalf("session create status=%d session=%#v", status, session.Data.Session)
	}
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/session/create",
		internalGatewayTestToken,
		map[string]any{
			"clientRequestId": "session-create-missing-task",
			"taskId":          "missing",
		},
		&notFound,
	)
	if status != http.StatusNotFound {
		t.Fatalf("session create missing task status=%d, want 404", status)
	}
}
