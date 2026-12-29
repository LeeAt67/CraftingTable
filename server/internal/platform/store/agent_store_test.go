package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

func TestContextMessagesPreservesParagraphBoundaryBetweenModelStepTexts(
	t *testing.T,
) {
	priorUserMessageID := "user-prior"
	assistantUserMessageID := priorUserMessageID
	messages := []domain.Message{
		{
			ID:     priorUserMessageID,
			Role:   domain.MessageUser,
			Status: domain.MessageComplete,
		},
		{
			ID:            "assistant-prior",
			Role:          domain.MessageAssistant,
			Status:        domain.MessageComplete,
			UserMessageID: &assistantUserMessageID,
		},
		{
			ID:     "user-current",
			Role:   domain.MessageUser,
			Status: domain.MessageComplete,
		},
	}
	parts := []domain.MessagePart{
		{
			MessageID: priorUserMessageID,
			Index:     0,
			Type:      domain.PartText,
			Text:      "上一个问题",
		},
		{
			MessageID: "assistant-prior",
			Index:     3,
			Type:      domain.PartText,
			Text:      "第二段",
		},
		{
			MessageID: "assistant-prior",
			Index:     1,
			Type:      domain.PartText,
			Text:      "第一段",
		},
		{
			MessageID: "user-current",
			Index:     0,
			Type:      domain.PartText,
			Text:      "当前问题",
		},
	}

	got := contextMessages(
		domain.Run{UserMessageID: "user-current"},
		messages,
		parts,
	)

	if len(got) != 3 {
		t.Fatalf("context messages = %#v, want prior turn and current user", got)
	}
	if got[1].Role != string(domain.MessageAssistant) ||
		got[1].Content != "第一段\n\n第二段" {
		t.Fatalf(
			"assistant context = %#v, want model-step paragraph boundary",
			got[1],
		)
	}
}

