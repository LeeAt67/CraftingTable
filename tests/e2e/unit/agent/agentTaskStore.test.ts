import { beforeEach, describe, expect, it } from "vitest";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";
import {
  taskMatchesFilter,
  type AgentTask,
  type AgentTaskDetail,
} from "@/models/agentTaskContracts";

function task(
  id: string,
  overrides: Partial<AgentTask> = {},
): AgentTask {
  return {
    id,
    title: `任务 ${id}`,
    goal: "目标",
    status: "open",
    source: { type: "manual" },
    planRevision: 0,
    progressSummary: "",
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    ...overrides,
  };
}

function detail(taskValue: AgentTask): AgentTaskDetail {
  return {
    task: taskValue,
    sessions: [],
    events: [],
    actions: [],
  };
}

describe("AgentTaskStore", () => {
  beforeEach(resetAgentTaskStore);

  it("upserts tasks idempotently and sorts by updatedAt then id", () => {
    const store = useAgentTaskStore.getState();
    store.setTasks([
      task("task-a", { updatedAt: "2026-12-30T00:00:01.000Z" }),
      task("task-b", { updatedAt: "2026-12-30T00:00:03.000Z" }),
    ]);
    useAgentTaskStore.getState().upsertTask(
      task("task-a", {
        status: "in_progress",
        updatedAt: "2026-12-30T00:00:05.000Z",
      }),
    );
    useAgentTaskStore.getState().upsertTask(
      task("task-a", {
        status: "in_progress",
        updatedAt: "2026-12-30T00:00:05.000Z",
      }),
    );
    useAgentTaskStore.getState().upsertTask(
      task("task-c", { updatedAt: "2026-12-30T00:00:03.000Z" }),
    );

    const state = useAgentTaskStore.getState();
    expect(state.tasks.map((item) => item.id)).toEqual([
      "task-a",
      "task-c",
      "task-b",
    ]);
    expect(state.tasks[0]).toMatchObject({ status: "in_progress" });
  });

  it("keeps the task list and loaded detail in sync when either side updates", () => {
    const store = useAgentTaskStore.getState();
    store.setTasks([task("task-1")]);

    useAgentTaskStore.getState().upsertDetail(
      detail(task("task-1", { title: "已更新标题", status: "completed" })),
    );
    expect(useAgentTaskStore.getState().tasks[0]).toMatchObject({
      title: "已更新标题",
      status: "completed",
    });
    expect(
      useAgentTaskStore.getState().detailsById["task-1"].task.status,
    ).toBe("completed");

    useAgentTaskStore.getState().upsertTask(
      task("task-1", {
        title: "事件标题",
        status: "in_progress",
        progressSummary: "一半",
      }),
    );
    expect(
      useAgentTaskStore.getState().detailsById["task-1"].task,
    ).toMatchObject({
      title: "事件标题",
      status: "in_progress",
      progressSummary: "一半",
    });
  });

  it("matches task filters for active, approval, completed and closed tasks", () => {
    expect(taskMatchesFilter(task("a"), "active")).toBe(true);
    expect(
      taskMatchesFilter(task("b", { status: "waiting_for_approval" }), "active"),
    ).toBe(true);
    expect(
      taskMatchesFilter(
        task("c", { status: "waiting_for_approval" }),
        "waiting_for_approval",
      ),
    ).toBe(true);
    expect(
      taskMatchesFilter(task("d", { status: "completed" }), "completed"),
    ).toBe(true);
    expect(
      taskMatchesFilter(task("e", { status: "cancelled" }), "closed"),
    ).toBe(true);
    expect(
      taskMatchesFilter(task("f", { status: "archived" }), "closed"),
    ).toBe(true);
    expect(
      taskMatchesFilter(task("g", { status: "archived" }), "active"),
    ).toBe(false);
    expect(taskMatchesFilter(task("a"), "all")).toBe(true);
  });
});
