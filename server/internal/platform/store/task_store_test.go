package store

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/today"
)

func openTaskStore(t *testing.T) (*SQLiteStore, context.Context) {
	t.Helper()
	ctx := context.Background()
	sqlite, err := OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "task-store.sqlite"),
	)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() {
		if err := sqlite.Close(); err != nil {
			t.Errorf("close sqlite: %v", err)
		}
	})
	return sqlite, ctx
}

func createTaskForTest(t *testing.T, sqlite *SQLiteStore, ctx context.Context) domain.Task {
	t.Helper()
	task, err := sqlite.CreateAgentTask(ctx, core.CreateTaskRecord{
		Title:  "准备评审",
		Goal:   "整理评审材料",
		Source: domain.TaskSource{Type: domain.TaskSourceManual},
	})
	if err != nil {
		t.Fatalf("create task: %v", err)
	}
	return task
}

func completeTaskForTest(
	t *testing.T,
	sqlite *SQLiteStore,
	ctx context.Context,
	task domain.Task,
) domain.RunExecution {
	t.Helper()
	session, err := sqlite.CreateAgentSession(ctx, core.CreateSessionRecord{
		ClientRequestID: "task-session-" + task.ID,
		RequestHash:     "task-session-" + task.ID + "-hash",
		TaskID:          task.ID,
	})
	if err != nil {
		t.Fatalf("create task session: %v", err)
	}
	execution, err := sqlite.CreateAgentSendRun(ctx, core.CreateSendRunRecord{
		SessionID:       session.ID,
		ClientRequestID: "task-run-" + task.ID,
		RequestHash:     "task-run-" + task.ID + "-hash",
		UserMessageID:   "task-user-" + task.ID,
		UserParts:       []string{"start"},
	})
	if err != nil {
		t.Fatalf("create task run: %v", err)
	}
	return execution
}

func TestAgentTaskCreatesWithEventAndValidatesSource(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	task := createTaskForTest(t, sqlite, ctx)
	if task.Status != domain.TaskOpen {
		t.Fatalf("status = %q, want open", task.Status)
	}
	detail, err := sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatalf("get task: %v", err)
	}
	if len(detail.Events) != 1 || detail.Events[0].Type != "task_created" {
		t.Fatalf("events = %#v", detail.Events)
	}
	if _, err := sqlite.CreateAgentTask(ctx, core.CreateTaskRecord{
		Title: "today task",
		Goal:  "goal",
		Source: domain.TaskSource{
			Type: domain.TaskSourceTodayItem,
			ID:   stringPtrForTest("item-1"),
		},
	}); !errors.Is(err, core.ErrTaskInvalid) {
		t.Fatalf("non-manual create error = %v, want ErrTaskInvalid", err)
	}
	if _, err := sqlite.CreateAgentTask(ctx, core.CreateTaskRecord{
		Title:  " ",
		Goal:   "goal",
		Source: domain.TaskSource{Type: domain.TaskSourceManual},
	}); !errors.Is(err, core.ErrTaskInvalid) {
		t.Fatalf("invalid create error = %v, want ErrTaskInvalid", err)
	}
}

func stringPtrForTest(value string) *string {
	return &value
}

