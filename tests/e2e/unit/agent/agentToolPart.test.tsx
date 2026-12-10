import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AgentToolPart } from "@/components/agent/agentToolPart";
import type { AgentToolPart as AgentToolPartModel } from "@/models/agentContracts";

const part: AgentToolPartModel = {
  id: "step-tool-1",
  messageId: "assistant-1",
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
      content: [{ type: "text", text: "找到 1 条任务" }],
      isError: false,
      truncated: false,
      encodedBytes: 18,
    },
    truncated: false,
  },
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:01.000Z",
};

describe("AgentToolPart", () => {
  it("keeps audit details collapsed until the user asks for them", async () => {
    const user = userEvent.setup();
    render(<AgentToolPart part={part} />);

    const trigger = screen.getByRole("button", {
      name: /today_search/,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/2026-11-06/)).not.toBeInTheDocument();

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/"date": "2026-11-06"/)).toBeInTheDocument();
    expect(screen.getByText("找到 1 条任务")).toBeInTheDocument();
  });

  it("surfaces a failed tool result without opening the panel", () => {
    render(
      <AgentToolPart
        part={{
          ...part,
          status: "failed",
          content: {
            ...part.content,
            result: {
              content: null,
              isError: true,
              error: {
                code: "TOOL_NOT_FOUND",
                kind: "not_found",
                message: "工具不存在",
                retryable: false,
              },
              truncated: false,
              encodedBytes: 36,
            },
            truncated: false,
          },
        }}
      />,
    );

    expect(screen.getByText("执行失败")).toBeInTheDocument();
  });
});
