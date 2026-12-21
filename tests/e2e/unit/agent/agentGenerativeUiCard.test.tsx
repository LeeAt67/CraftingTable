import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AgentGenerativeUiCard } from "@/components/agent/generativeUi/agentGenerativeUiCard";
import type { AgentToolPart } from "@/models/agentContracts";

const displayDocument = {
  version: "1",
  mode: "display",
  title: "本月预算",
  description: "收入、支出与结余",
  blocks: [
    {
      kind: "text",
      id: "summary",
      title: "说明",
      text: "本月保持稳定。",
    },
    {
      kind: "metric",
      id: "metrics",
      title: "核心指标",
      metrics: [
        { id: "income", label: "收入", value: "18000", delta: "+5%" },
        { id: "balance", label: "结余", value: "8500" },
      ],
    },
    {
      kind: "list",
      id: "risks",
      title: "风险",
      items: [
        { id: "rent", label: "房租", description: "下月到期" },
      ],
    },
    {
      kind: "comparison",
      id: "compare",
      title: "计划比较",
      items: [
        { id: "plan-a", label: "方案 A", value: "稳健" },
        { id: "plan-b", label: "方案 B", value: "进取" },
      ],
    },
    {
      kind: "bar_chart",
      id: "chart",
      title: "月收入",
      points: [
        { id: "salary", label: "工资", value: 12000 },
        { id: "side", label: "副业", value: 3000 },
      ],
    },
    {
      kind: "quiz",
      id: "quiz",
      title: "小测验",
      text: "收入大于支出是正确的。",
      options: [
        { id: "true", label: "正确", isCorrect: true },
        { id: "false", label: "错误" },
      ],
    },
  ],
  actions: [
    {
      kind: "send_prompt",
      id: "plan",
      label: "进一步规划",
      prompt: "请进一步规划预算",
    },
  ],
};

const localTabsDocument = {
  version: "1",
  mode: "display",
  title: "收入趋势",
  blocks: [
    {
      kind: "tabs",
      id: "income-period",
      title: "按月查看",
      views: [
        {
          id: "may",
          label: "5 月",
          text: "5 月收入保持稳定。",
          metrics: [
            { id: "may-income", label: "收入", value: "¥12.8 万" },
          ],
          points: [
            { id: "may-salary", label: "工资", value: 10 },
            { id: "may-side", label: "副业", value: 2.8 },
          ],
        },
        {
          id: "june",
          label: "6 月",
          text: "6 月副业收入提升。",
          metrics: [
            { id: "june-income", label: "收入", value: "¥14.2 万" },
          ],
          points: [
            { id: "june-salary", label: "工资", value: 10 },
            { id: "june-side", label: "副业", value: 4.2 },
          ],
        },
      ],
    },
  ],
};

function generativeUiPart(argumentsValue: unknown): AgentToolPart {
  return {
    id: "generative-ui-part-1",
    messageId: "assistant-1",
    runId: "run-1",
    index: 0,
    type: "tool",
    status: "complete",
    content: {
      type: "tool",
      invocationId: "tool-ui-1",
      providerCallId: "provider-call-1",
      toolName: "render_ui",
      toolVersion: "1.0.0",
      arguments: argumentsValue,
      result: {
        content: [{ type: "json", json: { status: "displayed" } }],
        isError: false,
        truncated: false,
        encodedBytes: 0,
      },
      truncated: false,
    },
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  };
}

