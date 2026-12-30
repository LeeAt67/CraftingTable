package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/today"
)

func createActionSession(
	t *testing.T,
	sqlite *SQLiteStore,
	ctx context.Context,
) (domain.Task, domain.Session) {
	t.Helper()
	task := createTaskForTest(t, sqlite, ctx)
	session, err := sqlite.CreateAgentSession(ctx, core.CreateSessionRecord{
		ClientRequestID: "action-session-" + task.ID,
		RequestHash:     "action-session-" + task.ID + "-hash",
		TaskID:          task.ID,
	})
	if err != nil {
		t.Fatalf("create action session: %v", err)
	}
	return task, session
}

func proposeAction(
	t *testing.T,
	sqlite *SQLiteStore,
	ctx context.Context,
	sessionID string,
	key string,
	input domain.ActionInput,
) domain.Action {
	t.Helper()
	action, err := sqlite.ProposeAgentAction(ctx, core.ProposeAgentActionRecord{
		SessionID:      sessionID,
		IdempotencyKey: key,
		Input:          input,
	})
	if err != nil {
		t.Fatalf("propose action %q: %v", input.ActionKind, err)
	}
	return action
}

func approveAction(
	t *testing.T,
	sqlite *SQLiteStore,
	ctx context.Context,
	actionID string,
) domain.Action {
	t.Helper()
	action, err := sqlite.DecideAgentAction(ctx, core.DecideAgentActionRecord{
		ActionID: actionID,
		Decision: domain.ActionDecisionApprove,
	})
	if err != nil {
		t.Fatalf("approve action: %v", err)
	}
	return action
}

func rejectAction(
	t *testing.T,
	sqlite *SQLiteStore,
	ctx context.Context,
	actionID string,
) domain.Action {
	t.Helper()
	action, err := sqlite.DecideAgentAction(ctx, core.DecideAgentActionRecord{
		ActionID: actionID,
		Decision: domain.ActionDecisionReject,
	})
	if err != nil {
		t.Fatalf("reject action: %v", err)
	}
	return action
}

func decodeActionPreview(t *testing.T, action domain.Action) domain.ActionPreview {
	t.Helper()
	var preview domain.ActionPreview
	if err := json.Unmarshal(action.Preview, &preview); err != nil {
		t.Fatalf("decode action preview: %v", err)
	}
	return preview
}

func TestAgentActionMigrationConstraints(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	_, session := createActionSession(t, sqlite, ctx)
	insert := func(
		id string,
		targetType string,
		risk string,
		status string,
	) error {
		_, err := sqlite.db.ExecContext(ctx, `
			INSERT INTO agent_actions (
			  id, session_id, kind, target_type, input_json, preview_json,
			  risk_level, status, idempotency_key, created_at, updated_at
			) VALUES (?, ?, 'today.delete_item', ?, '{}', '{}', ?, ?, ?, ?, ?)`,
			id,
			session.ID,
			targetType,
			risk,
			status,
			"key-"+id,
			"2026-12-30T00:00:00.000Z",
			"2026-12-30T00:00:00.000Z",
		)
		return err
	}
	if err := insert("invalid-status", "today_item", "high", "executing"); err == nil {
		t.Fatal("invalid action status should violate CHECK constraint")
	}
	if err := insert("invalid-risk", "today_item", "critical", "pending"); err == nil {
		t.Fatal("invalid risk level should violate CHECK constraint")
	}
	if err := insert("invalid-target", "file", "high", "pending"); err == nil {
		t.Fatal("invalid target type should violate CHECK constraint")
	}
	if err := insert("valid-action", "today_item", "high", "pending"); err != nil {
		t.Fatalf("valid action insert failed: %v", err)
	}
}

