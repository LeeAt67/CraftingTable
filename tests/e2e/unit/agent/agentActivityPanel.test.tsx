import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentActivityPanel } from "@/components/agent/agentActivityPanel";
import type {
  AgentReasoningPart,
  AgentToolPart,
} from "@/models/agentContracts";

function reasoningPart(
  text: string,
  status: AgentReasoningPart["status"] = "complete",
  createdAt = "2026-12-21T00:00:00.000Z",
  updatedAt = "2026-12-21T00:00:10.000Z",
): AgentReasoningPart {
  return {
    id: "reasoning-1",
    messageId: "assistant-1",
    runId: "run-1",
    index: 0,
    type: "reasoning",
    status,
    content: { type: "reasoning", text },
    createdAt,
    updatedAt,
  };
}

function toolPart(
  id: string,
  status: AgentToolPart["status"] = "complete",
  updatedAt = "2026-12-21T00:00:17.000Z",
): AgentToolPart {
  return {
    id,
    messageId: "assistant-1",
    runId: "run-1",
    index: 1,
    type: "tool",
    status,
    content: {
      type: "tool",
      invocationId: `invocation-${id}`,
      providerCallId: `call-${id}`,
      toolName: "knowledge_search",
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
    createdAt: "2026-12-21T00:00:11.000Z",
    updatedAt,
  };
}

describe("AgentActivityPanel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a collapsed recap with duration and reveals reasoning plus tool details on demand", () => {
    render(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("**推理重点**")]}
        toolParts={[toolPart("one"), toolPart("two")]}
        streaming={false}
        answerStarted
      />,
    );

    const toggle = screen.getByRole("button", { name: "思考了 17s" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("推理重点")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /2 个工具调用/ })).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("推理重点").tagName).toBe("STRONG");
    const group = screen.getByRole("button", { name: /2 个工具调用/ });
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /knowledge_search/ })).not.toBeInTheDocument();

    fireEvent.click(group);

    expect(screen.getAllByRole("button", { name: /knowledge_search/ })).toHaveLength(2);
  });

  it("auto expands while streaming and collapses when the answer starts", () => {
    const { rerender } = render(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("先分析", "streaming")]}
        toolParts={[]}
        streaming
        answerStarted={false}
      />,
    );

    expect(screen.getByRole("button", { name: "正在思考" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("先分析")).toBeVisible();

    rerender(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("先分析", "complete")]}
        toolParts={[]}
        streaming={false}
        answerStarted
      />,
    );

    expect(screen.getByRole("button", { name: "思考了 10s" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByText("先分析")).not.toBeInTheDocument();
  });

  it("keeps a manual expansion after the answer starts", () => {
    const { rerender } = render(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("先分析", "streaming")]}
        toolParts={[]}
        streaming
        answerStarted={false}
      />,
    );

    const toggle = screen.getByRole("button", { name: "正在思考" });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    rerender(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("先分析", "complete")]}
        toolParts={[]}
        streaming={false}
        answerStarted
      />,
    );

    expect(screen.getByRole("button", { name: "思考了 10s" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("shows a tools-only activity without reasoning content", () => {
    render(
      <AgentActivityPanel
        reasoningParts={[]}
        toolParts={[toolPart("one")]}
        streaming={false}
        answerStarted
      />,
    );

    const toggle = screen.getByRole("button", { name: "执行了 6s" });
    fireEvent.click(toggle);

    const group = screen.getByRole("button", { name: /1 个工具调用/ });
    expect(group).toHaveTextContent("搜索知识库");
    expect(
      screen.queryByRole("button", { name: /knowledge_search/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(group);

    expect(screen.getByRole("button", { name: /knowledge_search/ })).toBeVisible();
    expect(screen.queryByLabelText("思考内容")).not.toBeInTheDocument();
  });

  it("only follows reasoning updates while the content is near the bottom", () => {
    const { rerender } = render(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("第一段", "streaming")]}
        toolParts={[]}
        streaming
        answerStarted={false}
      />,
    );
    const content = screen.getByLabelText("思考内容");
    Object.defineProperties(content, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 0 },
    });

    fireEvent.scroll(content);
    rerender(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("第一段更新", "streaming")]}
        toolParts={[]}
        streaming
        answerStarted={false}
      />,
    );
    expect(content.scrollTop).toBe(0);

    content.scrollTop = 500;
    fireEvent.scroll(content);
    rerender(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("第一段再次更新", "streaming")]}
        toolParts={[]}
        streaming
        answerStarted={false}
      />,
    );
    expect(content.scrollTop).toBe(1_000);
  });

  it("follows deferred markdown growth only while near the bottom", () => {
    let observerCallback: ResizeObserverCallback | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observerCallback = callback;
        }

        observe() {}
        disconnect() {}
      },
    );
    render(
      <AgentActivityPanel
        reasoningParts={[reasoningPart("第一段", "streaming")]}
        toolParts={[]}
        streaming
        answerStarted={false}
      />,
    );
    const content = screen.getByLabelText("思考内容");
    Object.defineProperties(content, {
      scrollHeight: { configurable: true, value: 2_000 },
      clientHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 1_500 },
    });

    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(content.scrollTop).toBe(2_000);

    content.scrollTop = 0;
    fireEvent.scroll(content);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(content.scrollTop).toBe(0);
  });
});
