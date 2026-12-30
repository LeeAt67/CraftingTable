import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AgentTaskDetailView } from "@/components/agent/agentTaskDetail";
import type {
  AgentAction,
  AgentTaskDetail,
} from "@/models/agentTaskContracts";

function detail(
  overrides: Partial<AgentTaskDetail> = {},
): AgentTaskDetail {
  return {
    task: {
      id: "task-1",
      title: "准备下周项目评审",
      goal: "收集材料并整理评审提纲",
      status: "in_progress",
      source: {
        type: "doc",
        id: "doc-1",
        label: "评审文档",
        excerpt: "背景说明",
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
    },
    sessions: [
      {
        id: "session-1",
        title: "评审材料对话",
        taskId: "task-1",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:01.000Z",
      },
    ],
    events: [
      {
        id: "event-1",
        taskId: "task-1",
        type: "progress_updated",
        payload: { progressSummary: "正在整理" },
        sessionId: "session-1",
        createdAt: "2026-12-30T00:00:01.000Z",
      },
    ],
    actions: [],
    ...overrides,
  };
}

function action(
  id: string,
  overrides: Partial<AgentAction> = {},
): AgentAction {
  return {
    id,
    taskId: "task-1",
    sessionId: "session-1",
    kind: "today.complete_item",
    input: { actionKind: "today.complete_item", reason: "完成它" },
    preview: { title: "完成事项：准备下周项目评审" },
    riskLevel: "medium",
    status: "pending",
    idempotencyKey: `run-1:${id}`,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:01.000Z",
    ...overrides,
  };
}

describe("AgentTaskDetailView", () => {
  it("renders source, plan, progress, sessions and execution timeline", () => {
    render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detail()}
          onUpdate={() => undefined}
          onContinue={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText("任务标题")).toHaveValue("准备下周项目评审");
    expect(screen.getAllByText("进行中").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("收集材料并整理评审提纲")).toBeVisible();
    const sourceLink = screen.getByRole("link", { name: /来源：评审文档/ });
    expect(sourceLink).toHaveAttribute("href", "/docs/doc-1");
    expect(screen.getByText("收集材料")).toBeVisible();
    expect(screen.getByText("整理提纲")).toBeVisible();
    expect(screen.getByLabelText("进度摘要")).toHaveValue("正在整理");
    expect(screen.getByRole("link", { name: /评审材料对话/ })).toHaveAttribute(
      "href",
      "/agent/session-1",
    );
    const timeline = screen.getByRole("region", { name: "任务时间线" });
    expect(within(timeline).getByText("更新进度")).toBeVisible();
    expect(within(timeline).getByText("正在整理")).toBeVisible();
  });

  it("submits title and progress edits only when changed", async () => {
    const onUpdate = vi.fn();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detail()}
          onUpdate={onUpdate}
          onContinue={() => undefined}
        />
      </MemoryRouter>,
    );
    const saveProgress = screen.getByRole("button", { name: "保存进度" });
    expect(saveProgress).toBeDisabled();

    const title = screen.getByLabelText("任务标题");
    await user.clear(title);
    await user.type(title, "评审准备");
    await user.click(screen.getByRole("button", { name: "保存标题" }));
    expect(onUpdate).toHaveBeenCalledWith({ title: "评审准备" });

    const progress = screen.getByLabelText("进度摘要");
    await user.clear(progress);
    await user.type(progress, "已完成一半");
    expect(saveProgress).toBeEnabled();
    await user.click(saveProgress);
    expect(onUpdate).toHaveBeenCalledWith({ progressSummary: "已完成一半" });
  });

  it("triggers lifecycle status changes and continue conversation", async () => {
    const onUpdate = vi.fn();
    const onContinue = vi.fn();
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detail()}
          onUpdate={onUpdate}
          onContinue={onContinue}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "继续对话" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "标记完成" }));
    expect(onUpdate).toHaveBeenCalledWith({ status: "completed" });
    await user.click(screen.getByRole("button", { name: "取消任务" }));
    expect(onUpdate).toHaveBeenCalledWith({ status: "cancelled" });
    await user.click(screen.getByRole("button", { name: "归档任务" }));
    expect(onUpdate).toHaveBeenCalledWith({ status: "archived" });
    unmount();

    onUpdate.mockClear();
    render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detail({
            task: {
              ...detail().task,
              status: "completed",
            },
          })}
          onUpdate={onUpdate}
          onContinue={() => undefined}
        />
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole("button", { name: "标记完成" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新打开" }));
    expect(onUpdate).toHaveBeenCalledWith({ status: "open" });
  });

  it("links a Today source back to its date and renders a result section", () => {
    render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detail({
            task: {
              ...detail().task,
              status: "completed",
              source: {
                type: "today_item",
                id: "item-1",
                label: "评审事项",
                version: "2026-12-30T08:00:00.000Z",
              },
              result: "评审提纲已整理完成",
            },
          })}
          onUpdate={() => undefined}
          onContinue={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: /来源：评审事项/ })).toHaveAttribute(
      "href",
      "/?date=2026-12-30",
    );
    expect(screen.getByRole("region", { name: "任务结果" })).toHaveTextContent(
      "评审提纲已整理完成",
    );
  });

  it("shows the snapshot title without a link when the source was deleted", () => {
    const detailWithDeletedSource = detail();
    detailWithDeletedSource.task.source = {
      type: "doc",
      id: "doc-1",
      label: "旧标题",
      snapshot: { title: "接口设计快照" },
      available: false,
    };
    render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detailWithDeletedSource}
          onUpdate={() => undefined}
          onContinue={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(
      screen.queryByRole("link", { name: /来源/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("来源已删除：接口设计快照")).toBeVisible();
  });

  it("puts pending actions on top and collapses execution history", async () => {
    const onDecideAction = vi.fn();
    const onUndoAction = vi.fn();
    const user = userEvent.setup();
    const pending = action("action-pending", {
      kind: "today.complete_item",
      preview: { title: "完成事项：准备下周项目评审" },
    });
    const executed = action("action-executed", {
      kind: "today.update_item",
      status: "executed",
      preview: { title: "更新事项：旧标题" },
      result: {
        targetType: "today_item",
        targetId: "item-1",
        version: "2026-12-30T00:00:02.000Z",
        summary: "已更新事项：旧标题",
      },
      undo: {
        undoable: true,
        targetType: "today_item",
        targetId: "item-1",
        version: "2026-12-30T00:00:02.000Z",
      },
    });

    render(
      <MemoryRouter>
        <AgentTaskDetailView
          detail={detail({ actions: [executed, pending] })}
          onUpdate={() => undefined}
          onContinue={() => undefined}
          onDecideAction={onDecideAction}
          onUndoAction={onUndoAction}
        />
      </MemoryRouter>,
    );

    const pendingRegion = screen.getByRole("region", { name: "待确认动作" });
    expect(within(pendingRegion).getByText("完成事项：准备下周项目评审")).toBeVisible();
    const history = screen.getByText("执行记录（1）");
    const details = history.closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
    expect(within(details!).getByText("更新事项：旧标题")).toBeInTheDocument();

    await user.click(
      within(pendingRegion).getByRole("button", { name: "完成事项" }),
    );
    expect(onDecideAction).toHaveBeenCalledWith("action-pending", "approve");
  });
});
