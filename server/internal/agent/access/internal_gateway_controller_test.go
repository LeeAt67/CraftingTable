package access

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
	"github.com/leeat/craftingtable/server/internal/platform/store"
)

const internalGatewayTestToken = "test-token"

type gatewayFixture struct {
	t      *testing.T
	ctx    context.Context
	sqlite *store.SQLiteStore
	server *httptest.Server
}

type gatewayResponse[T any] struct {
	Data T `json:"data"`
}

type gatewayErrorResponse struct {
	Error struct {
		Code string `json:"code"`
	} `json:"error"`
}

type gatewayCreateRunResult struct {
	RunID              string `json:"runId"`
	SessionID          string `json:"sessionId"`
	UserMessageID      string `json:"userMessageId"`
	AssistantMessageID string `json:"assistantMessageId"`
	AssistantPartID    string `json:"assistantPartId"`
	ReasoningPartID    string `json:"reasoningPartId"`
	InitialModelStepID string `json:"initialModelStepId"`
	Status             string `json:"status"`
	Replayed           bool   `json:"replayed"`
}

type gatewaySessionDetail struct {
	Messages []struct {
		ID     string `json:"id"`
		Role   string `json:"role"`
		Status string `json:"status"`
		Seq    int    `json:"seq"`
		Parts  []gatewayPart
	} `json:"messages"`
	MessageParts    []gatewayPart `json:"messageParts"`
	ToolInvocations []struct {
		ID           string `json:"id"`
		StepIndex    int    `json:"stepIndex"`
		SkillName    string `json:"skillName"`
		SkillVersion string `json:"skillVersion"`
		Status       string `json:"status"`
	} `json:"toolInvocations"`
}

type gatewayPart struct {
	ID        string `json:"id"`
	MessageID string `json:"messageId"`
	Index     int    `json:"index"`
	Type      string `json:"type"`
	Status    string `json:"status"`
	Content   struct {
		Type string `json:"type"`
		Text string `json:"text"`
		Plan *struct {
			PlanID      string `json:"planId"`
			Revision    int    `json:"revision"`
			Explanation string `json:"explanation"`
			Steps       []struct {
				ID     string `json:"id"`
				Title  string `json:"title"`
				Status string `json:"status"`
			} `json:"steps"`
		} `json:"plan"`
	} `json:"content"`
}

func newGatewayFixture(t *testing.T) *gatewayFixture {
	t.Helper()
	ctx := context.Background()
	sqlite, err := store.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "internal-gateway.sqlite"),
	)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() {
		if err := sqlite.Close(); err != nil {
			t.Errorf("close sqlite: %v", err)
		}
	})

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	router := httpapi.NewRouter(logger)
	NewInternalGatewayController(
		sqlite,
		internalGatewayTestToken,
		logger,
	).Register(router)
	server := httptest.NewServer(router.Handler())
	t.Cleanup(server.Close)

	return &gatewayFixture{
		t:      t,
		ctx:    ctx,
		sqlite: sqlite,
		server: server,
	}
}

func (f *gatewayFixture) request(
	method string,
	path string,
	token string,
	body any,
	target any,
) int {
	f.t.Helper()
	var requestBody io.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			f.t.Fatalf("marshal request: %v", err)
		}
		requestBody = bytes.NewReader(payload)
	}
	request, err := http.NewRequestWithContext(
		f.ctx,
		method,
		f.server.URL+path,
		requestBody,
	)
	if err != nil {
		f.t.Fatalf("create request: %v", err)
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		request.Header.Set("X-CraftingTable-Internal-Token", token)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		f.t.Fatalf("send request: %v", err)
	}
	defer response.Body.Close()
	if target != nil {
		if err := json.NewDecoder(response.Body).Decode(target); err != nil {
			f.t.Fatalf("decode response: %v", err)
		}
	}
	return response.StatusCode
}

func (f *gatewayFixture) createSession(clientRequestID string) domain.Session {
	f.t.Helper()
	session, err := f.sqlite.CreateAgentSession(
		f.ctx,
		core.CreateSessionRecord{
			ClientRequestID: clientRequestID,
			RequestHash:     clientRequestID + "-hash",
		},
	)
	if err != nil {
		f.t.Fatalf("create session: %v", err)
	}
	return session
}

