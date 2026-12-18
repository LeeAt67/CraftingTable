package integration

import (
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/leeat/craftingtable/server/testkit"
)

func createPersistenceTestRun(
	t *testing.T,
	db *testkit.SQLiteStore,
	prefix string,
) testkit.RunExecution {
	t.Helper()
	session, err := db.CreateAgentSession(
		context.Background(),
		testkit.CreateAgentSessionInput{
			ClientRequestID: prefix + "-session",
			RequestHash:     prefix + "-session-hash",
		},
	)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	execution, err := db.CreateAgentSendRun(
		context.Background(),
		testkit.CreateAgentSendRunInput{
			SessionID:       session.ID,
			ClientRequestID: prefix + "-send",
			RequestHash:     prefix + "-send-hash",
			UserMessageID:   prefix + "-user",
			UserParts:       []string{"tool persistence"},
		},
	)
	if err != nil {
		t.Fatalf("create run: %v", err)
	}
	return execution
}

func TestCompleteAgentModelStepPersistsTerminalStatusAndErrorCode(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "complete-model-step.sqlite")
	db, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	execution := createPersistenceTestRun(t, db, "complete-model-step")

	if err := db.CompleteAgentModelStep(
		ctx,
		testkit.CompleteAgentModelStepRecord{
			RunID:     execution.Run.ID,
			StepID:    execution.ModelStepID,
			Status:    "failed",
			ErrorCode: "RUNTIME_MAX_STEPS",
		},
	); err != nil {
		t.Fatalf("CompleteAgentModelStep() error = %v", err)
	}

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var status string
	var errorCode sql.NullString
	if err := raw.QueryRowContext(
		ctx,
		`SELECT status, error_code FROM agent_steps WHERE id = ?`,
		execution.ModelStepID,
	).Scan(&status, &errorCode); err != nil {
		t.Fatal(err)
	}
	if status != "failed" ||
		!errorCode.Valid ||
		errorCode.String != "RUNTIME_MAX_STEPS" {
		t.Fatalf(
			"stored model step status=%q errorCode=%q, want failed/RUNTIME_MAX_STEPS",
			status,
			errorCode.String,
		)
	}
}

func TestAgentModelStepTextsAndToolStepsPreserveSourceOrder(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "interleaved-parts.sqlite")
	db, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	execution := createPersistenceTestRun(t, db, "interleaved-parts")

	if err := db.CompleteAgentModelStep(
		ctx,
		testkit.CompleteAgentModelStepRecord{
			RunID:  execution.Run.ID,
			StepID: execution.ModelStepID,
			Status: "completed",
			Text:   "第一段",
		},
	); err != nil {
		t.Fatalf("complete first model step: %v", err)
	}
	toolStep, err := db.CreateAgentToolCall(
		ctx,
		testkit.BeginAgentToolCallRecord{
			InvocationID:   "interleaved-tool",
			RunID:          execution.Run.ID,
			ParentStepID:   execution.ModelStepID,
			ProviderCallID: "interleaved-call",
			ToolName:       "today_search",
			ToolVersion:    "1.0.0",
			Arguments:      json.RawMessage(`{"query":"今天"}`),
		},
	)
	if err != nil {
		t.Fatalf("create interleaved tool call: %v", err)
	}
	secondModelStep, err := db.CreateAgentModelStep(
		ctx,
		testkit.CreateAgentModelStepRecord{RunID: execution.Run.ID},
	)
	if err != nil {
		t.Fatalf("create second model step: %v", err)
	}
	if err := db.CompleteAgentModelStep(
		ctx,
		testkit.CompleteAgentModelStepRecord{
			RunID:  execution.Run.ID,
			StepID: secondModelStep.ID,
			Status: "completed",
			Text:   "第二段",
		},
	); err != nil {
		t.Fatalf("complete second model step: %v", err)
	}
	if err := db.FinalizeAgentRun(
		ctx,
		testkit.FinalizeAgentRunInput{
			RunID:              execution.Run.ID,
			Status:             testkit.RunCompleted,
			AssistantPartID:    execution.AssistantPartID,
			AssistantText:      "第一段\n\n第二段",
			ReasoningPartID:    execution.ReasoningPartID,
			MessageStatus:      testkit.MessageComplete,
			PartStatus:         testkit.PartComplete,
			TerminalEventType:  "run.completed",
			CompletedEventType: "run.completed",
		},
	); err != nil {
		t.Fatalf("finalize interleaved run: %v", err)
	}

	detail, err := db.GetAgentSession(ctx, execution.Run.SessionID)
	if err != nil {
		t.Fatalf("get session detail: %v", err)
	}
	texts := make([]string, 0, 2)
	indexes := make([]int, 0, 2)
	for _, part := range detail.MessageParts {
		if part.Type != "text" ||
			part.MessageID != execution.Run.AssistantMessageID {
			continue
		}
		texts = append(texts, part.Text)
		indexes = append(indexes, part.Index)
	}
	if len(texts) != 2 || texts[0] != "第一段" || texts[1] != "第二段" {
		t.Fatalf("text parts = %#v, want first/second segment", texts)
	}
	if indexes[0] != 1 || indexes[1] != secondModelStep.Index+1 {
		t.Fatalf("text part indexes = %#v", indexes)
	}
	if len(detail.ToolInvocations) != 1 {
		t.Fatalf("tool invocations = %d, want 1", len(detail.ToolInvocations))
	}
	if detail.ToolInvocations[0].StepIndex != toolStep.Index {
		t.Fatalf(
			"tool step index = %d, want %d",
			detail.ToolInvocations[0].StepIndex,
			toolStep.Index,
		)
	}
}

