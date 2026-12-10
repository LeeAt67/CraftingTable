import { beforeEach, describe, expect, it } from "vitest";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";

describe("AgentStore", () => {
  beforeEach(resetAgentStore);

  it("stores messages per session and merges parts by message and part id", () => {
    useAgentStore.getState().appendMessage("session-1", {
      id: "message-1",
      sessionId: "session-1",
      seq: 1,
      role: "assistant",
      status: "streaming",
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    });
    useAgentStore.getState().upsertMessagePart("message-1", {
      id: "part-1",
      messageId: "message-1",
      runId: "run-1",
      index: 0,
      type: "text",
      status: "streaming",
      content: { type: "text", text: "你" },
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    });
    useAgentStore.getState().upsertMessagePart("message-1", {
      id: "part-1",
      messageId: "message-1",
      runId: "run-1",
      index: 0,
      type: "text",
      status: "complete",
      content: { type: "text", text: "你好" },
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:01.000Z",
    });

    expect(
      useAgentStore.getState().partsByMessageId["message-1"],
    ).toHaveLength(1);
    expect(
      useAgentStore.getState().partsByMessageId["message-1"][0],
    ).toMatchObject({ type: "text", content: { text: "你好" } });
  });

  it("merges a tool start and result by the durable tool step id", () => {
    useAgentStore.getState().upsertMessagePart("message-1", {
      id: "step-tool-1",
      messageId: "message-1",
      runId: "run-1",
      index: 0,
      type: "tool",
      status: "streaming",
      content: {
        type: "tool",
        invocationId: "invocation-tool-1",
        providerCallId: "call-1",
        toolName: "today_search",
        toolVersion: "1.0.0",
        arguments: { date: "2026-11-06" },
        result: null,
        truncated: false,
      },
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    });
    useAgentStore.getState().upsertMessagePart("message-1", {
      id: "step-tool-1",
      messageId: "message-1",
      runId: "run-1",
      index: 0,
      type: "tool",
      status: "complete",
      content: {
        type: "tool",
        invocationId: "invocation-tool-1",
        providerCallId: "call-1",
        toolName: "today_search",
        toolVersion: "1.0.0",
        arguments: { date: "2026-11-06" },
        result: {
          content: [{ type: "text", text: "found" }],
          isError: false,
          truncated: false,
          encodedBytes: 7,
        },
        truncated: false,
      },
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:01.000Z",
    });

    const parts = useAgentStore.getState().partsByMessageId["message-1"];
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      id: "step-tool-1",
      type: "tool",
      status: "complete",
      content: {
        invocationId: "invocation-tool-1",
        toolName: "today_search",
        result: { encodedBytes: 7 },
      },
    });
  });

  it("restores a tool invocation under its stable invocation id", () => {
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "message-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "complete",
          activeRunId: "run-1",
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      [],
      [
        {
          id: "tool-invocation-1",
          runId: "run-1",
          stepId: "step-1",
          assistantMessageId: "message-1",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          toolVersion: "1.0.0",
          arguments: { date: "2026-12-10" },
          result: null,
          status: "running",
          isError: false,
          truncated: false,
          encodedBytes: 0,
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
    );

    expect(useAgentStore.getState().partsByMessageId["message-1"][0]).toMatchObject({
      id: "tool-invocation-1",
      type: "tool",
      content: { invocationId: "tool-invocation-1" },
    });
  });
});