func TestInternalGatewayRejectsBadToken(t *testing.T) {
	fixture := newGatewayFixture(t)

	for name, token := range map[string]string{
		"missing": "",
		"wrong":   "wrong-token",
	} {
		t.Run(name, func(t *testing.T) {
			status := fixture.request(
				http.MethodGet,
				"/internal/agent/session/list",
				token,
				nil,
				&gatewayErrorResponse{},
			)
			if status != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", status)
			}
		})
	}
}

func TestInternalGatewayRejectsMissingSession(t *testing.T) {
	fixture := newGatewayFixture(t)

	status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       "missing-session",
			"clientRequestId": "request-missing-session",
			"userMessage": map[string]any{
				"id":   "user-message-missing-session",
				"text": "hello",
			},
		},
		&gatewayErrorResponse{},
	)
	if status != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", status)
	}
}

func TestInternalGatewayRunCreateIsIdempotent(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-idempotent")
	body := map[string]any{
		"sessionId":       session.ID,
		"clientRequestId": "request-idempotent",
		"userMessage": map[string]any{
			"id":   "user-message-idempotent",
			"text": "same request",
		},
	}

	var first gatewayResponse[gatewayCreateRunResult]
	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		body,
		&first,
	); status != http.StatusOK {
		t.Fatalf("first status = %d, want 200", status)
	}
	var second gatewayResponse[gatewayCreateRunResult]
	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		body,
		&second,
	); status != http.StatusOK {
		t.Fatalf("second status = %d, want 200", status)
	}
	if first.Data.RunID == "" || second.Data.RunID != first.Data.RunID {
		t.Fatalf("run ids = %q and %q, want the same non-empty id",
			first.Data.RunID, second.Data.RunID)
	}
	if first.Data.Status != string(domain.RunRunning) ||
		second.Data.Status != string(domain.RunRunning) {
		t.Fatalf("run statuses = %q and %q, want running",
			first.Data.Status, second.Data.Status)
	}
	if first.Data.Replayed || !second.Data.Replayed {
		t.Fatalf("replayed flags = %t and %t, want false and true",
			first.Data.Replayed, second.Data.Replayed)
	}

	body["userMessage"] = map[string]any{
		"id":   "user-message-idempotent",
		"text": "different request",
	}
	var conflict gatewayErrorResponse
	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		body,
		&conflict,
	); status != http.StatusConflict {
		t.Fatalf("conflict status = %d, want 409", status)
	}
}

func TestInternalGatewayRetryReusesUserMessageAndAssistant(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-retry")
	var created gatewayResponse[gatewayCreateRunResult]
	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       session.ID,
			"clientRequestId": "request-retry-initial",
			"userMessage": map[string]any{
				"id":   "user-message-retry",
				"text": "retry me",
			},
		},
		&created,
	); status != http.StatusOK {
		t.Fatalf("create initial run status = %d, want 200", status)
	}
	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/complete",
		internalGatewayTestToken,
		map[string]any{
			"runId":         created.Data.RunID,
			"status":        "cancelled",
			"assistantText": "",
			"reasoningText": "",
		},
		nil,
	); status != http.StatusNoContent {
		t.Fatalf("cancel initial run status = %d, want 204", status)
	}

	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/retry",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":          session.ID,
			"assistantMessageId": created.Data.AssistantMessageID,
			"clientRequestId":    "request-retry-next",
		},
		nil,
	); status != http.StatusOK {
		t.Fatalf("retry run status = %d, want 200", status)
	}
	var retried gatewayResponse[gatewayCreateRunResult]
	if status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/retry",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":          session.ID,
			"assistantMessageId": created.Data.AssistantMessageID,
			"clientRequestId":    "request-retry-next",
		},
		&retried,
	); status != http.StatusOK {
		t.Fatalf("replay retry run status = %d, want 200", status)
	}
	if retried.Data.RunID == created.Data.RunID {
		t.Fatal("retry reused the terminal Run ID")
	}
	if retried.Data.UserMessageID != created.Data.UserMessageID {
		t.Fatalf(
			"retry user message = %q, want %q",
			retried.Data.UserMessageID,
			created.Data.UserMessageID,
		)
	}
	if retried.Data.AssistantMessageID != created.Data.AssistantMessageID {
		t.Fatalf(
			"retry assistant message = %q, want %q",
			retried.Data.AssistantMessageID,
			created.Data.AssistantMessageID,
		)
	}
}

