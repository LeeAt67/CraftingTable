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

  it("merges a restored tool part and invocation by provider call id", () => {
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
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:02.000Z",
        },
      ],
      [
        {
          id: "persisted-tool-part",
          messageId: "message-1",
          runId: "run-1",
          index: 1,
          type: "tool",
          status: "streaming",
          content: {
            type: "tool",
            invocationId: "tool-invocation-1",
            providerCallId: "provider-call-1",
            toolName: "today_search",
            toolVersion: "1.0.0",
            arguments: { query: "今天" },
            result: null,
            truncated: false,
          },
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:00.000Z",
        },
      ],
      [
        {
          id: "tool-invocation-1",
          runId: "run-1",
          stepId: "step-1",
          stepIndex: 0,
          assistantMessageId: "message-1",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          toolVersion: "1.0.0",
          arguments: { query: "今天" },
          result: {
            content: [{ type: "text", text: "找到 2 项任务" }],
            isError: false,
            truncated: false,
            encodedBytes: 20,
          },
          status: "completed",
          isError: false,
          truncated: false,
          encodedBytes: 20,
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:02.000Z",
        },
      ],
    );

    const parts = useAgentStore.getState().partsByMessageId["message-1"];
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      id: "tool-invocation-1",
      index: 1,
      status: "complete",
      content: {
        invocationId: "tool-invocation-1",
        providerCallId: "provider-call-1",
        result: {
          content: [{ type: "text", text: "找到 2 项任务" }],
        },
      },
    });
  });

  it("restores tool invocations after text in chronological order", () => {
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
          updatedAt: "2026-12-10T00:00:03.000Z",
        },
      ],
      [
        {
          id: "reasoning-1",
          messageId: "message-1",
          runId: "run-1",
          index: 0,
          type: "reasoning",
          status: "complete",
          content: { type: "reasoning", text: "先整理结果" },
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:03.000Z",
        },
        {
          id: "text-1",
          messageId: "message-1",
          runId: "run-1",
          index: 1,
          type: "text",
          status: "complete",
          content: { type: "text", text: "结果如下" },
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:03.000Z",
        },
      ],
      [
        {
          id: "tool-invocation-2",
          runId: "run-1",
          stepId: "step-2",
          assistantMessageId: "message-1",
          providerCallId: "provider-call-2",
          toolName: "today_search",
          toolVersion: "1.0.0",
          arguments: { query: "第二个" },
          result: null,
          status: "completed",
          isError: false,
          truncated: false,
          encodedBytes: 0,
          createdAt: "2026-12-10T00:00:02.000Z",
          updatedAt: "2026-12-10T00:00:03.000Z",
        },
        {
          id: "tool-invocation-1",
          runId: "run-1",
          stepId: "step-1",
          assistantMessageId: "message-1",
          providerCallId: "provider-call-1",
          toolName: "today_summary",
          toolVersion: "1.0.0",
          arguments: { date: "2026-12-10" },
          result: null,
          status: "completed",
          isError: false,
          truncated: false,
          encodedBytes: 0,
          createdAt: "2026-12-10T00:00:01.000Z",
          updatedAt: "2026-12-10T00:00:03.000Z",
        },
      ],
    );

    const parts = useAgentStore.getState().partsByMessageId["message-1"];
    expect(parts.map((part) => part.id)).toEqual([
      "reasoning-1",
      "text-1",
      "tool-invocation-1",
      "tool-invocation-2",
    ]);
    expect(parts.map((part) => part.index)).toEqual([0, 1, 2, 3]);
  });

  it("restores interleaved text and tool steps by persisted step position", () => {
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
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:05.000Z",
        },
      ],
      [
        {
          id: "text-1",
          messageId: "message-1",
          runId: "run-1",
          index: 1,
          type: "text",
          status: "complete",
          content: { type: "text", text: "第一段" },
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:05.000Z",
        },
        {
          id: "text-2",
          messageId: "message-1",
          runId: "run-1",
          index: 3,
          type: "text",
          status: "complete",
          content: { type: "text", text: "第二段" },
          createdAt: "2026-12-17T00:00:04.000Z",
          updatedAt: "2026-12-17T00:00:05.000Z",
        },
      ],
      [
        {
          id: "tool-invocation-1",
          runId: "run-1",
          stepId: "tool-step-1",
          stepIndex: 1,
          assistantMessageId: "message-1",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          toolVersion: "1.0.0",
          arguments: { query: "今天" },
          result: null,
          status: "completed",
          isError: false,
          truncated: false,
          encodedBytes: 0,
          createdAt: "2026-12-17T00:00:01.000Z",
          updatedAt: "2026-12-17T00:00:02.000Z",
        },
      ],
    );

    const parts = useAgentStore.getState().partsByMessageId["message-1"];
    expect(parts.map((part) => part.id)).toEqual([
      "text-1",
      "tool-invocation-1",
      "text-2",
    ]);
    expect(parts.map((part) => part.index)).toEqual([1, 2, 3]);
  });

  it("records and clears generative ui submission phases by invocation id", () => {
    useAgentStore.getState().setUiSubmission("tool-ui-1", {
      phase: "submitting",
      clientRequestId: "ui-request-1",
    });
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toEqual({
      phase: "submitting",
      clientRequestId: "ui-request-1",
    });

    useAgentStore.getState().setUiSubmission("tool-ui-1", {
      phase: "accepted",
      clientRequestId: "ui-request-1",
    });
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toMatchObject({ phase: "accepted" });

    useAgentStore.getState().setUiSubmission("tool-ui-1");
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toBeUndefined();
  });
});