func TestAgentTaskSessionRunLifecycleAndPlanSync(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	task := createTaskForTest(t, sqlite, ctx)
	execution := completeTaskForTest(t, sqlite, ctx, task)

	detail, err := sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatalf("get task: %v", err)
	}
	if detail.Task.Status != domain.TaskInProgress {
		t.Fatalf("status = %q, want in_progress", detail.Task.Status)
	}
	if len(detail.Sessions) != 1 || detail.Sessions[0].TaskID == nil ||
		*detail.Sessions[0].TaskID != task.ID {
		t.Fatalf("sessions = %#v", detail.Sessions)
	}
	if detail.Task.PrimarySessionID == nil ||
		*detail.Task.PrimarySessionID != detail.Sessions[0].ID {
		t.Fatalf("primarySessionId = %v", detail.Task.PrimarySessionID)
	}
	if execution.Run.TaskID == nil || *execution.Run.TaskID != task.ID {
		t.Fatalf("run taskId = %v", execution.Run.TaskID)
	}
	if err := sqlite.SaveAgentPlan(ctx, core.SaveAgentPlanRecord{
		RunID: execution.Run.ID,
		Plan: domain.AgentPlanSnapshot{
			PlanID:      "plan-1",
			Revision:    1,
			Explanation: "先确认范围",
			Steps: []domain.AgentPlanStep{
				{ID: "step-1", Title: "确认范围", Status: domain.PlanStepInProgress},
			},
		},
	}); err != nil {
		t.Fatalf("save plan: %v", err)
	}
	if err := sqlite.FinalizeAgentRun(ctx, core.FinalizeRunRecord{
		RunID:              execution.Run.ID,
		Status:             domain.RunCompleted,
		AssistantPartID:    execution.AssistantPartID,
		AssistantText:      "done",
		MessageStatus:      domain.MessageComplete,
		PartStatus:         domain.PartComplete,
		TerminalEventType:  "run.completed",
		CompletedEventType: "run.completed",
	}); err != nil {
		t.Fatalf("finalize run: %v", err)
	}

	detail, err = sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatalf("get task after run: %v", err)
	}
	if detail.Task.Status != domain.TaskOpen {
		t.Fatalf("status = %q, want open after run", detail.Task.Status)
	}
	if detail.Task.PlanRevision != 1 || detail.Task.Plan == nil ||
		detail.Task.Plan.PlanID != "plan-1" {
		t.Fatalf("task plan = %#v revision=%d", detail.Task.Plan, detail.Task.PlanRevision)
	}
	seen := map[string]int{}
	for _, event := range detail.Events {
		seen[event.Type]++
	}
	for _, eventType := range []string{
		"task_created",
		"run_started",
		"plan_updated",
		"run_finished",
	} {
		if seen[eventType] == 0 {
			t.Fatalf("missing task event %q in %#v", eventType, detail.Events)
		}
	}
}

func TestAgentTaskUserStatusTransitionsAndPendingActionPriority(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	task := createTaskForTest(t, sqlite, ctx)
	execution := completeTaskForTest(t, sqlite, ctx, task)
	session, err := sqlite.CreateAgentSession(ctx, core.CreateSessionRecord{
		ClientRequestID: "pending-action-session-" + task.ID,
		RequestHash:     "pending-action-session-" + task.ID + "-hash",
		TaskID:          task.ID,
	})
	if err != nil {
		t.Fatalf("create pending action session: %v", err)
	}

	if _, err := sqlite.db.ExecContext(ctx, `
		INSERT INTO agent_actions (
		  id, task_id, session_id, kind, input_json, preview_json, risk_level,
		  status, idempotency_key, created_at, updated_at
		) VALUES (
		  'action-1', ?, ?, 'today.update_item', '{}', '{}', 'medium',
		  'pending', 'action-fixture-key',
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		);
	`, task.ID, session.ID); err != nil {
		t.Fatalf("create pending action fixture: %v", err)
	}
	open := domain.TaskOpen
	updated, err := sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID: task.ID,
		Status: &open,
	})
	if err != nil {
		t.Fatalf("recompute waiting status: %v", err)
	}
	if updated.Status != domain.TaskWaitingForApproval {
		t.Fatalf(
			"status with pending action = %q, want waiting_for_approval",
			updated.Status,
		)
	}
	if _, err := sqlite.db.ExecContext(
		ctx,
		`UPDATE agent_actions SET status = 'rejected' WHERE id = 'action-1'`,
	); err != nil {
		t.Fatal(err)
	}

	completed := domain.TaskCompleted
	updated, err = sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID: task.ID,
		Status: &completed,
	})
	if err != nil || updated.Status != domain.TaskCompleted || updated.CompletedAt == nil {
		t.Fatalf("complete task = %#v err=%v", updated, err)
	}
	if err := sqlite.FinalizeAgentRun(ctx, core.FinalizeRunRecord{
		RunID:              execution.Run.ID,
		Status:             domain.RunCompleted,
		AssistantPartID:    execution.AssistantPartID,
		AssistantText:      "done",
		MessageStatus:      domain.MessageComplete,
		PartStatus:         domain.PartComplete,
		TerminalEventType:  "run.completed",
		CompletedEventType: "run.completed",
	}); err != nil {
		t.Fatal(err)
	}
	detail, err := sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Task.Status != domain.TaskCompleted {
		t.Fatalf("status after run finalize = %q, want completed", detail.Task.Status)
	}

	cancelled := domain.TaskCancelled
	if _, err := sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID: task.ID,
		Status: &cancelled,
	}); err != nil {
		t.Fatal(err)
	}
	archived := domain.TaskArchived
	if _, err := sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID: task.ID,
		Status: &archived,
	}); err != nil {
		t.Fatal(err)
	}
	reopened, err := sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID: task.ID,
		Status: &open,
	})
	if err != nil || reopened.Status != domain.TaskOpen || reopened.ArchivedAt != nil {
		t.Fatalf("reopen task = %#v err=%v", reopened, err)
	}
	title := "新标题"
	summary := "已完成一半"
	updated, err = sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID:          task.ID,
		Title:           &title,
		ProgressSummary: &summary,
	})
	if err != nil || updated.Title != title || updated.ProgressSummary != summary {
		t.Fatalf("update metadata = %#v err=%v", updated, err)
	}
}

