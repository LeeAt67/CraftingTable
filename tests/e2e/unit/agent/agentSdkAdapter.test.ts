import { createElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CraftingTableUIMessage } from "@craftingtable/agent-react";
import type { AgentPlanSnapshot } from "@craftingtable/agent-protocol";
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

  it("preserves interleaved text and tool order when projecting SDK messages", () => {
    const messages: CraftingTableUIMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        metadata: { runId: "run-1" },
        parts: [
          {
            id: "text-1",
            type: "text",
            text: "第一段",
            state: "done",
          },
          {
            type: "tool-today_search",
            toolCallId: "call-1",
            toolName: "today_search",
            state: "output-available",
            input: { query: "今天" },
            output: {
              content: [{ type: "text", text: "结果" }],
              isError: false,
              truncated: false,
              encodedBytes: 2,
            },
          },
          {
            id: "text-2",
            type: "text",
            text: "第二段",
            state: "done",
          },
        ],
      },
    ];

    const projected = projectAgentUiMessages("session-1", messages);

    expect(
      projected.parts.map((part) => {
        if (part.type === "text") {
          return part.content.text;
        }
        return part.type === "tool" ? part.content.toolName : part.type;
      }),
    ).toEqual(["第一段", "today_search", "第二段"]);
  });

  it("restores interleaved text and tools from persisted step positions", () => {
    const detail = {
      session: {
        id: "session-1",
        title: "交错恢复",
        createdAt: "2026-12-17T00:00:00.000Z",
        updatedAt: "2026-12-17T00:00:04.000Z",
      },
      messages: [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "complete",
          activeRunId: "run-1",
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:04.000Z",
        },
      ],
      messageParts: [
        {
          id: "text-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 1,
          type: "text",
          status: "complete",
          content: { type: "text", text: "第一段" },
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:04.000Z",
        },
        {
          id: "text-2",
          messageId: "assistant-1",
          runId: "run-1",
          index: 3,
          type: "text",
          status: "complete",
          content: { type: "text", text: "第二段" },
          createdAt: "2026-12-17T00:00:03.000Z",
          updatedAt: "2026-12-17T00:00:04.000Z",
        },
      ],
      toolInvocations: [
        {
          id: "tool-1",
          runId: "run-1",
          stepId: "tool-step-1",
          stepIndex: 1,
          assistantMessageId: "assistant-1",
          providerCallId: "call-1",
          toolName: "today_search",
          toolVersion: "1.0.0",
          arguments: { query: "今天" },
          result: {
            content: [{ type: "text", text: "结果" }],
            isError: false,
            truncated: false,
            encodedBytes: 2,
          },
          status: "completed",
          isError: false,
          truncated: false,
          encodedBytes: 2,
          createdAt: "2026-12-17T00:00:01.000Z",
          updatedAt: "2026-12-17T00:00:02.000Z",
        },
      ],
      activeRun: null,
      nextMessageCursor: null,
    } satisfies AgentSessionDetail;

    const uiMessages = agentSessionDetailToUiMessages(detail);

    expect(
      uiMessages[0].parts.map((part) => {
        if (part.type === "text") {
          return part.text;
        }
        if (part.type === "reasoning") {
          return part.type;
        }
        if (part.type === "plan") {
          return part.type;
        }
        return typeof part.toolName === "string"
          ? part.toolName
          : part.type;
      }),
    ).toEqual(["第一段", "today_search", "第二段"]);
  });

  it("restores a persisted plan through UI projection and refresh", () => {
    const plan: AgentPlanSnapshot = {
      planId: "plan-1",
      revision: 4,
      explanation: "先查询任务，再汇总结果。",
      steps: [
        { id: "search", title: "查询今天的任务", status: "completed" },
        { id: "summary", title: "汇总安排", status: "in_progress" },
      ],
    };
    const detail = {
      session: {
        id: "session-1",
        title: "计划恢复",
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:04.000Z",
      },
      messages: [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "streaming",
          activeRunId: "run-1",
          createdAt: "2026-12-29T00:00:00.000Z",
          updatedAt: "2026-12-29T00:00:04.000Z",
        },
      ],
      messageParts: [
        {
          id: "plan-part-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "plan",
          status: "streaming",
          content: { type: "plan", plan },
          createdAt: "2026-12-29T00:00:00.000Z",
          updatedAt: "2026-12-29T00:00:04.000Z",
        },
      ],
      toolInvocations: [],
      activeRun: null,
      nextMessageCursor: null,
    } satisfies AgentSessionDetail;

    const uiMessages = agentSessionDetailToUiMessages(detail);
    expect(uiMessages[0].parts[0]).toMatchObject({
      id: "plan-part-1",
      type: "plan",
      plan,
      state: "streaming",
    });

    const projected = projectAgentUiMessages("session-1", uiMessages);
    expect(projected.parts[0]).toMatchObject({
      id: "plan-part-1",
      messageId: "assistant-1",
      runId: "run-1",
      type: "plan",
      status: "streaming",
      content: {
        type: "plan",
        plan,
      },
    });
  });
});