func TestMigration005AddsToolStepsAndInvocations(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "tool-migration.sqlite")
	store, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	columns := map[string]bool{}
	rows, err := db.QueryContext(ctx, `PRAGMA table_info('agent_steps')`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var (
			cid        int
			name       string
			columnType string
			notNull    int
			defaultVal sql.NullString
			primaryKey int
		)
		if err := rows.Scan(
			&cid,
			&name,
			&columnType,
			&notNull,
			&defaultVal,
			&primaryKey,
		); err != nil {
			t.Fatal(err)
		}
		columns[name] = true
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"kind", "parent_step_id", "error_code"} {
		if !columns[name] {
			t.Fatalf("agent_steps missing column %q", name)
		}
	}
	var invocationTable int
	if err := db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM sqlite_master
		 WHERE type = 'table' AND name = 'agent_tool_invocations'`,
	).Scan(&invocationTable); err != nil {
		t.Fatal(err)
	}
	if invocationTable != 1 {
		t.Fatal("agent_tool_invocations table was not created")
	}
	var checksum string
	if err := db.QueryRowContext(
		ctx,
		`SELECT checksum FROM schema_migrations WHERE name = '005_agent_tools.sql'`,
	).Scan(&checksum); err != nil {
		t.Fatal(err)
	}
	if len(checksum) != 64 {
		t.Fatalf("migration checksum = %q", checksum)
	}
}

func TestCreateAgentToolCallPersistsStepAndInvocationAtomically(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "create-tool-call.sqlite")
	db, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	execution := createPersistenceTestRun(t, db, "create-tool")

	if execution.ModelStepID == "" {
		t.Fatal("RunExecution.ModelStepID is empty")
	}
	input := testkit.BeginAgentToolCallRecord{
		InvocationID:   "tool-invocation-fixed",
		RunID:          execution.Run.ID,
		ParentStepID:   execution.ModelStepID,
		ProviderCallID: "provider-call-1",
		ToolName:       "today_search",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{"query":"agent"}`),
		ArgumentsHash:  "hash-1",
	}
	step, err := db.CreateAgentToolCall(ctx, input)
	if err != nil {
		t.Fatalf("CreateAgentToolCall() error = %v", err)
	}
	if step.ID == "" || step.Index != 1 || step.Kind != "tool" {
		t.Fatalf("tool step = %#v", step)
	}

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var (
		kind           string
		parentStepID   string
		invocationID   string
		invocationStep string
		toolName       string
	)
	if err := raw.QueryRowContext(
		ctx,
		`SELECT kind, parent_step_id FROM agent_steps WHERE id = ?`,
		step.ID,
	).Scan(&kind, &parentStepID); err != nil {
		t.Fatal(err)
	}
	if kind != "tool" || parentStepID != execution.ModelStepID {
		t.Fatalf("stored step kind=%q parent=%q", kind, parentStepID)
	}
	if err := raw.QueryRowContext(
		ctx,
		`SELECT id, step_id, tool_name FROM agent_tool_invocations
		 WHERE run_id = ? AND provider_call_id = ?`,
		execution.Run.ID,
		input.ProviderCallID,
	).Scan(&invocationID, &invocationStep, &toolName); err != nil {
		t.Fatal(err)
	}
	if invocationID != input.InvocationID ||
		invocationStep != step.ID ||
		toolName != "today_search" {
		t.Fatalf("invocation id=%q step=%q tool=%q",
			invocationID, invocationStep, toolName)
	}
	detail, err := db.GetAgentSession(ctx, execution.Run.SessionID)
	if err != nil {
		t.Fatalf("get session detail: %v", err)
	}
	if len(detail.ToolInvocations) != 1 {
		t.Fatalf("session tool invocations = %d, want 1",
			len(detail.ToolInvocations))
	}
	if detail.ToolInvocations[0].ID != input.InvocationID {
		t.Fatalf("session invocation id = %q, want %q",
			detail.ToolInvocations[0].ID, input.InvocationID)
	}

	_, err = db.CreateAgentToolCall(ctx, input)
	if err == nil {
		t.Fatal("duplicate provider call ID was accepted")
	}
	var stepCount int
	if err := raw.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_steps WHERE run_id = ?`,
		execution.Run.ID,
	).Scan(&stepCount); err != nil {
		t.Fatal(err)
	}
	if stepCount != 2 {
		t.Fatalf("step count after duplicate = %d, want 2", stepCount)
	}
}

func TestCompleteAgentToolCallPersistsResultAndTerminalStepAtomically(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "complete-tool-call.sqlite")
	db, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	execution := createPersistenceTestRun(t, db, "complete-tool")
	step, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          execution.Run.ID,
		ParentStepID:   execution.ModelStepID,
		ProviderCallID: "provider-call-2",
		ToolName:       "today_get_item",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{"id":"item-1"}`),
		ArgumentsHash:  "hash-2",
	})
	if err != nil {
		t.Fatal(err)
	}
	result := testkit.ToolResult{
		CallID: "call-2",
		Content: []testkit.ToolResultContent{{
			Type: "json",
			JSON: map[string]any{"id": "item-1"},
		}},
		EncodedBytes: 42,
		CreatedAt:    "2026-11-06T00:00:00Z",
	}
	if err := db.CompleteAgentToolCall(
		ctx,
		testkit.CompleteAgentToolCallRecord{
			RunID:        execution.Run.ID,
			StepID:       step.ID,
			Result:       result,
			EncodedBytes: 42,
		},
	); err != nil {
		t.Fatalf("CompleteAgentToolCall() error = %v", err)
	}

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var (
		resultJSON      string
		resultIsError   bool
		resultTruncated bool
		encodedBytes    int
		stepStatus      string
	)
	if err := raw.QueryRowContext(
		ctx,
		`SELECT result_json, result_is_error, result_truncated, encoded_bytes
		 FROM agent_tool_invocations WHERE step_id = ?`,
		step.ID,
	).Scan(
		&resultJSON,
		&resultIsError,
		&resultTruncated,
		&encodedBytes,
	); err != nil {
		t.Fatal(err)
	}
	if err := raw.QueryRowContext(
		ctx,
		`SELECT status FROM agent_steps WHERE id = ?`,
		step.ID,
	).Scan(&stepStatus); err != nil {
		t.Fatal(err)
	}
	if resultIsError || resultTruncated || encodedBytes != 42 ||
		stepStatus != "completed" {
		t.Fatalf(
			"stored result error=%v truncated=%v bytes=%d step=%q",
			resultIsError,
			resultTruncated,
			encodedBytes,
			stepStatus,
		)
	}
	var decoded map[string]any
	if err := json.Unmarshal([]byte(resultJSON), &decoded); err != nil {
		t.Fatalf("result_json is invalid: %v", err)
	}
}

