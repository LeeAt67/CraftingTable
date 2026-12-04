package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/leeat/craftingtable/server/testkit"
)

func TestSessionDetailReturnsToolInvocationAudit(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "tool-history.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	startAt := "2026-11-06T09:00:00Z"
	item, err := db.CreateItem(
		ctx,
		todayCreateInput("Tool history item", &startAt, nil),
	)
	if err != nil {
		t.Fatal(err)
	}
	provider := &toolHTTPProvider{}
	provider.handler = func(
		index int,
		_ testkit.ModelRequest,
		w http.ResponseWriter,
	) {
		if index == 0 {
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:   "call-history",
				Name: "today_search",
				Arguments: `{"date":"2026-11-06",` +
					`"timezone":"Asia/Shanghai","query":"history"}`,
			}))
			return
		}
		_, _ = io.WriteString(w, textScript("已读取工具历史。"))
	}
	server := httptest.NewServer(provider)
	defer server.Close()

	config := testkit.DefaultRuntimeConfig()
	config.MaxModelSteps = 3
	config.MaxToolCalls = 4
	service := createTodayToolService(t, db, server.URL+"/v1", config)
	run := sendToolTestMessage(t, service, "tool-history")
	waitForFinish(t, service, run.SessionID, run.RunID)

	detail, err := service.GetSession(ctx, run.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.ToolInvocations) != 1 {
		t.Fatalf(
			"tool invocations = %d, want 1",
			len(detail.ToolInvocations),
		)
	}
	invocation := detail.ToolInvocations[0]
	if invocation.RunID != run.RunID ||
		invocation.AssistantMessageID != run.AssistantMessageID ||
		invocation.ProviderCallID != "call-history" ||
		invocation.ToolName != "today_search" ||
		invocation.ToolVersion != "1.0.0" ||
		invocation.Status != "completed" ||
		invocation.IsError ||
		invocation.Truncated {
		t.Fatalf("unexpected tool invocation: %#v", invocation)
	}
	if !bytes.Contains(invocation.Arguments, []byte("2026-11-06")) {
		t.Fatalf("arguments were not restored: %s", invocation.Arguments)
	}
	if !bytes.Contains(invocation.Result, []byte(item.Title)) {
		t.Fatalf("result was not restored: %s", invocation.Result)
	}
	if invocation.CreatedAt == "" || invocation.FinishedAt == nil {
		t.Fatalf("tool timestamps were not restored: %#v", invocation)
	}
}

func TestSessionDetailRestoresFailedTruncatedAndInterruptedTools(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "tool-history-terminal.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	failedRun := createPersistenceTestRun(t, db, "history-failed")
	failedStep, err := db.CreateAgentToolCall(
		ctx,
		testkit.BeginAgentToolCallRecord{
			RunID:          failedRun.Run.ID,
			ParentStepID:   failedRun.ModelStepID,
			ProviderCallID: "failed-call",
			ToolName:       "today_search",
			ToolVersion:    "1.0.0",
			Arguments:      json.RawMessage(`{"date":"2026-11-06"}`),
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.CompleteAgentToolCall(
		ctx,
		testkit.CompleteAgentToolCallRecord{
			RunID:  failedRun.Run.ID,
			StepID: failedStep.ID,
			Result: testkit.ToolResult{
				IsError: true,
				Error: &testkit.ToolError{
					Code:      "TOOL_NOT_FOUND",
					Kind:      "not_found",
					Message:   "工具不存在",
					Retryable: false,
				},
				Truncated:    true,
				EncodedBytes: 64,
			},
		},
	); err != nil {
		t.Fatal(err)
	}
	failedDetail, err := db.GetAgentSession(ctx, failedRun.Run.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if len(failedDetail.ToolInvocations) != 1 {
		t.Fatalf("failed invocations = %d", len(failedDetail.ToolInvocations))
	}
	failed := failedDetail.ToolInvocations[0]
	if failed.Status != "failed" ||
		!failed.IsError ||
		!failed.Truncated ||
		failed.ErrorCode == nil ||
		*failed.ErrorCode != "TOOL_NOT_FOUND" ||
		!bytes.Contains(failed.Result, []byte("TOOL_NOT_FOUND")) {
		t.Fatalf("failed tool was not restored: %#v", failed)
	}

	interruptedRun := createPersistenceTestRun(t, db, "history-interrupted")
	if _, err := db.CreateAgentToolCall(
		ctx,
		testkit.BeginAgentToolCallRecord{
			RunID:          interruptedRun.Run.ID,
			ParentStepID:   interruptedRun.ModelStepID,
			ProviderCallID: "interrupted-call",
			ToolName:       "today_summary",
			ToolVersion:    "1.0.0",
			Arguments:      json.RawMessage(`{"date":"2026-11-06"}`),
		},
	); err != nil {
		t.Fatal(err)
	}
	if err := db.InterruptAgentRun(
		ctx,
		testkit.InterruptAgentRunInput{
			RunID:           interruptedRun.Run.ID,
			AssistantPartID: interruptedRun.AssistantPartID,
			AssistantText:   "",
			AgentError: testkit.NewAgentError(
				"AGENT_RUN_INTERRUPTED",
				"server",
				"运行已中断",
				true,
			),
		},
	); err != nil {
		t.Fatal(err)
	}
	interruptedDetail, err := db.GetAgentSession(
		ctx,
		interruptedRun.Run.SessionID,
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(interruptedDetail.ToolInvocations) != 1 {
		t.Fatalf(
			"interrupted invocations = %d",
			len(interruptedDetail.ToolInvocations),
		)
	}
	interrupted := interruptedDetail.ToolInvocations[0]
	if interrupted.Status != "interrupted" || interrupted.FinishedAt == nil {
		t.Fatalf("interrupted tool was not restored: %#v", interrupted)
	}
}