func TestInternalGatewayPersistsRunPartsToolAndSession(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-persisted")

	var created gatewayResponse[gatewayCreateRunResult]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       session.ID,
			"clientRequestId": "request-persisted",
			"userMessage": map[string]any{
				"id":   "user-message-persisted",
				"text": "summarize today",
			},
		},
		&created,
	)
	if status != http.StatusOK {
		t.Fatalf("create run status = %d, want 200", status)
	}
	result := created.Data
	if result.RunID == "" ||
		result.SessionID != session.ID ||
		result.UserMessageID != "user-message-persisted" ||
		result.AssistantMessageID == "" ||
		result.AssistantPartID == "" ||
		result.ReasoningPartID == "" ||
		result.InitialModelStepID == "" {
		t.Fatalf("create run result = %#v", result)
	}

	status = fixture.request(
		http.MethodPost,
		"/internal/agent/run/update-parts",
		internalGatewayTestToken,
		map[string]any{
			"runId":         result.RunID,
			"assistantText": "intermediate answer",
			"reasoningText": "intermediate reasoning",
		},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("update parts status = %d, want 204", status)
	}

	var createdTool gatewayResponse[struct {
		StepID string `json:"stepId"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/tool-call/create",
		internalGatewayTestToken,
		map[string]any{
			"invocationId":   "tool-invocation-fixed",
			"runId":          result.RunID,
			"parentStepId":   result.InitialModelStepID,
			"providerCallId": "provider-call-1",
			"toolName":       "today_search",
			"toolVersion":    "1.0.0",
			"skillName":      "today",
			"skillVersion":   "1.0.0",
			"arguments":      map[string]any{"query": "today"},
		},
		&createdTool,
	)
	if status != http.StatusOK {
		t.Fatalf("create tool status = %d, want 200", status)
	}
	if createdTool.Data.StepID == "" {
		t.Fatalf("tool step id is empty")
	}

	var rejected gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/tool-call/create",
		internalGatewayTestToken,
		map[string]any{
			"invocationId":   " ",
			"runId":          result.RunID,
			"parentStepId":   result.InitialModelStepID,
			"providerCallId": "provider-call-empty-invocation",
			"toolName":       "today_search",
			"toolVersion":    "1.0.0",
			"skillName":      "today",
			"skillVersion":   "1.0.0",
			"arguments":      map[string]any{"query": "today"},
		},
		&rejected,
	)
	if status != http.StatusBadRequest ||
		rejected.Error.Code != "VALIDATION_ERROR" {
		t.Fatalf("empty invocation id status=%d code=%q",
			status, rejected.Error.Code)
	}

	status = fixture.request(
		http.MethodPost,
		"/internal/agent/tool-call/complete",
		internalGatewayTestToken,
		map[string]any{
			"runId":        result.RunID,
			"stepId":       createdTool.Data.StepID,
			"encodedBytes": 21,
			"result": map[string]any{
				"type":   "result",
				"output": map[string]any{"items": []any{}},
			},
		},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("complete tool status = %d, want 204", status)
	}

	status = fixture.request(
		http.MethodPost,
		"/internal/agent/run/complete",
		internalGatewayTestToken,
		map[string]any{
			"runId":         result.RunID,
			"status":        "completed",
			"assistantText": "final answer",
			"reasoningText": "",
		},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("complete run status = %d, want 204", status)
	}

	var detail gatewayResponse[gatewaySessionDetail]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/session/get?sessionId="+session.ID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK {
		t.Fatalf("get session status = %d, want 200", status)
	}
	var assistantMessageID string
	for _, message := range detail.Data.Messages {
		if message.Role == "assistant" && message.ID == result.AssistantMessageID {
			assistantMessageID = message.ID
			if message.Status != "complete" {
				t.Fatalf("assistant message status = %q, want complete", message.Status)
			}
		}
	}
	if assistantMessageID == "" {
		t.Fatalf("assistant message %q not found", result.AssistantMessageID)
	}
	var assistantText string
	for _, part := range detail.Data.MessageParts {
		if part.MessageID == assistantMessageID && part.Type == "text" {
			assistantText = part.Content.Text
		}
	}
	if assistantText != "final answer" {
		t.Fatalf("assistant text = %q, want final answer", assistantText)
	}
	if len(detail.Data.ToolInvocations) != 1 {
		t.Fatalf("tool invocation count = %d, want 1", len(detail.Data.ToolInvocations))
	}
	invocation := detail.Data.ToolInvocations[0]
	if invocation.ID != "tool-invocation-fixed" {
		t.Fatalf("invocation id = %q", invocation.ID)
	}
	if invocation.SkillName != "today" || invocation.SkillVersion != "1.0.0" {
		t.Fatalf("tool skill audit = %q/%q, want today/1.0.0",
			invocation.SkillName, invocation.SkillVersion)
	}
}

func TestInternalGatewayPersistsRequestedToolStatus(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-tool-status")

	var created gatewayResponse[gatewayCreateRunResult]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       session.ID,
			"clientRequestId": "request-tool-status",
			"userMessage": map[string]any{
				"id":   "user-message-tool-status",
				"text": "ask a question",
			},
		},
		&created,
	)
	if status != http.StatusOK {
		t.Fatalf("create run status = %d, want 200", status)
	}
	result := created.Data

	createTool := func(t *testing.T, providerCallID string) string {
		t.Helper()
		var createdTool gatewayResponse[struct {
			StepID string `json:"stepId"`
		}]
		status := fixture.request(
			http.MethodPost,
			"/internal/agent/tool-call/create",
			internalGatewayTestToken,
			map[string]any{
				"invocationId":   "tool-" + providerCallID,
				"runId":          result.RunID,
				"parentStepId":   result.InitialModelStepID,
				"providerCallId": providerCallID,
				"toolName":       "ask_question",
				"toolVersion":    "1.0.0",
				"skillName":      "agent",
				"skillVersion":   "1.0.0",
				"arguments":      map[string]any{"question": "继续吗？"},
			},
			&createdTool,
		)
		if status != http.StatusOK {
			t.Fatalf("create tool status = %d, want 200", status)
		}
		return createdTool.Data.StepID
	}

	completeTool := func(
		t *testing.T,
		request map[string]any,
	) int {
		t.Helper()
		return fixture.request(
			http.MethodPost,
			"/internal/agent/tool-call/complete",
			internalGatewayTestToken,
			request,
			nil,
		)
	}

	cancelledStep := createTool(t, "provider-call-cancelled")
	status = completeTool(t, map[string]any{
		"runId":        result.RunID,
		"stepId":       cancelledStep,
		"status":       "cancelled",
		"encodedBytes": 15,
		"result": map[string]any{
			"type": "error",
			"error": map[string]any{
				"code":    "TOOL_CANCELLED",
				"message": "cancelled",
			},
		},
	})
	if status != http.StatusNoContent {
		t.Fatalf("complete cancelled tool status = %d, want 204", status)
	}

	fallbackStep := createTool(t, "provider-call-fallback")
	status = completeTool(t, map[string]any{
		"runId":        result.RunID,
		"stepId":       fallbackStep,
		"encodedBytes": 18,
		"result": map[string]any{
			"type": "error",
			"error": map[string]any{
				"code":    "TOOL_EXECUTION_FAILED",
				"message": "failed",
			},
		},
	})
	if status != http.StatusNoContent {
		t.Fatalf("complete fallback tool status = %d, want 204", status)
	}

	invalidStep := createTool(t, "provider-call-invalid")
	var rejected gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/tool-call/complete",
		internalGatewayTestToken,
		map[string]any{
			"runId":        result.RunID,
			"stepId":       invalidStep,
			"status":       "running",
			"encodedBytes": 2,
			"result": map[string]any{
				"type":   "result",
				"output": map[string]any{},
			},
		},
		&rejected,
	)
	if status != http.StatusBadRequest ||
		rejected.Error.Code != "VALIDATION_ERROR" {
		t.Fatalf("invalid tool status = %d code=%q",
			status, rejected.Error.Code)
	}

	var detail gatewayResponse[gatewaySessionDetail]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/session/get?sessionId="+session.ID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK {
		t.Fatalf("get session status = %d, want 200", status)
	}
	statuses := map[string]string{}
	for _, invocation := range detail.Data.ToolInvocations {
		statuses[invocation.ID] = invocation.Status
	}
	if statuses["tool-provider-call-cancelled"] != "cancelled" {
		t.Fatalf("cancelled invocation status = %q",
			statuses["tool-provider-call-cancelled"])
	}
	if statuses["tool-provider-call-fallback"] != "failed" {
		t.Fatalf("fallback invocation status = %q",
			statuses["tool-provider-call-fallback"])
	}
}

func TestInternalGatewayPersistsOneTextPartPerModelStep(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-model-step-text")

	var created gatewayResponse[gatewayCreateRunResult]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       session.ID,
			"clientRequestId": "request-model-step-text",
			"userMessage": map[string]any{
				"id":   "user-message-model-step-text",
				"text": "保留正文边界",
			},
		},
		&created,
	)
	if status != http.StatusOK {
		t.Fatalf("create run status = %d, want 200", status)
	}
	result := created.Data

	status = fixture.request(
		http.MethodPost,
		"/internal/agent/model-step/complete",
		internalGatewayTestToken,
		map[string]any{
			"runId":  result.RunID,
			"stepId": result.InitialModelStepID,
			"status": "completed",
			"text":   "第一段",
		},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("complete first model step status = %d, want 204", status)
	}

	var secondStep gatewayResponse[struct {
		ID         string `json:"id"`
		StepNumber int    `json:"stepNumber"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/model-step/create",
		internalGatewayTestToken,
		map[string]any{"runId": result.RunID},
		&secondStep,
	)
	if status != http.StatusOK {
		t.Fatalf("create second model step status = %d, want 200", status)
	}
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/model-step/complete",
		internalGatewayTestToken,
		map[string]any{
			"runId":  result.RunID,
			"stepId": secondStep.Data.ID,
			"status": "completed",
			"text":   "第二段",
		},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("complete second model step status = %d, want 204", status)
	}

	var detail gatewayResponse[gatewaySessionDetail]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/session/get?sessionId="+session.ID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK {
		t.Fatalf("get session status = %d, want 200", status)
	}
	texts := make([]string, 0, 2)
	indexes := make([]int, 0, 2)
	for _, part := range detail.Data.MessageParts {
		if part.MessageID != result.AssistantMessageID || part.Type != "text" {
			continue
		}
		texts = append(texts, part.Content.Text)
		indexes = append(indexes, part.Index)
	}
	if len(texts) != 2 || texts[0] != "第一段" || texts[1] != "第二段" {
		t.Fatalf("model step text parts = %#v", texts)
	}
	if indexes[0] != 1 || indexes[1] != secondStep.Data.StepNumber+1 {
		t.Fatalf("model step text indexes = %#v", indexes)
	}
}