func TestAgentTaskRejectsMissingTaskAndNormalChatStaysUnbound(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	if _, err := sqlite.GetAgentTask(ctx, "missing-task"); !errors.Is(err, core.ErrTaskNotFound) {
		t.Fatalf("missing task error = %v, want ErrTaskNotFound", err)
	}
	if _, err := sqlite.CreateAgentSession(ctx, core.CreateSessionRecord{
		ClientRequestID: "missing-task-session",
		RequestHash:     "missing-task-session-hash",
		TaskID:          "missing-task",
	}); !errors.Is(err, core.ErrTaskNotFound) {
		t.Fatalf("missing task session error = %v, want ErrTaskNotFound", err)
	}
	session, err := sqlite.CreateAgentSession(ctx, core.CreateSessionRecord{
		ClientRequestID: "normal-chat",
		RequestHash:     "normal-chat-hash",
	})
	if err != nil {
		t.Fatal(err)
	}
	if session.TaskID != nil {
		t.Fatalf("normal session taskId = %v, want nil", session.TaskID)
	}
	execution, err := sqlite.CreateAgentSendRun(ctx, core.CreateSendRunRecord{
		SessionID:       session.ID,
		ClientRequestID: "normal-run",
		RequestHash:     "normal-run-hash",
		UserMessageID:   "normal-user",
		UserParts:       []string{"hello"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if execution.Run.TaskID != nil {
		t.Fatalf("normal run taskId = %v, want nil", execution.Run.TaskID)
	}
}

func TestAgentTaskSourceConstraintAtDatabaseBoundary(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	_, err := sqlite.db.ExecContext(ctx, `
		INSERT INTO agent_tasks (
		  id, title, goal, status, source_type, source_id, created_at, updated_at
		) VALUES (
		  'bad-manual', 'title', 'goal', 'open', 'manual', 'item-1',
		  '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'
		)
	`)
	if err == nil {
		t.Fatal("manual task with source_id should violate database check")
	}
	var count int
	if err := sqlite.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_tasks`,
	).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("task count = %d, want 0", count)
	}
}

func createDocForTest(
	t *testing.T,
	sqlite *SQLiteStore,
	ctx context.Context,
	title string,
	content string,
) docs.Node {
	t.Helper()
	node, err := sqlite.CreateNode(ctx, docs.CreateNodeInput{
		Kind:  docs.NodeKindDocument,
		Title: title,
	})
	if err != nil {
		t.Fatalf("create doc node: %v", err)
	}
	if content != "" {
		if _, err := sqlite.SaveContent(ctx, docs.SaveContentInput{
			ID:      node.ID,
			Content: content,
		}); err != nil {
			t.Fatalf("save doc content: %v", err)
		}
		node, err = sqlite.GetNode(ctx, node.ID)
		if err != nil {
			t.Fatalf("reload doc node: %v", err)
		}
	}
	return node
}

func TestAgentTaskFromTodayItemSourceSnapshotAndIdempotency(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{
		Title: "准备评审",
	})
	if err != nil {
		t.Fatalf("create today item: %v", err)
	}
	longDescription := strings.Repeat("描", todaySourceDescriptionLimit+50)
	item, err = sqlite.UpdateItem(ctx, today.UpdateItemInput{
		ID:          item.ID,
		Description: &longDescription,
	})
	if err != nil {
		t.Fatalf("update today item: %v", err)
	}

	input := core.CreateTaskFromSourceRecord{
		Source: core.TaskSourceInput{
			Type:     domain.TaskSourceTodayItem,
			ID:       item.ID,
			Date:     "2026-12-29",
			Timezone: "Asia/Shanghai",
		},
		Instruction:     "帮我拆解并安排到明天",
		ClientRequestID: "today-source-request",
		RequestHash:     "today-source-hash",
	}
	task, session, err := sqlite.CreateAgentTaskFromSource(ctx, input)
	if err != nil {
		t.Fatalf("create task from today item: %v", err)
	}
	if task.Title != "准备评审" || task.Goal != "帮我拆解并安排到明天" {
		t.Fatalf("task = %#v", task)
	}
	if task.Status != domain.TaskOpen ||
		task.Source.Type != domain.TaskSourceTodayItem ||
		task.Source.ID == nil || *task.Source.ID != item.ID {
		t.Fatalf("task source = %#v", task.Source)
	}
	if task.Source.Version == nil || *task.Source.Version != item.UpdatedAt {
		t.Fatalf("source version = %v, want %s", task.Source.Version, item.UpdatedAt)
	}
	if task.Source.Label != "准备评审" {
		t.Fatalf("source label = %q", task.Source.Label)
	}
	if task.PrimarySessionID == nil || *task.PrimarySessionID != session.ID {
		t.Fatalf("primarySessionId = %v, want %s", task.PrimarySessionID, session.ID)
	}
	if session.TaskID == nil || *session.TaskID != task.ID {
		t.Fatalf("session taskId = %v, want %s", session.TaskID, task.ID)
	}
	var snapshot todayItemSourceSnapshot
	if err := json.Unmarshal(task.Source.Snapshot, &snapshot); err != nil {
		t.Fatalf("decode snapshot: %v", err)
	}
	if snapshot.ID != item.ID ||
		snapshot.Title != item.Title ||
		snapshot.Status != string(item.Status) ||
		snapshot.Date != "2026-12-29" ||
		snapshot.Timezone != "Asia/Shanghai" ||
		snapshot.UpdatedAt != item.UpdatedAt {
		t.Fatalf("snapshot = %#v", snapshot)
	}
	if !snapshot.DescriptionTruncated ||
		len([]rune(snapshot.Description)) != todaySourceDescriptionLimit {
		t.Fatalf("snapshot description truncated=%v length=%d",
			snapshot.DescriptionTruncated, len([]rune(snapshot.Description)))
	}

	detail, err := sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatalf("get task: %v", err)
	}
	if len(detail.Sessions) != 1 || detail.Sessions[0].ID != session.ID {
		t.Fatalf("detail sessions = %#v", detail.Sessions)
	}
	if len(detail.Events) != 1 || detail.Events[0].Type != "task_created" {
		t.Fatalf("detail events = %#v", detail.Events)
	}
	if detail.Task.Source.Available == nil || !*detail.Task.Source.Available {
		t.Fatalf("source should be available before delete: %#v",
			detail.Task.Source.Available)
	}

	replayedTask, replayedSession, err := sqlite.CreateAgentTaskFromSource(ctx, input)
	if err != nil {
		t.Fatalf("replay source task: %v", err)
	}
	if replayedTask.ID != task.ID || replayedSession.ID != session.ID {
		t.Fatalf("replay = %s/%s, want %s/%s",
			replayedTask.ID, replayedSession.ID, task.ID, session.ID)
	}
	conflictInput := input
	conflictInput.RequestHash = "different-hash"
	if _, _, err := sqlite.CreateAgentTaskFromSource(ctx, conflictInput); !errors.Is(err, core.ErrIdempotencyConflict) {
		t.Fatalf("conflict error = %v, want ErrIdempotencyConflict", err)
	}

	if _, err := sqlite.DeleteItem(ctx, item.ID); err != nil {
		t.Fatalf("delete today item: %v", err)
	}
	afterDelete, err := sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatalf("get task after source delete: %v", err)
	}
	if string(afterDelete.Task.Source.Snapshot) != string(task.Source.Snapshot) {
		t.Fatalf("snapshot changed after source delete")
	}
	if afterDelete.Task.Source.Available == nil ||
		*afterDelete.Task.Source.Available {
		t.Fatalf("source should be unavailable after delete: %#v",
			afterDelete.Task.Source.Available)
	}
	if _, _, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
		Source:          input.Source,
		ClientRequestID: "deleted-source-request",
		RequestHash:     "deleted-source-hash",
	}); !errors.Is(err, core.ErrTaskSourceNotFound) {
		t.Fatalf("deleted source error = %v, want ErrTaskSourceNotFound", err)
	}
}

func TestAgentTaskFromDocSourceSelectionExcerptAndValidation(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	doc := createDocForTest(t, sqlite, ctx, "评审文档", "第一段内容")
	selection := strings.Repeat("选", docSourceTextLimit+10)

	task, session, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
		Source: core.TaskSourceInput{
			Type:          domain.TaskSourceDoc,
			ID:            doc.ID,
			SelectionText: selection,
		},
		Instruction:     "把这段整理成行动项",
		ClientRequestID: "doc-source-selection",
		RequestHash:     "doc-source-selection-hash",
	})
	if err != nil {
		t.Fatalf("create task from doc selection: %v", err)
	}
	if task.Title != "评审文档" ||
		task.Goal != "把这段整理成行动项" ||
		task.Source.Type != domain.TaskSourceDoc ||
		task.Source.Version == nil || *task.Source.Version != doc.UpdatedAt {
		t.Fatalf("task = %#v", task)
	}
	var snapshot docSourceSnapshot
	if err := json.Unmarshal(task.Source.Snapshot, &snapshot); err != nil {
		t.Fatalf("decode doc snapshot: %v", err)
	}
	if !snapshot.HasSelection ||
		!snapshot.Truncated ||
		snapshot.ID != doc.ID ||
		snapshot.Title != doc.Title ||
		snapshot.UpdatedAt != doc.UpdatedAt ||
		len([]rune(snapshot.SelectedText)) != docSourceTextLimit {
		t.Fatalf("snapshot = %#v", snapshot)
	}
	if task.Source.Excerpt != snapshot.SelectedText {
		t.Fatalf("source excerpt does not match selected text")
	}
	if session.TaskID == nil || *session.TaskID != task.ID {
		t.Fatalf("session taskId = %v", session.TaskID)
	}

	longContent := strings.Repeat("文", docSourceTextLimit+25)
	longDoc := createDocForTest(t, sqlite, ctx, "长文档", longContent)
	excerptTask, _, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
		Source: core.TaskSourceInput{
			Type: domain.TaskSourceDoc,
			ID:   longDoc.ID,
		},
		ClientRequestID: "doc-source-excerpt",
		RequestHash:     "doc-source-excerpt-hash",
	})
	if err != nil {
		t.Fatalf("create task from doc excerpt: %v", err)
	}
	if excerptTask.Goal != "处理：长文档" {
		t.Fatalf("fallback goal = %q", excerptTask.Goal)
	}
	var excerptSnapshot docSourceSnapshot
	if err := json.Unmarshal(excerptTask.Source.Snapshot, &excerptSnapshot); err != nil {
		t.Fatalf("decode excerpt snapshot: %v", err)
	}
	if excerptSnapshot.HasSelection ||
		!excerptSnapshot.Truncated ||
		excerptSnapshot.SelectedText != "" ||
		len([]rune(excerptSnapshot.Excerpt)) != docSourceTextLimit {
		t.Fatalf("excerpt snapshot = %#v", excerptSnapshot)
	}

	folder, err := sqlite.CreateNode(ctx, docs.CreateNodeInput{
		Kind:  docs.NodeKindFolder,
		Title: "文件夹",
	})
	if err != nil {
		t.Fatalf("create folder: %v", err)
	}
	beforeCount := countTaskRows(t, sqlite, ctx, "agent_tasks")
	if _, _, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
		Source: core.TaskSourceInput{
			Type: domain.TaskSourceDoc,
			ID:   folder.ID,
		},
		ClientRequestID: "folder-source",
		RequestHash:     "folder-source-hash",
	}); !errors.Is(err, core.ErrTaskSourceInvalid) {
		t.Fatalf("folder source error = %v, want ErrTaskSourceInvalid", err)
	}
	if got := countTaskRows(t, sqlite, ctx, "agent_tasks"); got != beforeCount {
		t.Fatalf("task count after folder error = %d, want %d", got, beforeCount)
	}
	if _, _, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
		Source: core.TaskSourceInput{
			Type: domain.TaskSourceDoc,
			ID:   "missing-doc",
		},
		ClientRequestID: "missing-doc-source",
		RequestHash:     "missing-doc-source-hash",
	}); !errors.Is(err, core.ErrTaskSourceNotFound) {
		t.Fatalf("missing doc source error = %v, want ErrTaskSourceNotFound", err)
	}
	if _, _, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
		Source: core.TaskSourceInput{
			Type: domain.TaskSourceTodayItem,
			ID:   doc.ID,
		},
		ClientRequestID: "bad-today-date",
		RequestHash:     "bad-today-date-hash",
	}); !errors.Is(err, core.ErrTaskSourceNotFound) {
		t.Fatalf("today lookup with doc id error = %v, want ErrTaskSourceNotFound", err)
	}
}

func countTaskRows(t *testing.T, sqlite *SQLiteStore, ctx context.Context, table string) int {
	t.Helper()
	var count int
	if err := sqlite.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table).Scan(&count); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return count
}

func TestAgentTaskFromSourceRejectsInvalidTodayDateAndTimezone(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "准备评审"})
	if err != nil {
		t.Fatalf("create item: %v", err)
	}
	for _, source := range []core.TaskSourceInput{
		{
			Type:     domain.TaskSourceTodayItem,
			ID:       item.ID,
			Date:     "2026/12/29",
			Timezone: "Asia/Shanghai",
		},
		{
			Type:     domain.TaskSourceTodayItem,
			ID:       item.ID,
			Date:     "2026-12-29",
			Timezone: "Mars/Olympus",
		},
	} {
		_, _, err := sqlite.CreateAgentTaskFromSource(ctx, core.CreateTaskFromSourceRecord{
			Source:          source,
			ClientRequestID: "invalid-today-source-" + source.Date,
			RequestHash:     "invalid-today-source-hash-" + source.Date,
		})
		if !errors.Is(err, core.ErrTaskSourceInvalid) {
			t.Fatalf("source %#v error = %v, want ErrTaskSourceInvalid", source, err)
		}
	}
	if got := countTaskRows(t, sqlite, ctx, "agent_tasks"); got != 0 {
		t.Fatalf("task count = %d, want 0", got)
	}
	if got := countTaskRows(t, sqlite, ctx, "agent_idempotency_keys"); got != 0 {
		t.Fatalf("idempotency key count = %d, want 0", got)
	}
}
