import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AgentPlanCard } from "@/components/agent/agentPlanCard";
import { AgentMessageList } from "@/components/agent/agentMessageList";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import type {
  AgentMessage,
  AgentMessagePart,
  AgentPlanPart,
} from "@/models/agentContracts";

function planPart(
  status: AgentPlanPart["content"]["plan"]["steps"][number]["status"] = "in_progress",
): AgentPlanPart {
  return {
    id: "plan-part-1",
    messageId: "assistant-1",
    runId: "run-1",
    index: 0,
    type: "plan",
    status: status === "completed" ? "complete" : "streaming",
    content: {
      type: "plan",
      plan: {
        planId: "plan-1",
        revision: 2,
        explanation: "先查询任务，再整理并汇总结果。",
        steps: [
          {
            id: "pending",
            title: "读取待办事项",
            status: "pending",
          },
          {
            id: "in-progress",
            title: "查询相关资料",
            status: "in_progress",
          },
          {
            id: "completed",
            title: "核对关键数据",
            status: "completed",
          },
          {
            id: "failed",
            title: "同步失败项",
            status: "failed",
          },
          {
            id: "skipped",
            title: "已跳过的后续步骤",
            status: "skipped",
          },
        ],
      },
    },
    createdAt: "2026-12-29T00:00:00.000Z",
    updatedAt: "2026-12-29T00:00:04.000Z",
  };
}

describe("AgentPlanCard", () => {
  beforeEach(() => {
    resetAgentStore();
  });

  it("renders the explanation and every localized step status", () => {
    render(<AgentPlanCard part={planPart()} />);

    const region = screen.getByRole("region", { name: "执行计划" });
    expect(region).toBeVisible();
    expect(
      within(region).getByText("先查询任务，再整理并汇总结果。"),
    ).toBeVisible();
    expect(within(region).getByLabelText("步骤状态：等待中")).toBeVisible();
    expect(within(region).getByLabelText("步骤状态：进行中")).toBeVisible();
    expect(within(region).getByLabelText("步骤状态：已完成")).toBeVisible();
    expect(within(region).getByLabelText("步骤状态：失败")).toBeVisible();
    expect(within(region).getByLabelText("步骤状态：已跳过")).toBeVisible();
  });

  it("renders untrusted model text as wrapped plain text without layout overflow hooks", () => {
    const unsafeTitle = '<img src=x onerror="alert(1)">';
    const part = planPart();
    part.content.plan.explanation =
      '说明 <script>alert("x")</script> ' + "很长的说明".repeat(40);
    part.content.plan.steps = [
      {
        id: "unsafe",
        title: unsafeTitle + "x".repeat(120),
        status: "in_progress",
      },
    ];

    const { container } = render(<AgentPlanCard part={part} />);

    const region = screen.getByRole("region", { name: "执行计划" });
    expect(region).toHaveClass("min-w-0", "max-w-full");
    expect(screen.getByText(unsafeTitle + "x".repeat(120))).toBeVisible();
    expect(container.querySelector("img")).not.toBeInTheDocument();
    expect(container.querySelector("script")).not.toBeInTheDocument();

    for (const element of container.querySelectorAll("[class]")) {
      expect(element.getAttribute("class")).not.toMatch(
        /tracking-|letter-spacing/,
      );
    }
    expect(
      screen.getByText(unsafeTitle + "x".repeat(120)).className,
    ).toContain("break-words");
    expect(
      screen.getByText(unsafeTitle + "x".repeat(120)).className,
    ).toContain("[overflow-wrap:anywhere]");
  });

  it("routes plan parts before message body content and announces plan execution", () => {
    const message: AgentMessage = {
      id: "assistant-1",
      sessionId: "session-1",
      seq: 1,
      role: "assistant",
      status: "streaming",
      activeRunId: "run-1",
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:04.000Z",
    };
    const textPart: AgentMessagePart = {
      id: "text-1",
      messageId: "assistant-1",
      runId: "run-1",
      index: 0,
      type: "text",
      status: "streaming",
      content: { type: "text", text: "正在处理你的请求。" },
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:01.000Z",
    };
    const plan = planPart();
    plan.index = 2;
    useAgentStore
      .getState()
      .setSessionMessages("session-1", [message], [textPart, plan]);

    render(<AgentMessageList sessionId="session-1" />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Agent 正在执行计划",
    );
    const planRegion = screen.getByRole("region", { name: "执行计划" });
    const body = screen.getByText("正在处理你的请求。");
    expect(
      planRegion.compareDocumentPosition(body) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