func TestInternalGatewayPersistsPlanSnapshotAndRestoresIt(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-plan")

	var created gatewayResponse[gatewayCreateRunResult]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/run/create",
		internalGatewayTestToken,
		map[string]any{
			"sessionId":       session.ID,
			"clientRequestId": "request-plan",
			"userMessage": map[string]any{
				"id":   "user-message-plan",
				"text": "分步处理",
			},
		},
		&created,
	)
	if status != http.StatusOK {
		t.Fatalf("create run status = %d, want 200", status)
	}
	result := created.Data
	plan := map[string]any{
		"planId":      "plan-1",
		"revision":    1,
		"explanation": "先确认，再整理。",
		"steps": []map[string]any{
			{"id": "step-1", "title": "确认", "status": "in_progress"},
			{"id": "step-2", "title": "整理", "status": "pending"},
		},
	}
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/plan/save",
		internalGatewayTestToken,
		map[string]any{"runId": result.RunID, "plan": plan},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("save plan status = %d, want 204", status)
	}

	plan["revision"] = 2
	plan["steps"] = []map[string]any{
		{"id": "step-1", "title": "确认", "status": "completed"},
		{"id": "step-2", "title": "整理", "status": "in_progress"},
	}
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/plan/save",
		internalGatewayTestToken,
		map[string]any{"runId": result.RunID, "plan": plan},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("update plan status = %d, want 204", status)
	}
	plan["revision"] = 1
	plan["steps"] = []map[string]any{
		{"id": "step-1", "title": "确认", "status": "in_progress"},
		{"id": "step-2", "title": "整理", "status": "pending"},
	}
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/plan/save",
		internalGatewayTestToken,
		map[string]any{"runId": result.RunID, "plan": plan},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("stale plan status = %d, want 204", status)
	}

	var conflict gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/plan/save",
		internalGatewayTestToken,
		map[string]any{
			"runId": result.RunID,
			"plan": map[string]any{
				"planId":   "plan-2",
				"revision": 3,
				"steps": []map[string]any{
					{"id": "step-1", "title": "确认", "status": "pending"},
				},
			},
		},
		&conflict,
	)
	if status != http.StatusConflict ||
		conflict.Error.Code != "AGENT_PLAN_CONFLICT" {
		t.Fatalf("changed plan id status=%d code=%q",
			status, conflict.Error.Code)
	}

	var rejected gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/plan/save",
		internalGatewayTestToken,
		map[string]any{
			"runId": result.RunID,
			"plan": map[string]any{
				"planId":   "plan-invalid",
				"revision": 1,
				"steps": []map[string]any{
					{"id": "step-1", "title": "确认", "status": "bad"},
				},
			},
		},
		&rejected,
	)
	if status != http.StatusBadRequest ||
		rejected.Error.Code != "VALIDATION_ERROR" {
		t.Fatalf("invalid plan status=%d code=%q",
			status, rejected.Error.Code)
	}

	var detail gatewayResponse[gatewaySessionDetail]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/session/get?sessionId="+session.ID,
		internalGatewayTestToken,
		nil,
		&detail,
	)
	if status != http.StatusOK {
		t.Fatalf("get session status = %d, want 200", status)
	}
	var planParts int
	for _, part := range detail.Data.MessageParts {
		if part.MessageID != result.AssistantMessageID ||
			part.Type != "plan" {
			continue
		}
		planParts++
		if part.Index != 0 || part.Content.Type != "plan" ||
			part.Content.Plan == nil {
			t.Fatalf("plan part = %#v", part)
		}
		if part.Content.Plan.PlanID != "plan-1" ||
			part.Content.Plan.Revision != 2 ||
			len(part.Content.Plan.Steps) != 2 ||
			part.Content.Plan.Steps[1].Status != "in_progress" {
			t.Fatalf("plan snapshot = %#v", part.Content.Plan)
		}
	}
	if planParts != 1 {
		t.Fatalf("plan part count = %d, want 1", planParts)
	}
}

