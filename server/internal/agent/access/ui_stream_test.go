package access

import (
	"encoding/json"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
)

func TestUIToolCallEventsPreserveAuditFields(t *testing.T) {
	start := uiPartFromStreamChunk(core.StreamChunk{
		Kind:          core.StreamToolCallStart,
		PartID:        "step-tool-1",
		ToolCallID:    "provider-call-1",
		ToolName:      "today_search",
		ToolVersion:   "1.0.0",
		ToolArguments: json.RawMessage(`{"date":"2026-11-06"}`),
	})
	if start == nil || start.UIStreamType() != "tool-call-start" {
		t.Fatalf("start part = %#v", start)
	}
	startJSON, err := start.UIStreamJSON()
	if err != nil {
		t.Fatal(err)
	}
	var startPayload map[string]any
	if err := json.Unmarshal(startJSON, &startPayload); err != nil {
		t.Fatal(err)
	}
	if startPayload["id"] != "step-tool-1" ||
		startPayload["toolCallId"] != "provider-call-1" ||
		startPayload["toolName"] != "today_search" ||
		startPayload["toolVersion"] != "1.0.0" {
		t.Fatalf("start payload = %#v", startPayload)
	}

	result := uiPartFromStreamChunk(core.StreamChunk{
		Kind:          core.StreamToolCallResult,
		PartID:        "step-tool-1",
		ToolCallID:    "provider-call-1",
		ToolName:      "today_search",
		ToolVersion:   "1.0.0",
		ToolArguments: json.RawMessage(`{"date":"2026-11-06"}`),
		ToolResult: &core.ToolResult{
			Content: []core.ToolResultContent{{
				Type: "text",
				Text: "found",
			}},
			EncodedBytes: 7,
		},
	})
	if result == nil || result.UIStreamType() != "tool-call-result" {
		t.Fatalf("result part = %#v", result)
	}
	resultJSON, err := result.UIStreamJSON()
	if err != nil {
		t.Fatal(err)
	}
	var resultPayload map[string]any
	if err := json.Unmarshal(resultJSON, &resultPayload); err != nil {
		t.Fatal(err)
	}
	if resultPayload["id"] != "step-tool-1" ||
		resultPayload["toolName"] != "today_search" ||
		resultPayload["status"] != "completed" {
		t.Fatalf("result payload = %#v", resultPayload)
	}
	resultValue, ok := resultPayload["result"].(map[string]any)
	if !ok || resultValue["encodedBytes"] != float64(7) {
		t.Fatalf("result value = %#v", resultPayload["result"])
	}
}
