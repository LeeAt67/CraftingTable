import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AgentToolGroup } from "@/components/agent/agentToolGroup";
import type { AgentToolPart as AgentToolPartModel } from "@/models/agentContracts";

function toolPart(
  id: string,
  status: AgentToolPartModel["status"],
  toolName = "knowledge_search",
): AgentToolPartModel {
  return {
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
  };
}

describe("AgentToolGroup", () => {
  it("collapses multiple tool calls into one summary and expands the audit list", () => {
    render(
      <AgentToolGroup
        parts={[
          toolPart("one", "complete"),
          toolPart("two", "complete"),
          toolPart("three", "complete"),
        ]}
      />,
    );

    const trigger = screen.getByRole("button", { name: /3 个工具调用/ });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /knowledge_search/ })).not.toBeInTheDocument();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("button", { name: /knowledge_search/ })).toHaveLength(3);
  });

  it("keeps running and failed counts visible while collapsed", () => {
    render(
      <AgentToolGroup
        parts={[
          toolPart("one", "streaming"),
          toolPart("two", "failed"),
          toolPart("three", "failed"),
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: /3 个工具调用/ }),
    ).toHaveTextContent("执行中 1");
    expect(
      screen.getByRole("button", { name: /3 个工具调用/ }),
    ).toHaveTextContent("失败 2");
  });

  it("uses a neutral summary when every tool call completed", () => {
    render(
      <AgentToolGroup
        parts={[toolPart("one", "complete"), toolPart("two", "complete")]}
      />,
    );

    expect(screen.getByRole("button", { name: /2 个工具调用/ })).toHaveTextContent(
      "已完成",
    );
  });

  it("collapses repeated actions into a readable summary with a count", () => {
    render(
      <AgentToolGroup
        parts={[
          toolPart("one", "complete"),
          toolPart("two", "complete"),
          toolPart("three", "complete"),
        ]}
      />,
    );

    const trigger = screen.getByRole("button", { name: /3 个工具调用/ });
    expect(trigger).toHaveTextContent("搜索知识库 3 次");
    expect(trigger).toHaveTextContent("3 个工具调用");
  });

  it("summarizes mixed known and unknown tools in first-seen order", () => {
    render(
      <AgentToolGroup
        parts={[
          toolPart("one", "complete", "knowledge_list"),
          toolPart("two", "complete", "knowledge_search"),
          toolPart("three", "complete", "knowledge_search"),
          toolPart("four", "complete", "today_summary"),
          toolPart("five", "complete", "custom_sync"),
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: /5 个工具调用/ }),
    ).toHaveTextContent(
      "列出知识库来源 · 搜索知识库 2 次 · 汇总今日安排 · custom_sync",
    );
  });

  it("keeps a single tool behind the same readable summary and audit level", () => {
    render(
      <AgentToolGroup parts={[toolPart("one", "complete", "knowledge_list")]} />,
    );

    const trigger = screen.getByRole("button", { name: /1 个工具调用/ });
    expect(trigger).toHaveTextContent("列出知识库来源");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: /knowledge_list/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: /knowledge_list/ }),
    ).toBeVisible();
  });

  it("uses readable labels for memory tools", () => {
    render(
      <AgentToolGroup
        parts={[
          toolPart("write", "complete", "memory_write"),
          toolPart("search", "complete", "memory_search"),
          toolPart("delete", "complete", "memory_delete"),
          toolPart("plan", "complete", "submit_plan"),
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: /4 个工具调用/ }),
    ).toHaveTextContent(
      "写入记忆 · 搜索记忆 · 删除记忆 · 生成执行计划",
    );
  });
});