func TestAgentActionProposeBuildsPreviewWithoutWritingBusinessData(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	task, session := createActionSession(t, sqlite, ctx)
	title := "旧标题"
	description := "旧描述"
	startAt := "2026-12-30T09:00:00+08:00"
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{
		Title:   title,
		StartAt: &startAt,
	})
	if err != nil {
		t.Fatalf("create item fixture: %v", err)
	}
	item, err = sqlite.UpdateItem(ctx, today.UpdateItemInput{
		ID:          item.ID,
		Description: &description,
	})
	if err != nil {
		t.Fatalf("set item description fixture: %v", err)
	}
	folder, err := sqlite.CreateNode(ctx, docs.CreateNodeInput{
		Kind:  docs.NodeKindFolder,
		Title: "工作",
	})
	if err != nil {
		t.Fatalf("create folder fixture: %v", err)
	}
	document, err := sqlite.CreateNode(ctx, docs.CreateNodeInput{
		Kind:     docs.NodeKindDocument,
		Title:    "周报",
		ParentID: &folder.ID,
	})
	if err != nil {
		t.Fatalf("create document fixture: %v", err)
	}
	if _, err := sqlite.SaveContent(ctx, docs.SaveContentInput{
		ID:      document.ID,
		Content: "第一行\n",
	}); err != nil {
		t.Fatalf("save document fixture: %v", err)
	}

	newTitle := "新标题"
	update := proposeAction(t, sqlite, ctx, session.ID, "update-key", domain.ActionInput{
		ActionKind: domain.ActionTodayUpdateItem,
		TargetID:   item.ID,
		Reason:     "把标题改得更准确",
		Title:      &newTitle,
	})
	if update.Status != domain.ActionPending ||
		update.ExpectedVersion == nil ||
		*update.ExpectedVersion != item.UpdatedAt ||
		update.RiskLevel != domain.ActionRiskMedium {
		t.Fatalf("update action = %#v", update)
	}
	preview := decodeActionPreview(t, update)
	if preview.TargetLabel != "旧标题" || len(preview.Changes) != 1 ||
		preview.Changes[0].Before != "旧标题" ||
		preview.Changes[0].After != "新标题" {
		t.Fatalf("update preview = %#v", preview)
	}
	stored, err := sqlite.GetItem(ctx, item.ID)
	if err != nil {
		t.Fatalf("get item after propose: %v", err)
	}
	if stored.Title != "旧标题" || stored.UpdatedAt != item.UpdatedAt {
		t.Fatalf("proposal changed the item: %#v", stored)
	}

	appendContent := "\n第二行\n"
	appendAction := proposeAction(
		t,
		sqlite,
		ctx,
		session.ID,
		"append-key",
		domain.ActionInput{
			ActionKind: domain.ActionDocsAppendContent,
			TargetID:   document.ID,
			Reason:     "补充结论",
			Content:    &appendContent,
		},
	)
	appendPreview := decodeActionPreview(t, appendAction)
	if len(appendPreview.Diff) == 0 {
		t.Fatalf("append preview has no diff: %#v", appendPreview)
	}
	for _, line := range appendPreview.Diff {
		if line.Kind == "added" && line.Text == "" {
			t.Fatalf("empty added diff line: %#v", appendPreview.Diff)
		}
	}
	docAfterPropose, err := sqlite.GetNode(ctx, document.ID)
	if err != nil {
		t.Fatalf("get document after propose: %v", err)
	}
	if docAfterPropose.Content != "第一行\n" {
		t.Fatalf("proposal changed document content: %q", docAfterPropose.Content)
	}

	deleteAction := proposeAction(
		t,
		sqlite,
		ctx,
		session.ID,
		"delete-key",
		domain.ActionInput{
			ActionKind: domain.ActionTodayDeleteItem,
			TargetID:   item.ID,
			Reason:     "不再需要",
		},
	)
	if deleteAction.RiskLevel != domain.ActionRiskHigh {
		t.Fatalf("delete risk = %q", deleteAction.RiskLevel)
	}
	deletePreview := decodeActionPreview(t, deleteAction)
	if len(deletePreview.Snapshot) == 0 {
		t.Fatal("delete preview must include the full item snapshot")
	}
	detail, err := sqlite.GetAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatalf("get task detail: %v", err)
	}
	if detail.Task.Status != domain.TaskWaitingForApproval ||
		len(detail.Actions) != 3 {
		t.Fatalf("task after proposals = %#v actions=%d", detail.Task, len(detail.Actions))
	}

	replayed, err := sqlite.ProposeAgentAction(
		ctx,
		core.ProposeAgentActionRecord{
			SessionID:      session.ID,
			IdempotencyKey: "delete-key",
			Input: domain.ActionInput{
				ActionKind: domain.ActionTodayDeleteItem,
				TargetID:   item.ID,
				Reason:     "不同内容也不能重复创建",
			},
		},
	)
	if err != nil || replayed.ID != deleteAction.ID {
		t.Fatalf("idempotent replay = %#v, %v", replayed, err)
	}
}

