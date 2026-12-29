package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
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
			ID:   stringPointerValue("item-1"),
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

func stringPointerValue(value string) *string {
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

	if _, err := sqlite.db.ExecContext(ctx, `
		CREATE TABLE agent_actions (
		  id TEXT PRIMARY KEY,
		  task_id TEXT,
		  status TEXT NOT NULL
		);
		INSERT INTO agent_actions (id, task_id, status)
		VALUES ('action-1', ?, 'pending');
	`, task.ID); err != nil {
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