func TestCompleteAgentToolCallPersistsRequestedTerminalStatus(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "complete-tool-status.sqlite")
	db, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	execution := createPersistenceTestRun(t, db, "complete-tool-status")

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()

	stepStatus := func(stepID string) string {
		var status string
		if err := raw.QueryRowContext(
			ctx,
			`SELECT status FROM agent_steps WHERE id = ?`,
			stepID,
		).Scan(&status); err != nil {
			t.Fatal(err)
		}
		return status
	}

	cancelledStep, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          execution.Run.ID,
		ParentStepID:   execution.ModelStepID,
		ProviderCallID: "provider-call-status-cancelled",
		ToolName:       "ask_question",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{"question":"keep going?"}`),
		ArgumentsHash:  "hash-status-cancelled",
	})
	if err != nil {
		t.Fatal(err)
	}
	cancelledResult := testkit.ToolResult{
		IsError: true,
		Error: &testkit.ToolError{
			Code:    "TOOL_CANCELLED",
			Kind:    "tool",
			Message: "cancelled",
		},
	}
	if err := db.CompleteAgentToolCall(
		ctx,
		testkit.CompleteAgentToolCallRecord{
			RunID:  execution.Run.ID,
			StepID: cancelledStep.ID,
			Status: "cancelled",
			Result: cancelledResult,
		},
	); err != nil {
		t.Fatalf("CompleteAgentToolCall(cancelled) error = %v", err)
	}
	if stored := stepStatus(cancelledStep.ID); stored != "cancelled" {
		t.Fatalf("cancelled tool step status = %q, want cancelled", stored)
	}

	fallbackStep, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          execution.Run.ID,
		ParentStepID:   execution.ModelStepID,
		ProviderCallID: "provider-call-status-fallback",
		ToolName:       "today_search",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{}`),
		ArgumentsHash:  "hash-status-fallback",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.CompleteAgentToolCall(
		ctx,
		testkit.CompleteAgentToolCallRecord{
			RunID:  execution.Run.ID,
			StepID: fallbackStep.ID,
			Result: testkit.ToolResult{
				IsError: true,
				Error: &testkit.ToolError{
					Code:    "TOOL_EXECUTION_FAILED",
					Kind:    "tool",
					Message: "failed",
				},
			},
		},
	); err != nil {
		t.Fatalf("CompleteAgentToolCall(fallback) error = %v", err)
	}
	if stored := stepStatus(fallbackStep.ID); stored != "failed" {
		t.Fatalf("fallback tool step status = %q, want failed", stored)
	}

	completedStep, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          execution.Run.ID,
		ParentStepID:   execution.ModelStepID,
		ProviderCallID: "provider-call-status-completed",
		ToolName:       "today_search",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{}`),
		ArgumentsHash:  "hash-status-completed",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.CompleteAgentToolCall(
		ctx,
		testkit.CompleteAgentToolCallRecord{
			RunID:  execution.Run.ID,
			StepID: completedStep.ID,
			Status: "completed",
			Result: testkit.ToolResult{},
		},
	); err != nil {
		t.Fatalf("CompleteAgentToolCall(completed) error = %v", err)
	}
	if stored := stepStatus(completedStep.ID); stored != "completed" {
		t.Fatalf("completed tool step status = %q, want completed", stored)
	}

	invalidStep, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          execution.Run.ID,
		ParentStepID:   execution.ModelStepID,
		ProviderCallID: "provider-call-status-invalid",
		ToolName:       "today_search",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{}`),
		ArgumentsHash:  "hash-status-invalid",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.CompleteAgentToolCall(
		ctx,
		testkit.CompleteAgentToolCallRecord{
			RunID:  execution.Run.ID,
			StepID: invalidStep.ID,
			Status: "running",
			Result: testkit.ToolResult{},
		},
	); err == nil {
		t.Fatal("non-terminal tool status was accepted")
	}
	if stored := stepStatus(invalidStep.ID); stored != "running" {
		t.Fatalf("invalid tool step status = %q, want running", stored)
	}
}