func TestAgentActionProposeRejectsStaleVersionWithoutPersisting(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	_, session := createActionSession(t, sqlite, ctx)
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "事项"})
	if err != nil {
		t.Fatal(err)
	}
	title := "更新"
	_, err = sqlite.ProposeAgentAction(ctx, core.ProposeAgentActionRecord{
		SessionID:      session.ID,
		IdempotencyKey: "stale-key",
		Input: domain.ActionInput{
			ActionKind:        domain.ActionTodayUpdateItem,
			TargetID:          item.ID,
			ExpectedUpdatedAt: "2000-01-01T00:00:00.000Z",
			Reason:            "更新标题",
			Title:             &title,
		},
	})
	if !errors.Is(err, core.ErrActionVersionConflict) {
		t.Fatalf("stale proposal error = %v, want version conflict", err)
	}
	var count int
	if err := sqlite.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_actions`,
	).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("stale proposal persisted %d actions", count)
	}
}

func TestAgentActionExecuteAndUndoAllEightKinds(t *testing.T) {
	t.Run("today.create_item", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		title := "新建事项"
		description := "说明"
		action := proposeAction(
			t,
			sqlite,
			ctx,
			session.ID,
			"key",
			domain.ActionInput{
				ActionKind:  domain.ActionTodayCreateItem,
				Reason:      "新增事项",
				ItemKind:    "task",
				Title:       &title,
				Description: &description,
			},
		)
		executed := approveAction(t, sqlite, ctx, action.ID)
		if executed.Status != domain.ActionExecuted ||
			executed.TargetID == nil ||
			executed.Result == nil {
			t.Fatalf("executed = %#v", executed)
		}
		created, err := sqlite.GetItem(ctx, *executed.TargetID)
		if err != nil || created.Title != title {
			t.Fatalf("created item = %#v, %v", created, err)
		}
		undone, err := sqlite.UndoAgentAction(ctx, action.ID)
		if err != nil || undone.Status != domain.ActionUndone {
			t.Fatalf("undo = %#v, %v", undone, err)
		}
		var deletedAt *string
		if err := sqlite.db.QueryRowContext(
			ctx,
			`SELECT deleted_at FROM items WHERE id = ?`,
			created.ID,
		).Scan(&deletedAt); err != nil {
			t.Fatal(err)
		}
		if deletedAt == nil {
			t.Fatal("undone create did not soft-delete the item")
		}
	})

	t.Run("today.update_item", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "旧标题"})
		if err != nil {
			t.Fatal(err)
		}
		title := "新标题"
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionTodayUpdateItem,
			TargetID:   item.ID,
			Reason:     "改标题",
			Title:      &title,
		})
		approveAction(t, sqlite, ctx, action.ID)
		updated, err := sqlite.GetItem(ctx, item.ID)
		if err != nil || updated.Title != title || updated.UpdatedAt <= item.UpdatedAt {
			t.Fatalf("updated item = %#v, %v", updated, err)
		}
		undone, err := sqlite.UndoAgentAction(ctx, action.ID)
		if err != nil || undone.Status != domain.ActionUndone {
			t.Fatalf("undo = %#v, %v", undone, err)
		}
		restored, err := sqlite.GetItem(ctx, item.ID)
		if err != nil || restored.Title != "旧标题" {
			t.Fatalf("restored item = %#v, %v", restored, err)
		}
		if restored.UpdatedAt <= updated.UpdatedAt {
			t.Fatalf("undo version = %q, want > %q", restored.UpdatedAt, updated.UpdatedAt)
		}
	})

	t.Run("today.complete_item", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "待完成"})
		if err != nil {
			t.Fatal(err)
		}
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionTodayCompleteItem,
			TargetID:   item.ID,
			Reason:     "已完成",
		})
		approveAction(t, sqlite, ctx, action.ID)
		completed, err := sqlite.GetItem(ctx, item.ID)
		if err != nil || completed.Status != today.ItemStatusDone {
			t.Fatalf("completed = %#v, %v", completed, err)
		}
		if _, err := sqlite.UndoAgentAction(ctx, action.ID); err != nil {
			t.Fatal(err)
		}
		restored, err := sqlite.GetItem(ctx, item.ID)
		if err != nil || restored.Status != today.ItemStatusUnplanned {
			t.Fatalf("restored = %#v, %v", restored, err)
		}
	})

	t.Run("today.uncomplete_item", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "已完成"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := sqlite.CompleteItem(ctx, item.ID); err != nil {
			t.Fatal(err)
		}
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionTodayUncompleteItem,
			TargetID:   item.ID,
			Reason:     "还需要继续",
		})
		approveAction(t, sqlite, ctx, action.ID)
		reopened, err := sqlite.GetItem(ctx, item.ID)
		if err != nil || reopened.Status != today.ItemStatusUnplanned {
			t.Fatalf("reopened = %#v, %v", reopened, err)
		}
		if _, err := sqlite.UndoAgentAction(ctx, action.ID); err != nil {
			t.Fatal(err)
		}
		restored, err := sqlite.GetItem(ctx, item.ID)
		if err != nil || restored.Status != today.ItemStatusDone {
			t.Fatalf("restored = %#v, %v", restored, err)
		}
	})

	t.Run("today.delete_item", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "待删除"})
		if err != nil {
			t.Fatal(err)
		}
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionTodayDeleteItem,
			TargetID:   item.ID,
			Reason:     "不再需要",
		})
		approveAction(t, sqlite, ctx, action.ID)
		if _, err := sqlite.GetItem(ctx, item.ID); !errors.Is(err, today.ErrItemNotFound) {
			t.Fatalf("deleted item lookup = %v, want not found", err)
		}
		if _, err := sqlite.UndoAgentAction(ctx, action.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := sqlite.GetItem(ctx, item.ID); err != nil {
			t.Fatalf("restored item lookup: %v", err)
		}
	})

	t.Run("today.restore_item", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "误删"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := sqlite.DeleteItem(ctx, item.ID); err != nil {
			t.Fatal(err)
		}
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionTodayRestoreItem,
			TargetID:   item.ID,
			Reason:     "恢复误删",
		})
		approveAction(t, sqlite, ctx, action.ID)
		if _, err := sqlite.GetItem(ctx, item.ID); err != nil {
			t.Fatalf("restored item lookup: %v", err)
		}
		if _, err := sqlite.UndoAgentAction(ctx, action.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := sqlite.GetItem(ctx, item.ID); !errors.Is(err, today.ErrItemNotFound) {
			t.Fatalf("item after undo = %v, want not found", err)
		}
	})

	t.Run("docs.create_document", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		title := "新文档"
		content := "初始正文"
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionDocsCreateDocument,
			Reason:     "创建文档",
			Title:      &title,
			Content:    &content,
		})
		executed := approveAction(t, sqlite, ctx, action.ID)
		if executed.Status != domain.ActionExecuted || executed.TargetID == nil {
			t.Fatalf("executed = %#v", executed)
		}
		created, err := sqlite.GetNode(ctx, *executed.TargetID)
		if err != nil || created.Title != title || created.Content != content {
			t.Fatalf("created doc = %#v, %v", created, err)
		}
		if _, err := sqlite.UndoAgentAction(ctx, action.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := sqlite.GetNode(ctx, created.ID); !errors.Is(err, docs.ErrNodeNotFound) {
			t.Fatalf("doc after undo = %v, want not found", err)
		}
	})

	t.Run("docs.append_content", func(t *testing.T) {
		sqlite, ctx := openTaskStore(t)
		_, session := createActionSession(t, sqlite, ctx)
		document, err := sqlite.CreateNode(ctx, docs.CreateNodeInput{
			Kind:  docs.NodeKindDocument,
			Title: "周报",
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := sqlite.SaveContent(ctx, docs.SaveContentInput{
			ID:      document.ID,
			Content: "第一行\n",
		}); err != nil {
			t.Fatal(err)
		}
		appendContent := "第二行\n"
		action := proposeAction(t, sqlite, ctx, session.ID, "key", domain.ActionInput{
			ActionKind: domain.ActionDocsAppendContent,
			TargetID:   document.ID,
			Reason:     "补充结果",
			Content:    &appendContent,
		})
		approveAction(t, sqlite, ctx, action.ID)
		updated, err := sqlite.GetNode(ctx, document.ID)
		if err != nil || updated.Content != "第一行\n第二行\n" {
			t.Fatalf("updated doc = %#v, %v", updated, err)
		}
		if _, err := sqlite.UndoAgentAction(ctx, action.ID); err != nil {
			t.Fatal(err)
		}
		restored, err := sqlite.GetNode(ctx, document.ID)
		if err != nil || restored.Content != "第一行\n" {
			t.Fatalf("restored doc = %#v, %v", restored, err)
		}
	})
}

func TestAgentActionRejectConflictIdempotencyAndUndoFailure(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	_, session := createActionSession(t, sqlite, ctx)
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "原标题"})
	if err != nil {
		t.Fatal(err)
	}
	title := "提议标题"
	rejectedAction := proposeAction(t, sqlite, ctx, session.ID, "reject-key", domain.ActionInput{
		ActionKind: domain.ActionTodayUpdateItem,
		TargetID:   item.ID,
		Reason:     "改标题",
		Title:      &title,
	})
	rejected := rejectAction(t, sqlite, ctx, rejectedAction.ID)
	if rejected.Status != domain.ActionRejected || rejected.DecidedAt == nil {
		t.Fatalf("rejected action = %#v", rejected)
	}
	again, err := sqlite.DecideAgentAction(ctx, core.DecideAgentActionRecord{
		ActionID: rejectedAction.ID,
		Decision: domain.ActionDecisionApprove,
	})
	if err != nil || again.Status != domain.ActionRejected {
		t.Fatalf("idempotent decision = %#v, %v", again, err)
	}
	stored, err := sqlite.GetItem(ctx, item.ID)
	if err != nil || stored.Title != "原标题" {
		t.Fatalf("rejected action changed item: %#v, %v", stored, err)
	}

	conflictAction := proposeAction(t, sqlite, ctx, session.ID, "conflict-key", domain.ActionInput{
		ActionKind: domain.ActionTodayUpdateItem,
		TargetID:   item.ID,
		Reason:     "换个标题",
		Title:      &title,
	})
	manualTitle := "用户已改"
	manual := &manualTitle
	if _, err := sqlite.UpdateItem(ctx, today.UpdateItemInput{
		ID:    item.ID,
		Title: manual,
	}); err != nil {
		t.Fatal(err)
	}
	conflicted := approveAction(t, sqlite, ctx, conflictAction.ID)
	if conflicted.Status != domain.ActionConflict || conflicted.ExecutedAt != nil {
		t.Fatalf("conflicted action = %#v", conflicted)
	}
	stored, err = sqlite.GetItem(ctx, item.ID)
	if err != nil || stored.Title != manualTitle {
		t.Fatalf("conflict overwrote manual edit: %#v, %v", stored, err)
	}

	undoTitle := "执行后再改"
	undoAction := proposeAction(t, sqlite, ctx, session.ID, "undo-key", domain.ActionInput{
		ActionKind: domain.ActionTodayUpdateItem,
		TargetID:   item.ID,
		Reason:     "修改标题",
		Title:      &undoTitle,
	})
	approveAction(t, sqlite, ctx, undoAction.ID)
	later := "用户后续修改"
	if _, err := sqlite.UpdateItem(ctx, today.UpdateItemInput{
		ID:    item.ID,
		Title: &later,
	}); err != nil {
		t.Fatal(err)
	}
	undoFailed, err := sqlite.UndoAgentAction(ctx, undoAction.ID)
	if err != nil || undoFailed.Status != domain.ActionUndoFailed {
		t.Fatalf("undo after later edit = %#v, %v", undoFailed, err)
	}
	if undoFailed.Error == nil ||
		!strings.Contains(string(undoFailed.Error), "VERSION_CONFLICT") {
		t.Fatalf("undo error = %s", undoFailed.Error)
	}
	stored, err = sqlite.GetItem(ctx, item.ID)
	if err != nil || stored.Title != later {
		t.Fatalf("failed undo overwrote later edit: %#v, %v", stored, err)
	}
}

func TestAgentActionCancelledWithTask(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	task, session := createActionSession(t, sqlite, ctx)
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "事项"})
	if err != nil {
		t.Fatal(err)
	}
	title := "待批准"
	action := proposeAction(t, sqlite, ctx, session.ID, "cancel-key", domain.ActionInput{
		ActionKind: domain.ActionTodayUpdateItem,
		TargetID:   item.ID,
		Reason:     "修改标题",
		Title:      &title,
	})
	cancelledStatus := domain.TaskCancelled
	if _, err := sqlite.UpdateAgentTask(ctx, core.UpdateTaskRecord{
		TaskID: task.ID,
		Status: &cancelledStatus,
	}); err != nil {
		t.Fatal(err)
	}
	cancelled, err := sqlite.GetAgentAction(ctx, action.ID)
	if err != nil || cancelled.Status != domain.ActionCancelled {
		t.Fatalf("cancelled action = %#v, %v", cancelled, err)
	}
	decision, err := sqlite.DecideAgentAction(ctx, core.DecideAgentActionRecord{
		ActionID: action.ID,
		Decision: domain.ActionDecisionApprove,
	})
	if err != nil || decision.Status != domain.ActionCancelled {
		t.Fatalf("approve cancelled action = %#v, %v", decision, err)
	}
	stored, err := sqlite.GetItem(ctx, item.ID)
	if err != nil || stored.Title != "事项" {
		t.Fatalf("cancelled action changed item: %#v, %v", stored, err)
	}
}

func TestAgentActionExecutionFailureRollsBackBusinessWrite(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	_, session := createActionSession(t, sqlite, ctx)
	title := "原子性测试事项"
	action := proposeAction(t, sqlite, ctx, session.ID, "rollback-key", domain.ActionInput{
		ActionKind: domain.ActionTodayCreateItem,
		Reason:     "验证失败时整笔回滚",
		Title:      &title,
	})
	var before int
	if err := sqlite.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM items`,
	).Scan(&before); err != nil {
		t.Fatalf("count items before approve: %v", err)
	}
	if _, err := sqlite.db.ExecContext(
		ctx,
		`CREATE TRIGGER fail_action_execution
		 BEFORE UPDATE ON agent_actions
		 WHEN NEW.status = 'executed'
		 BEGIN
		   SELECT RAISE(ABORT, 'simulated action persistence failure');
		 END`,
	); err != nil {
		t.Fatalf("create failure trigger: %v", err)
	}

	_, err := sqlite.DecideAgentAction(ctx, core.DecideAgentActionRecord{
		ActionID: action.ID,
		Decision: domain.ActionDecisionApprove,
	})
	if err == nil {
		t.Fatal("approve should fail when persisting the executed action fails")
	}
	var after int
	if err := sqlite.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM items`,
	).Scan(&after); err != nil {
		t.Fatalf("count items after failed approve: %v", err)
	}
	if after != before {
		t.Fatalf("failed action left partial item rows: before=%d after=%d", before, after)
	}
	stored, err := sqlite.GetAgentAction(ctx, action.ID)
	if err != nil {
		t.Fatalf("get action after failed approve: %v", err)
	}
	if stored.Status != domain.ActionPending {
		t.Fatalf("action status = %q, want pending", stored.Status)
	}
}
