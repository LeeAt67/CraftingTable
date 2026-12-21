import { createElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentMessageList } from "@/components/agent/agentMessageList";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import type { AgentSessionDetail } from "@/models/agentContracts";
import {
  agentSessionDetailToUiMessages,
  projectAgentUiMessages,
} from "@/models/agentSdkAdapter";

describe("agentSdkAdapter", () => {
  beforeEach(() => {
    resetAgentStore();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("keeps one tool card and exposes the completed result after refresh", () => {
    const detail = {
      session: {
        id: "session-1",
        title: "工具恢复",
        createdAt: "2026-11-05T00:00:00.000Z",
        updatedAt: "2026-11-05T00:00:02.000Z",
      },
      messages: [
        {
          id: "user-1",
          sessionId: "session-1",
          seq: 1,
          role: "user",
          status: "complete",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 2,
          role: "assistant",
          status: "complete",
          activeRunId: "run-1",
          userMessageId: "user-1",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:02.000Z",
        },
      ],
      messageParts: [
        {
          id: "user-text-1",
          messageId: "user-1",
          index: 0,
          type: "text",
          status: "complete",
          content: { type: "text", text: "查看今天的任务" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
        {
          id: "assistant-text-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 1,
          type: "text",
          status: "complete",
          content: { type: "text", text: "已找到。" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:02.000Z",
        },
      ],
      toolInvocations: [
        {
          id: "invocation-running",
          runId: "run-1",
          stepId: "step-1",
          assistantMessageId: "assistant-1",
          providerCallId: "call-1",
          toolName: "today_search",
          toolVersion: "1.0.0",
          arguments: { query: "今天" },
          result: null,
          status: "running",
          isError: false,
          truncated: false,
          encodedBytes: 0,
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
        {
          id: "invocation-completed",
          runId: "run-1",
          stepId: "step-1",
          assistantMessageId: "assistant-1",
          providerCallId: "call-1",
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
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:02.000Z",
          finishedAt: "2026-11-05T00:00:02.000Z",
        },
      ],
      activeRun: null,
      nextMessageCursor: null,
    } satisfies AgentSessionDetail;

    const uiMessages = agentSessionDetailToUiMessages(detail);
    const assistant = uiMessages[1];
    expect(
      assistant.parts.filter((part) => part.type === "tool-today_search"),
    ).toHaveLength(1);

    const projected = projectAgentUiMessages("session-1", uiMessages);
    useAgentStore
      .getState()
      .setSessionMessages("session-1", projected.messages, projected.parts);

    render(createElement(AgentMessageList, { sessionId: "session-1" }));
    fireEvent.click(screen.getByRole("button", { name: "工具活动" }));
    fireEvent.click(screen.getByRole("button", { name: /1 个工具调用/ }));
    fireEvent.click(screen.getByRole("button", { name: /today_search/ }));

    expect(screen.getAllByRole("button", { name: /today_search/ })).toHaveLength(
      1,
    );
    expect(
      screen.getByRole("button", { name: /today_search/ }),
    ).toHaveTextContent("已完成");
    expect(screen.getByText("找到 2 项任务")).toBeVisible();
  });

  it("retains the stable invocation id through refresh projection", () => {
    const detail = {
      session: {
        id: "session-1",
        title: "问题恢复",
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      messages: [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "streaming",
          activeRunId: "run-1",
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      messageParts: [],
      toolInvocations: [
        {
          id: "tool-invocation-1",
          runId: "run-1",
          stepId: "step-1",
          assistantMessageId: "assistant-1",
          providerCallId: "provider-call-1",
          toolName: "ask_question",
          toolVersion: "1.0.0",
          arguments: {
            type: "single_select",
            question: "什么时候发布？",
            allowCustom: true,
            options: [
              { id: "now", label: "立即" },
              { id: "later", label: "稍后" },
            ],
          },
          result: null,
          status: "running",
          isError: false,
          truncated: false,
          encodedBytes: 0,
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      activeRun: null,
      nextMessageCursor: null,
    } satisfies AgentSessionDetail;

    const uiMessages = agentSessionDetailToUiMessages(detail);
    expect(uiMessages[0].parts[0]).toMatchObject({
      invocationId: "tool-invocation-1",
    });

    const projected = projectAgentUiMessages("session-1", uiMessages);
    expect(projected.parts[0]).toMatchObject({
      type: "tool",
      content: { invocationId: "tool-invocation-1" },
    });
  });

  it("retains the invocation id from persisted tool parts", () => {
    const detail = {
      session: {
        id: "session-1",
        title: "工具恢复",
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      messages: [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "complete",
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      messageParts: [
        {
          id: "tool-part-1",
          messageId: "assistant-1",
          index: 0,
          type: "tool",
          status: "complete",
          content: {
            type: "tool",
            invocationId: "persisted-invocation-1",
            providerCallId: "provider-call-1",
            toolName: "today_search",
            toolVersion: "1.0.0",
            arguments: { query: "今天" },
            result: null,
            truncated: false,
          },
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      toolInvocations: [],
      activeRun: null,
      nextMessageCursor: null,
    } satisfies AgentSessionDetail;

    const uiMessages = agentSessionDetailToUiMessages(detail);
    expect(uiMessages[0].parts[0]).toMatchObject({
      invocationId: "persisted-invocation-1",
    });

    const projected = projectAgentUiMessages("session-1", uiMessages);
    expect(projected.parts[0]).toMatchObject({
      type: "tool",
      content: { invocationId: "persisted-invocation-1" },
    });
  });

  it("projects a cancelled question invocation as cancelled", () => {
    const detail = {
      session: {
        id: "session-1",
        title: "问题取消",
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:01.000Z",
      },
      messages: [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "cancelled",
          activeRunId: "run-1",
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      messageParts: [],
      toolInvocations: [
        {
          id: "tool-cancelled-1",
          runId: "run-1",
          stepId: "step-tool-1",
          assistantMessageId: "assistant-1",
          providerCallId: "provider-call-cancelled",
          toolName: "ask_question",
          toolVersion: "1.0.0",
          arguments: {
            type: "text",
            question: "还要继续吗？",
          },
          result: {
            content: [],
            isError: true,
            error: {
              code: "TOOL_CANCELLED",
              kind: "tool",
              message: "Tool ask_question was cancelled",
              retryable: false,
            },
            truncated: false,
            encodedBytes: 0,
          },
          status: "cancelled",
          isError: true,
          truncated: false,
          encodedBytes: 0,
          errorCode: "TOOL_CANCELLED",
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:01.000Z",
        },
      ],
      activeRun: null,
      nextMessageCursor: null,
    } satisfies AgentSessionDetail;

    const uiMessages = agentSessionDetailToUiMessages(detail);
    const projected = projectAgentUiMessages("session-1", uiMessages);
    expect(projected.parts[0]).toMatchObject({
      type: "tool",
      status: "cancelled",
    });
  });
});