func TestFinalizeAndRecoveryCloseAllRunningToolSteps(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "close-tool-steps.sqlite")
	db, err := testkit.OpenSQLite(
		ctx,
		path,
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	execution := createPersistenceTestRun(t, db, "close-tool")
	modelStep, err := db.CreateAgentModelStep(
		ctx,
		testkit.CreateAgentModelStepRecord{RunID: execution.Run.ID},
	)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          execution.Run.ID,
		ParentStepID:   modelStep.ID,
		ProviderCallID: "provider-call-3",
		ToolName:       "today_summary",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{}`),
		ArgumentsHash:  "hash-3",
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.FinalizeAgentRun(
		ctx,
		testkit.FinalizeAgentRunInput{
			RunID:           execution.Run.ID,
			Status:          testkit.RunCompleted,
			AssistantPartID: execution.AssistantPartID,
			AssistantText:   "done",
			MessageStatus:   testkit.MessageComplete,
			PartStatus:      testkit.PartComplete,
		},
	); err != nil {
		t.Fatal(err)
	}

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var running int
	if err := raw.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_steps
		 WHERE run_id = ? AND status = 'running'`,
		execution.Run.ID,
	).Scan(&running); err != nil {
		t.Fatal(err)
	}
	if running != 0 {
		t.Fatalf("running steps after finalize = %d, want 0", running)
	}
	var terminal int
	if err := raw.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_steps
		 WHERE run_id = ? AND status = 'completed'`,
		execution.Run.ID,
	).Scan(&terminal); err != nil {
		t.Fatal(err)
	}
	if terminal != 3 {
		t.Fatalf("completed steps = %d, want 3", terminal)
	}

	recoveryRun := createPersistenceTestRun(t, db, "recovery-tool")
	if _, err := db.CreateAgentToolCall(ctx, testkit.BeginAgentToolCallRecord{
		RunID:          recoveryRun.Run.ID,
		ParentStepID:   recoveryRun.ModelStepID,
		ProviderCallID: "provider-call-4",
		ToolName:       "today_summary",
		ToolVersion:    "1.0.0",
		Arguments:      json.RawMessage(`{}`),
		ArgumentsHash:  "hash-4",
	}); err != nil {
		t.Fatal(err)
	}
	count, err := db.RecoverInterruptedAgentRuns(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("recovery count = %d, want 1", count)
	}
	if err := raw.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_steps
		 WHERE run_id = ? AND status = 'running'`,
		recoveryRun.Run.ID,
	).Scan(&running); err != nil {
		t.Fatal(err)
	}
	if running != 0 {
		t.Fatalf("running steps after recovery = %d, want 0", running)
	}
}