func TestInternalGatewayMemoryEndpoints(t *testing.T) {
	fixture := newGatewayFixture(t)
	session := fixture.createSession("session-memory")
	otherSession := fixture.createSession("session-memory-other")

	var written gatewayResponse[domain.Memory]
	status := fixture.request(
		http.MethodPost,
		"/internal/agent/memory/write",
		internalGatewayTestToken,
		map[string]any{
			"sessionId": session.ID,
			"kind":      "preference",
			"key":       "style",
			"content":   "回答尽量简洁",
		},
		&written,
	)
	if status != http.StatusOK || written.Data.ID == "" {
		t.Fatalf("write memory status=%d data=%#v", status, written.Data)
	}

	var listed gatewayResponse[struct {
		Items []domain.Memory `json:"items"`
	}]
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/memory/list?sessionId="+session.ID+"&limit=5",
		internalGatewayTestToken,
		nil,
		&listed,
	)
	if status != http.StatusOK || len(listed.Data.Items) != 1 ||
		listed.Data.Items[0].Content != "回答尽量简洁" {
		t.Fatalf("list memory status=%d items=%#v",
			status, listed.Data.Items)
	}

	var searched gatewayResponse[struct {
		Items []domain.Memory `json:"items"`
	}]
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/memory/search",
		internalGatewayTestToken,
		map[string]any{
			"sessionId": session.ID,
			"query":     "简洁",
			"kind":      "preference",
			"limit":     5,
		},
		&searched,
	)
	if status != http.StatusOK || len(searched.Data.Items) != 1 {
		t.Fatalf("search memory status=%d items=%#v",
			status, searched.Data.Items)
	}

	var missing gatewayErrorResponse
	status = fixture.request(
		http.MethodPost,
		"/internal/agent/memory/delete",
		internalGatewayTestToken,
		map[string]any{
			"sessionId": otherSession.ID,
			"id":        written.Data.ID,
		},
		&missing,
	)
	if status != http.StatusNotFound ||
		missing.Error.Code != "AGENT_MEMORY_NOT_FOUND" {
		t.Fatalf("cross-session delete status=%d code=%q",
			status, missing.Error.Code)
	}

	status = fixture.request(
		http.MethodPost,
		"/internal/agent/memory/delete",
		internalGatewayTestToken,
		map[string]any{
			"sessionId": session.ID,
			"id":        written.Data.ID,
		},
		nil,
	)
	if status != http.StatusNoContent {
		t.Fatalf("delete memory status = %d, want 204", status)
	}
	status = fixture.request(
		http.MethodGet,
		"/internal/agent/memory/list?sessionId="+session.ID,
		internalGatewayTestToken,
		nil,
		&listed,
	)
	if status != http.StatusOK || len(listed.Data.Items) != 0 {
		t.Fatalf("memory list after delete status=%d items=%#v",
			status, listed.Data.Items)
	}
}
