import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AgentActionCard } from "@/components/agent/agentActionCard";
import type { AgentAction } from "@/models/agentTaskContracts";

function action(
  overrides: Partial<AgentAction> = {},
): AgentAction {
  return {
    id: "action-1",
    taskId: "task-1",
    sessionId: "session-1",
    kind: "today.update_item",
    input: {
      actionKind: "today.update_item",
      reason: "把标题改得更清楚",
    },
    preview: {
      title: "更新事项：准备评审",
      targetLabel: "准备评审",
      changes: [
        {
          field: "title",
          label: "标题",
          before: "准备评审",
          after: "准备下周项目评审",
        },
      ],
      impact: "批准后会更新这些字段；撤销会恢复修改前的值。",
    },
    riskLevel: "medium",
    status: "pending",
    idempotencyKey: "run-1:call-1",
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:01.000Z",
    ...overrides,
  };
}

describe("AgentActionCard", () => {
  it("renders server preview changes, reason attribution, and aria semantics", () => {
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action()}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    const card = screen.getByRole("article");
    const heading = screen.getByRole("heading", { name: "更新事项：准备评审" });
    expect(card).toHaveAttribute("aria-labelledby", heading.id);
    expect(card).toHaveAttribute("aria-describedby");
    expect(screen.getByText("旧值：准备评审")).toBeVisible();
    expect(screen.getByText("新值：准备下周项目评审")).toBeVisible();
    expect(screen.getByText("Agent 建议")).toBeVisible();
    expect(screen.getByText("把标题改得更清楚")).toBeVisible();
    expect(screen.getByText("中风险")).toBeVisible();
    expect(screen.getByText("等待你的批准后才会写入本地数据。")).toBeVisible();
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });

  it("uses a destructive primary action for high risk and never focuses it initially", () => {
    const { container } = render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            kind: "today.delete_item",
            riskLevel: "high",
            preview: {
              title: "删除事项：准备评审",
              targetLabel: "准备评审",
              changes: [
                {
                  field: "status",
                  label: "状态",
                  before: "已计划",
                  after: "已删除",
                },
              ],
              impact: "批准后会将事项移入删除状态。",
            },
          })}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    const approve = screen.getByRole("button", { name: "删除事项" });
    expect(approve.className).toContain("bg-destructive");
    expect(document.activeElement).not.toBe(approve);
    expect(container.querySelector("[data-risk-level='high']")).not.toBeNull();
  });

  it("shows docs append diff with explicit added and removed text markers", () => {
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            kind: "docs.append_content",
            preview: {
              title: "追加到文档：周报",
              targetLabel: "周报",
              diff: [
                { kind: "added", text: "## 本周结论" },
                { kind: "added", text: "- 评审已准备完成" },
                { kind: "removed", text: "旧段落" },
              ],
            },
          })}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("追加到文档")).toBeVisible();
    expect(screen.getByText("## 本周结论")).toBeVisible();
    expect(screen.getAllByText("新增").length).toBeGreaterThan(0);
    expect(screen.getByText("删除")).toBeVisible();
    const addedLine = screen.getByText("## 本周结论").closest("li");
    expect(addedLine?.textContent).toContain("+");
    expect(addedLine?.textContent).toContain("新增");
    const removedLine = screen.getByText("旧段落").closest("li");
    expect(removedLine?.textContent).toContain("-");
    expect(removedLine?.textContent).toContain("删除");
  });

  it("expands long diffs and never depends on color alone", async () => {
    const user = userEvent.setup();
    const diff = Array.from({ length: 9 }, (_, index) => ({
      kind: "added" as const,
      text: `第 ${index + 1} 行追加内容`,
    }));
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            kind: "docs.append_content",
            preview: {
              title: "追加到文档：周报",
              diff,
              impact: "批准后会精确追加内容。",
            },
          })}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("第 1 行追加内容")).toBeVisible();
    expect(screen.queryByText("第 9 行追加内容")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "展开完整预览（剩余 3 行）" }),
    );
    expect(screen.getByText("第 9 行追加内容")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "收起预览" }));
    expect(screen.queryByText("第 9 行追加内容")).toBeNull();
  });

  it("calls approve or reject for the corresponding action", async () => {
    const onDecide = vi.fn();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            kind: "today.complete_item",
            preview: { title: "完成事项：准备评审" },
          })}
          onDecide={onDecide}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "完成事项" }));
    expect(onDecide).toHaveBeenCalledWith("approve");
    await user.click(screen.getByRole("button", { name: "拒绝" }));
    expect(onDecide).toHaveBeenCalledWith("reject");
  });

  it("renders executed results with an undo action and clear status updates", async () => {
    const onUndo = vi.fn();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            status: "executed",
            result: {
              targetType: "doc_node",
              targetId: "doc/1",
              version: "2026-12-30T00:00:02.000Z",
              summary: "已追加到文档：周报",
            },
            undo: {
              undoable: true,
              targetType: "doc_node",
              targetId: "doc/1",
              version: "2026-12-30T00:00:02.000Z",
            },
          })}
          onDecide={() => undefined}
          onUndo={onUndo}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("已追加到文档：周报")).toBeVisible();
    expect(screen.getByRole("link", { name: "打开文档" })).toHaveAttribute(
      "href",
      "/docs/doc%2F1",
    );
    await user.click(screen.getByRole("button", { name: "撤销" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["conflict", "目标已变化，请重新预览", "不会自动重试或合并改动"],
    ["failed", "执行失败：事项不存在", "未留下部分写入"],
    ["undo_failed", "文档已变化，无法撤销", "不会自动重试"],
  ] as const)(
    "shows %s reasons without automatic retry controls",
    (status, message, hint) => {
      render(
        <MemoryRouter>
          <AgentActionCard
            action={action({
              status,
              error: { code: "VERSION_CONFLICT", message },
            })}
            onDecide={() => undefined}
            onUndo={() => undefined}
          />
        </MemoryRouter>,
      );

      expect(screen.getByText(message)).toBeVisible();
      expect(screen.getByText(new RegExp(hint))).toBeVisible();
      expect(screen.queryByRole("button", { name: "批准" })).toBeNull();
      expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
    },
  );

  it("disables undo with a reason when an executed action is not undoable", () => {
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            status: "executed",
            result: {
              targetType: "today_item",
              targetId: "item-1",
              version: "2026-12-30T00:00:02.000Z",
              summary: "已更新事项",
            },
            undo: {
              undoable: false,
              targetType: "today_item",
              targetId: "item-1",
              version: "2026-12-30T00:00:02.000Z",
            },
          })}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "撤销" })).toBeDisabled();
    expect(screen.getByText("该动作当前不可撤销。")).toBeVisible();
  });

  it("keeps long previews and diff lines inside narrow cards", () => {
    const longLine = "这是一段非常长的追加内容".repeat(20);
    const { container } = render(
      <MemoryRouter>
        <AgentActionCard
          action={action({
            kind: "docs.append_content",
            preview: {
              title: "追加到文档：很长的标题".repeat(3),
              diff: [{ kind: "added", text: longLine }],
            },
          })}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    const card = screen.getByRole("article");
    expect(card.className).toContain("min-w-0");
    expect(card.className).toContain("max-w-full");
    expect(card.className).toContain("overflow-hidden");
    const line = screen.getByText(longLine);
    expect(line.className).toContain("break-words");
    expect(line.className).toContain("[overflow-wrap:anywhere]");
    expect(container.querySelector(".overflow-x-auto")).toBeNull();
  });

  it("shows inline request errors and busy state", () => {
    render(
      <MemoryRouter>
        <AgentActionCard
          action={action()}
          busy
          error={{
            code: "AGENT_ACTION_VERSION_CONFLICT",
            kind: "conflict",
            message: "目标已变化",
            retryable: false,
          }}
          onDecide={() => undefined}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("正在处理…")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("目标已变化");
    expect(screen.getByRole("button", { name: "更新事项" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "拒绝" })).toBeDisabled();
  });
});