func TestGetAgentRunExecutionUsesLowestIndexedTextPart(t *testing.T) {
	ctx := context.Background()
	store, err := OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "run-execution-text-part.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	session, err := store.CreateAgentSession(
		ctx,
		CreateAgentSessionInput{
			ClientRequestID: "run-execution-text-part-session",
			RequestHash:     "run-execution-text-part-session-hash",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	execution, err := store.CreateAgentSendRun(
		ctx,
		CreateAgentSendRunInput{
			SessionID:       session.ID,
			ClientRequestID: "run-execution-text-part-send",
			RequestHash:     "run-execution-text-part-send-hash",
			UserMessageID:   "run-execution-text-part-user",
			UserParts:       []string{"source order"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.CompleteAgentModelStep(
		ctx,
		core.CompleteAgentModelStepRecord{
			RunID:  execution.Run.ID,
			StepID: execution.ModelStepID,
			Status: "completed",
			Text:   "第一段",
		},
	); err != nil {
		t.Fatal(err)
	}
	secondStep, err := store.CreateAgentModelStep(
		ctx,
		core.CreateAgentModelStepRecord{RunID: execution.Run.ID},
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.CompleteAgentModelStep(
		ctx,
		core.CompleteAgentModelStepRecord{
			RunID:  execution.Run.ID,
			StepID: secondStep.ID,
			Status: "completed",
			Text:   "第二段",
		},
	); err != nil {
		t.Fatal(err)
	}

	var secondTextPartID string
	if err := store.db.QueryRowContext(
		ctx,
		`SELECT id FROM agent_message_parts
		 WHERE message_id = ? AND run_id = ? AND type = 'text' AND id <> ?
		 ORDER BY part_index
		 LIMIT 1`,
		execution.Run.AssistantMessageID,
		execution.Run.ID,
		execution.AssistantPartID,
	).Scan(&secondTextPartID); err != nil {
		if err == sql.ErrNoRows {
			t.Fatal("second model step did not persist a text part")
		}
		t.Fatal(err)
	}
	if _, err := store.db.ExecContext(
		ctx,
		`UPDATE agent_message_parts SET part_index = 9 WHERE id = ?`,
		execution.AssistantPartID,
	); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.ExecContext(
		ctx,
		`DROP INDEX idx_assistant_run_parts`,
	); err != nil {
		t.Fatal(err)
	}

	got, err := store.getRunExecution(ctx, execution.Run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.AssistantPartID != secondTextPartID {
		t.Fatalf(
			"assistant part id = %q, want lowest indexed part %q",
			got.AssistantPartID,
			secondTextPartID,
		)
	}
}

func TestCompleteAgentModelStepPersistsContextSnapshot(t *testing.T) {
	ctx := context.Background()
	store, err := OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "context-snapshot.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	session, err := store.CreateAgentSession(
		ctx,
		CreateAgentSessionInput{
			ClientRequestID: "context-snapshot-session",
			RequestHash:     "context-snapshot-session-hash",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	execution, err := store.CreateAgentSendRun(
		ctx,
		CreateAgentSendRunInput{
			SessionID:       session.ID,
			ClientRequestID: "context-snapshot-run",
			RequestHash:     "context-snapshot-run-hash",
			UserMessageID:   "context-snapshot-user",
			UserParts:       []string{"hello"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := json.RawMessage(
		`{"version":1,"estimator":"heuristic-v1","stepIndex":0,` +
			`"estimatedInputTokensAfter":42}`,
	)

	if err := store.CompleteAgentModelStep(
		ctx,
		core.CompleteAgentModelStepRecord{
			RunID:           execution.Run.ID,
			StepID:          execution.ModelStepID,
			Status:          "completed",
			Text:            "answer",
			ContextSnapshot: snapshot,
		},
	); err != nil {
		t.Fatal(err)
	}

	var persisted string
	if err := store.db.QueryRowContext(
		ctx,
		`SELECT context_snapshot_json FROM agent_steps WHERE id = ?`,
		execution.ModelStepID,
	).Scan(&persisted); err != nil {
		t.Fatal(err)
	}
	if persisted != string(snapshot) {
		t.Fatalf("context snapshot = %s, want %s", persisted, snapshot)
	}
}

func TestAgentPlanPersistsUpdatesAndRestoresBeforeAssistantParts(
	t *testing.T,
) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "agent-plan.sqlite")
	store, err := OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	session, err := store.CreateAgentSession(
		ctx,
		CreateAgentSessionInput{
			ClientRequestID: "plan-session",
			RequestHash:     "plan-session-hash",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	execution, err := store.CreateAgentSendRun(
		ctx,
		CreateAgentSendRunInput{
			SessionID:       session.ID,
			ClientRequestID: "plan-run",
			RequestHash:     "plan-run-hash",
			UserMessageID:   "plan-user",
			UserParts:       []string{"帮我分步完成"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}

	initialPlan := testPlanSnapshot(1, domain.PlanStepInProgress)
	if err := store.SaveAgentPlan(
		ctx,
		core.SaveAgentPlanRecord{
			RunID: execution.Run.ID,
			Plan:  initialPlan,
		},
	); err != nil {
		t.Fatal(err)
	}
	if err := store.CompleteAgentModelStep(
		ctx,
		core.CompleteAgentModelStepRecord{
			RunID:  execution.Run.ID,
			StepID: execution.ModelStepID,
			Status: "completed",
			Text:   "第一步结果",
		},
	); err != nil {
		t.Fatal(err)
	}

	updatedPlan := testPlanSnapshot(2, domain.PlanStepCompleted)
	if err := store.SaveAgentPlan(
		ctx,
		core.SaveAgentPlanRecord{
			RunID: execution.Run.ID,
			Plan:  updatedPlan,
		},
	); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveAgentPlan(
		ctx,
		core.SaveAgentPlanRecord{
			RunID: execution.Run.ID,
			Plan:  testPlanSnapshot(1, domain.PlanStepPending),
		},
	); err != nil {
		t.Fatal(err)
	}

	detail, err := store.GetAgentSession(ctx, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	var (
		planPartID string
		planPart   domain.MessagePart
		textPart   domain.MessagePart
		planParts  int
	)
	for _, part := range detail.MessageParts {
		if part.MessageID != execution.Run.AssistantMessageID {
			continue
		}
		switch part.Type {
		case domain.PartPlan:
			planParts++
			planPartID = part.ID
			planPart = part
		case domain.PartText:
			textPart = part
		}
	}
	if planParts != 1 {
		t.Fatalf("plan part count = %d, want 1", planParts)
	}
	if planPart.Index != 0 {
		t.Fatalf("plan part index = %d, want 0", planPart.Index)
	}
	if planPart.Plan == nil ||
		planPart.Plan.Revision != updatedPlan.Revision ||
		planPart.Plan.Steps[0].Status != domain.PlanStepCompleted {
		t.Fatalf("plan part = %#v, want updated snapshot", planPart.Plan)
	}
	if textPart.Index != 2 || textPart.Text != "第一步结果" {
		t.Fatalf("text part = %#v, want index 2 after plan", textPart)
	}

	if err := store.SaveAgentPlan(
		ctx,
		core.SaveAgentPlanRecord{
			RunID: execution.Run.ID,
			Plan:  testPlanSnapshot(3, domain.PlanStepCompleted),
		},
	); err != nil {
		t.Fatal(err)
	}
	detail, err = store.GetAgentSession(ctx, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range detail.MessageParts {
		if part.Type == domain.PartPlan && part.ID != planPartID {
			t.Fatalf("plan part id changed from %q to %q", planPartID, part.ID)
		}
	}

	if err := store.FinalizeAgentRun(
		ctx,
		core.FinalizeRunRecord{
			RunID:              execution.Run.ID,
			Status:             domain.RunCompleted,
			AssistantPartID:    execution.AssistantPartID,
			AssistantText:      "第一步结果",
			ReasoningPartID:    execution.ReasoningPartID,
			MessageStatus:      domain.MessageComplete,
			PartStatus:         domain.PartComplete,
			TerminalEventType:  "run.completed",
			CompletedEventType: "run.completed",
		},
	); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	restored, err := reopened.GetAgentSession(ctx, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range restored.MessageParts {
		if part.Type != domain.PartPlan {
			continue
		}
		if part.ID != planPartID || part.Status != domain.PartComplete {
			t.Fatalf("restored plan part = %#v", part)
		}
		if part.Plan == nil || part.Plan.Revision != 3 {
			t.Fatalf("restored plan snapshot = %#v", part.Plan)
		}
		return
	}
	t.Fatal("restored session did not contain a plan part")
}

func testPlanSnapshot(
	revision int,
	firstStatus domain.PlanStepStatus,
) domain.AgentPlanSnapshot {
	return domain.AgentPlanSnapshot{
		PlanID:      "plan-1",
		Revision:    revision,
		Explanation: "先处理主要事项，再完成收尾。",
		Steps: []domain.AgentPlanStep{
			{
				ID:     "step-1",
				Title:  "处理主要事项",
				Status: firstStatus,
			},
			{
				ID:     "step-2",
				Title:  "完成收尾",
				Status: domain.PlanStepPending,
			},
		},
	}
}

func TestAgentPlanRejectsChangedPlanIDAndInterruptsPart(t *testing.T) {
	ctx := context.Background()
	store := openMemoryTestStore(t, ctx, "agent-plan-conflict.sqlite")
	session := createMemorySession(t, store, "agent-plan-conflict-session")
	execution, err := store.CreateAgentSendRun(
		ctx,
		CreateAgentSendRunInput{
			SessionID:       session.ID,
			ClientRequestID: "agent-plan-conflict-run",
			RequestHash:     "agent-plan-conflict-run-hash",
			UserMessageID:   "agent-plan-conflict-user",
			UserParts:       []string{"cancel this plan"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SaveAgentPlan(
		ctx,
		core.SaveAgentPlanRecord{
			RunID: execution.Run.ID,
			Plan:  testPlanSnapshot(1, domain.PlanStepInProgress),
		},
	); err != nil {
		t.Fatal(err)
	}

	conflict := testPlanSnapshot(2, domain.PlanStepCompleted)
	conflict.PlanID = "plan-2"
	err = store.SaveAgentPlan(
		ctx,
		core.SaveAgentPlanRecord{
			RunID: execution.Run.ID,
			Plan:  conflict,
		},
	)
	if !errors.Is(err, core.ErrAgentPlanConflict) {
		t.Fatalf("changed plan id error = %v, want ErrAgentPlanConflict", err)
	}

	if err := store.InterruptAgentRun(
		ctx,
		core.InterruptRunRecord{
			RunID:           execution.Run.ID,
			AssistantPartID: execution.AssistantPartID,
			ReasoningPartID: execution.ReasoningPartID,
			AgentError: domain.NewError(
				"AGENT_RUN_INTERRUPTED",
				"server",
				"interrupted",
				false,
			),
		},
	); err != nil {
		t.Fatal(err)
	}
	detail, err := store.GetAgentSession(ctx, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range detail.MessageParts {
		if part.Type != domain.PartPlan {
			continue
		}
		if part.Status != domain.PartInterrupted {
			t.Fatalf("interrupted plan status = %q", part.Status)
		}
		return
	}
	t.Fatal("interrupted session did not contain a plan part")
}
