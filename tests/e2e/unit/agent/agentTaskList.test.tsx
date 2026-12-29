import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AgentTaskList } from "@/components/agent/agentTaskList";
import type { AgentTask } from "@/models/agentTaskContracts";

const baseTask: AgentTask = {
  id: "task-1",
  title: "准备下周项目评审",
  goal: "收集材料并整理评审提纲",
  status: "in_progress",
  source: {
    type: "today_item",
    id: "item-1",
    label: "项目评审",
    excerpt: "评审说明",
  },
  plan: {
    planId: "plan-1",
    revision: 2,
    explanation: "先收集，再整理",
    steps: [
      { id: "step-1", title: "收集材料", status: "completed" },
      { id: "step-2", title: "整理提纲", status: "in_progress" },
    ],
  },
  planRevision: 2,
  progressSummary: "正在整理",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

describe("AgentTaskList", () => {
  it("shows status, source, plan progress and pending action counts", () => {
    render(
      <MemoryRouter>
        <AgentTaskList
          tasks={[
            baseTask,
            {
              ...baseTask,
              id: "task-2",
              title: "整理文档",
              status: "waiting_for_approval",
              source: {
                type: "doc",
                id: "doc-1",
                label: "评审文档",
              },
              plan: undefined,
            },
          ]}
          filter="active"
          onFilterChange={() => undefined}
          pendingCounts={{ "task-2": 2 }}
        />
      </MemoryRouter>,
    );

    const firstLink = screen.getByRole("link", { name: "准备下周项目评审" });
    expect(firstLink).toHaveAttribute("href", "/agent/tasks/task-1");
    expect(within(firstLink).getByText("进行中")).toBeVisible();
    expect(within(firstLink).getByText("Today · 项目评审")).toBeVisible();
    expect(within(firstLink).getByText("计划 1/2 步")).toBeVisible();

    const secondLink = screen.getByRole("link", { name: "整理文档" });
    expect(within(secondLink).getByText("等待确认")).toBeVisible();
    expect(within(secondLink).getByText("文档 · 评审文档")).toBeVisible();
    expect(within(secondLink).getByText("2 项待确认")).toBeVisible();
  });

  it("exposes pressed filters and forwards filter changes", async () => {
    const onFilterChange = vi.fn();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AgentTaskList
          tasks={[baseTask]}
          filter="active"
          onFilterChange={onFilterChange}
        />
      </MemoryRouter>,
    );

    const active = screen.getByRole("button", { name: "进行中" });
    expect(active).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "等待确认" }));
    expect(onFilterChange).toHaveBeenCalledWith("waiting_for_approval");
  });

  it("shows a focused empty state when no task matches the filter", () => {
    render(
      <MemoryRouter>
        <AgentTaskList
          tasks={[]}
          filter="completed"
          onFilterChange={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("当前筛选下没有任务")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