describe("AgentGenerativeUiCard", () => {
  it("renders text, metrics, list, and comparison blocks", () => {
    render(<AgentGenerativeUiCard part={generativeUiPart(displayDocument)} />);

    expect(screen.getByRole("heading", { name: "本月预算" })).toBeVisible();
    expect(screen.getByText("本月保持稳定。")).toBeVisible();
    expect(screen.getByText("收入")).toBeVisible();
    expect(screen.getByText("18000")).toBeVisible();
    expect(screen.getByText("下月到期")).toBeVisible();
    expect(screen.getByText("稳健")).toBeVisible();
    expect(screen.getByText("进取")).toBeVisible();
  });

  it("uses a compact two-column metric grid on mobile", () => {
    render(<AgentGenerativeUiCard part={generativeUiPart(displayDocument)} />);

    const metricSection = screen.getByText("核心指标").closest("section");
    const metricGrid = metricSection?.querySelector("dl");

    expect(metricGrid).toHaveClass("grid-cols-2");
    expect(metricGrid).not.toHaveClass("grid-cols-1");
  });

  it("renders an accessible bar chart from numeric points", () => {
    const { container } = render(
      <AgentGenerativeUiCard part={generativeUiPart(displayDocument)} />,
    );

    expect(
      screen.getByRole("img", { name: "月收入柱状图" }),
    ).toBeVisible();
    expect(screen.getByText("工资")).toBeVisible();
    expect(screen.getByText("副业")).toBeVisible();

    const bars = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-generative-ui-chart] span[aria-hidden="true"]',
      ),
    );
    expect(bars).toHaveLength(2);
    expect(bars[0]).toHaveStyle({ height: "96px" });
    expect(bars[1]).toHaveStyle({ height: "24px" });
  });

  it("switches complete tabs locally without sending a prompt", async () => {
    const user = userEvent.setup();
    const onSendPrompt = vi.fn();
    render(
      <AgentGenerativeUiCard
        part={generativeUiPart(localTabsDocument)}
        actionsEnabled
        onSendPrompt={onSendPrompt}
      />,
    );

    expect(screen.getByRole("tab", { name: "5 月" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("5 月收入保持稳定。")).toBeVisible();
    expect(screen.getByText("¥12.8 万")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "6 月" }));

    expect(screen.getByRole("tab", { name: "6 月" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("6 月副业收入提升。")).toBeVisible();
    expect(screen.getByText("¥14.2 万")).toBeVisible();
    expect(screen.queryByText("5 月收入保持稳定。")).not.toBeInTheDocument();
    expect(onSendPrompt).not.toHaveBeenCalled();
  });

  it("supports arrow-key navigation between local tabs", async () => {
    const user = userEvent.setup();
    render(<AgentGenerativeUiCard part={generativeUiPart(localTabsDocument)} />);
    const may = screen.getByRole("tab", { name: "5 月" });
    const june = screen.getByRole("tab", { name: "6 月" });

    may.focus();
    await user.keyboard("{ArrowRight}");

    expect(june).toHaveFocus();
    expect(june).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowLeft}");

    expect(may).toHaveFocus();
    expect(may).toHaveAttribute("aria-selected", "true");
  });

  it("keeps local tabs inside a 390px container", () => {
    const { container } = render(
      <div style={{ width: 390 }}>
        <AgentGenerativeUiCard part={generativeUiPart(localTabsDocument)} />
      </div>,
    );
    const tabList = screen.getByRole("tablist", { name: "按月查看视图切换" });
    const root = container.querySelector("[data-generative-ui-root]");

    expect(tabList).toHaveClass("flex-wrap", "min-w-0");
    expect(root).toHaveClass("min-w-0", "max-w-full");
  });

  it("reveals quiz correctness only after explicitly submitting the answer", async () => {
    const user = userEvent.setup();
    render(<AgentGenerativeUiCard part={generativeUiPart(displayDocument)} />);

    expect(screen.queryByText("回答正确")).not.toBeInTheDocument();
    expect(
      screen.queryByText("收入大于支出是正确的。"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "正确" }));
    expect(screen.queryByText("回答正确")).not.toBeInTheDocument();
    expect(
      screen.queryByText("收入大于支出是正确的。"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "提交答案" }));
    expect(screen.getByText("回答正确")).toBeVisible();
    expect(screen.getByText("收入大于支出是正确的。")).toBeVisible();
  });

  it("renders model strings literally and never injects HTML", () => {
    const { container } = render(
      <AgentGenerativeUiCard
        part={generativeUiPart({
          ...displayDocument,
          title: "<strong>安全</strong>",
          blocks: [
            {
              kind: "text",
              id: "safe",
              text: "<strong>只显示文本</strong>",
            },
          ],
          actions: [],
        })}
      />,
    );

    expect(screen.getByText("<strong>安全</strong>")).toBeVisible();
    expect(screen.getByText("<strong>只显示文本</strong>")).toBeVisible();
    expect(container.querySelector("strong")).toBeNull();
  });

  it("falls back to AgentToolPart for an invalid schema", () => {
    render(
      <AgentGenerativeUiCard
        part={generativeUiPart({
          component: "ArbitraryWidget",
          html: "<script>alert(1)</script>",
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: /render_ui/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "本月预算" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the card and chart inside a 390px container", () => {
    const { container } = render(
      <div style={{ width: 390 }}>
        <AgentGenerativeUiCard part={generativeUiPart(displayDocument)} />
      </div>,
    );
    const root = container.querySelector("[data-generative-ui-root]");
    const chart = container.querySelector("[data-generative-ui-chart]");

    expect(root).toHaveClass("min-w-0", "max-w-full");
    expect(chart).toHaveClass("min-w-0", "max-w-full", "overflow-x-hidden");
  });

  it("sends a display action only when actions are enabled", async () => {
    const user = userEvent.setup();
    const onSendPrompt = vi.fn();
    const { rerender } = render(
      <AgentGenerativeUiCard
        part={generativeUiPart(displayDocument)}
        actionsEnabled
        onSendPrompt={onSendPrompt}
      />,
    );

    await user.click(screen.getByRole("button", { name: "进一步规划" }));
    expect(onSendPrompt).toHaveBeenCalledWith("请进一步规划预算");

    rerender(
      <AgentGenerativeUiCard
        part={generativeUiPart(displayDocument)}
        actionsEnabled={false}
        onSendPrompt={onSendPrompt}
      />,
    );
    expect(screen.getByRole("button", { name: "进一步规划" })).toBeDisabled();
  });
});
