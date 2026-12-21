import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentMessageList } from "@/components/agent/agentMessageList";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import type { AgentMessage, AgentMessagePart } from "@/models/agentContracts";

function failedAssistantWithError(retryable: boolean) {
  const errorPart = {
    id: "error-1",
    messageId: "assistant-1",
    runId: "run-1",
    index: 1,
    type: "error",
    status: "failed",
    content: {
      type: "error",
      error: {
        code: "AGENT_PROVIDER_FAILED",
        kind: "server",
        message: "模型服务请求失败",
        retryable,
      },
    },
    createdAt: "2026-11-05T00:00:01.000Z",
    updatedAt: "2026-11-05T00:00:01.000Z",
  } satisfies AgentMessagePart;
  return {
    messages: [
      {
        id: "assistant-1",
        sessionId: "session-1",
        seq: 2,
        role: "assistant" as const,
        status: "failed" as const,
        activeRunId: "run-1",
        createdAt: "2026-11-05T00:00:00.000Z",
        updatedAt: "2026-11-05T00:00:01.000Z",
      },
    ],
    parts: [errorPart],
  };
}

describe("AgentMessageList", () => {
  beforeEach(() => {
    resetAgentStore();
  });

  it("announces coarse stream state instead of every message update", () => {
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "streaming",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
      ],
      [
        {
          id: "part-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "text",
          status: "streaming",
          content: { type: "text", text: "正在生成" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
      ],
    );

    render(<AgentMessageList sessionId="session-1" />);

    expect(screen.getByRole("log", { name: "会话消息" })).not.toHaveAttribute(
      "aria-live",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Agent 正在回复");
    const assistant = screen.getByRole("article", { name: "Agent 消息" });
    expect(
      within(assistant).getByRole("img", { name: "助手" }),
    ).toBeInTheDocument();
    expect(
      within(assistant).getByRole("img", { name: "助手" }).querySelector("svg"),
    ).toHaveClass("h-7");
    expect(within(assistant).queryByText("Agent")).not.toBeInTheDocument();
  });

  it("offers retry for the last stopped assistant message", () => {
    const onRetry = vi.fn();
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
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
          status: "cancelled",
          activeRunId: "run-1",
          userMessageId: "user-1",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:01.000Z",
        },
      ],
      [
        {
          id: "part-1",
          messageId: "user-1",
          index: 0,
          type: "text",
          status: "complete",
          content: { type: "text", text: "测试停止" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
        {
          id: "part-2",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "text",
          status: "cancelled",
          content: { type: "text", text: "部分回复" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:01.000Z",
        },
      ],
    );

    render(<AgentMessageList sessionId="session-1" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders assistant markdown but keeps user text literal", () => {
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "user-1",
          sessionId: "session-1",
          seq: 1,
          role: "user",
          status: "complete",
          createdAt: "2026-11-05T00:00:00Z",
          updatedAt: "2026-11-05T00:00:00Z",
        },
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 2,
          role: "assistant",
          status: "complete",
          createdAt: "2026-11-05T00:00:01Z",
          updatedAt: "2026-11-05T00:00:01Z",
        },
      ],
      [
        {
          id: "user-part",
          messageId: "user-1",
          index: 0,
          type: "text",
          status: "complete",
          content: { type: "text", text: "**用户原文**" },
          createdAt: "2026-11-05T00:00:00Z",
          updatedAt: "2026-11-05T00:00:00Z",
        },
        {
          id: "assistant-part",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "text",
          status: "complete",
          content: { type: "text", text: "**Agent 重点**" },
          createdAt: "2026-11-05T00:00:01Z",
          updatedAt: "2026-11-05T00:00:01Z",
        },
      ],
    );

    render(<AgentMessageList sessionId="session-1" />);

    expect(screen.getByText("**用户原文**")).toBeVisible();
    expect(screen.getByText("Agent 重点").tagName).toBe("STRONG");
  });

  it("renders a retryable agent error inside the failed assistant message", () => {
    const onRetry = vi.fn();
    const failed = failedAssistantWithError(true);
    useAgentStore.getState().setSessionMessages(
      "session-1",
      failed.messages,
      failed.parts,
    );

    render(<AgentMessageList sessionId="session-1" onRetry={onRetry} />);

    expect(screen.getByText("模型服务请求失败")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("hides retry when the agent error is not retryable", () => {
    const failed = failedAssistantWithError(false);
    useAgentStore.getState().setSessionMessages(
      "session-1",
      failed.messages,
      failed.parts,
    );

    render(<AgentMessageList sessionId="session-1" onRetry={vi.fn()} />);

    expect(screen.getByText("模型服务请求失败")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "重试" }),
    ).not.toBeInTheDocument();
  });

  it("announces thinking until text content arrives", () => {
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "streaming",
          activeRunId: "run-1",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
      ],
      [
        {
          id: "reasoning-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "reasoning",
          status: "streaming",
          content: { type: "reasoning", text: "先分析" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
        {
          id: "text-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 1,
          type: "text",
          status: "streaming",
          content: { type: "text", text: "" },
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:00.000Z",
        },
      ],
    );

    render(<AgentMessageList sessionId="session-1" />);

    expect(screen.getByRole("status")).toHaveTextContent("Agent 正在思考");
    expect(screen.getByRole("button", { name: "正在思考" })).toBeVisible();
  });

  it("collapses consecutive ordinary tool calls into one expandable group", () => {
    const toolPart = (
      id: string,
      toolName: string,
      status: "complete" | "failed",
    ): AgentMessagePart => ({
      id,
      messageId: "assistant-1",
      runId: "run-1",
      index: 0,
      type: "tool",
      status,
      content: {
        type: "tool",
        invocationId: `invocation-${id}`,
        providerCallId: `call-${id}`,
        toolName,
        toolVersion: "1.0.0",
        arguments: { query: id },
        result: {
          content: [{ type: "text", text: `结果 ${id}` }],
          isError: false,
          truncated: false,
          encodedBytes: 20,
        },
        truncated: false,
      },
      createdAt: "2026-12-21T00:00:00.000Z",
      updatedAt: "2026-12-21T00:00:01.000Z",
    });

    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "failed",
          activeRunId: "run-1",
          createdAt: "2026-12-21T00:00:00.000Z",
          updatedAt: "2026-12-21T00:00:01.000Z",
        },
      ],
      [
        toolPart("tool-1", "knowledge_search", "failed"),
        toolPart("tool-2", "knowledge_search", "complete"),
        toolPart("tool-3", "knowledge_list", "complete"),
      ],
    );

    render(<AgentMessageList sessionId="session-1" />);

    const activity = screen.getByRole("button", { name: "执行了 1s" });
    expect(activity).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(activity);

    const group = screen.getByRole("button", { name: /3 个工具调用/ });
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /knowledge_search/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /knowledge_list/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(group);

    expect(screen.getAllByRole("button", { name: /knowledge_search/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /knowledge_list/ })).toBeVisible();
  });

  it("keeps ask_question outside the ordinary tool group", () => {
    const toolPart = (id: string, toolName: string): AgentMessagePart => ({
      id,
      messageId: "assistant-1",
      runId: "run-1",
      index: 0,
      type: "tool",
      status: toolName === "ask_question" ? "streaming" : "complete",
      content: {
        type: "tool",
        invocationId: `invocation-${id}`,
        providerCallId: `call-${id}`,
        toolName,
        toolVersion: "1.0.0",
        arguments:
          toolName === "ask_question"
            ? {
                type: "single_select",
                question: "什么时候发布？",
                allowCustom: false,
                options: [
                  { id: "now", label: "立即" },
                  { id: "later", label: "稍后" },
                ],
              }
            : { query: "部署" },
        result: null,
        truncated: false,
      },
      createdAt: "2026-12-21T00:00:00.000Z",
      updatedAt: "2026-12-21T00:00:01.000Z",
    });

    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "streaming",
          activeRunId: "run-1",
          createdAt: "2026-12-21T00:00:00.000Z",
          updatedAt: "2026-12-21T00:00:01.000Z",
        },
      ],
      [
        toolPart("tool-1", "knowledge_search"),
        toolPart("question-1", "ask_question"),
        toolPart("tool-2", "knowledge_list"),
      ],
    );

    render(<AgentMessageList sessionId="session-1" />);

    const group = screen.getByRole("button", { name: /2 个工具调用/ });
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: /knowledge_search/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("需要你的回答")).toBeVisible();
    expect(screen.getByRole("radio", { name: "立即" })).toBeVisible();

    fireEvent.click(group);

    expect(screen.getByRole("button", { name: /knowledge_search/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /knowledge_list/ })).toBeVisible();
  });

  it("routes ask_question parts to the question card and forwards the target ids", async () => {
    const user = userEvent.setup();
    const onAnswerQuestion = vi.fn();
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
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
      [
        {
          id: "question-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "tool",
          status: "streaming",
          content: {
            type: "tool",
            invocationId: "tool-1",
            providerCallId: "provider-call-1",
            toolName: "ask_question",
            toolVersion: "1.0.0",
            arguments: {
              type: "single_select",
              question: "什么时候发布？",
              allowCustom: false,
              options: [
                { id: "now", label: "立即" },
                { id: "later", label: "稍后" },
              ],
            },
            result: null,
            truncated: false,
          },
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
    );

    render(
      <AgentMessageList
        sessionId="session-1"
        onAnswerQuestion={onAnswerQuestion}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Agent 正在等待你的回答",
    );
    expect(screen.getByText("需要你的回答")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /ask_question/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "立即" }));
    await user.click(screen.getByRole("button", { name: "提交回答" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      action: "answer",
      answer: { selectedOptionIds: ["now"] },
    });
  });

  it("only follows streamed updates while the user is near the bottom", () => {
    const message = {
      id: "assistant-1",
      sessionId: "session-1",
      seq: 1,
      role: "assistant",
      status: "streaming",
      activeRunId: "run-1",
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    } satisfies AgentMessage;
    const textPart = (text: string): AgentMessagePart => ({
      id: "text-1",
      messageId: "assistant-1",
      runId: "run-1",
      index: 1,
      type: "text",
      status: "streaming",
      content: { type: "text", text },
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    });

    act(() => {
      useAgentStore
        .getState()
        .setSessionMessages("session-1", [message], [textPart("第一段")]);
    });
    render(<AgentMessageList sessionId="session-1" />);

    const log = screen.getByRole("log", { name: "会话消息" });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 0 },
    });

    fireEvent.scroll(log);
    log.scrollTop = 0;
    act(() => {
      useAgentStore
        .getState()
        .setSessionMessages("session-1", [message], [textPart("第一段更新")]);
    });
    expect(log.scrollTop).toBe(0);

    log.scrollTop = 500;
    fireEvent.scroll(log);
    act(() => {
      useAgentStore
        .getState()
        .setSessionMessages("session-1", [message], [textPart("第一段再次更新")]);
    });
    expect(log.scrollTop).toBe(1_000);
  });
});
