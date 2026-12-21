package store

import (
	"context"
	"database/sql"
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
