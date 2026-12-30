import { beforeEach, describe, expect, it } from "vitest";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";
import {
  taskMatchesFilter,
  type AgentAction,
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
    preview: { title: "完成事项：准备评审" },
    riskLevel: "medium",
    status: "pending",
    idempotencyKey: `run-1:${id}`,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:01.000Z",
    ...overrides,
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

  it("upserts actions by id and tracks per-action busy and error state", () => {
    const store = useAgentTaskStore.getState();
    store.upsertDetail({
      ...detail(task("task-1")),
      actions: [action("action-1"), action("action-2")],
    });

    useAgentTaskStore.getState().upsertAction(
      action("action-1", {
        status: "executed",
        updatedAt: "2026-12-30T00:00:02.000Z",
      }),
    );
    expect(
      useAgentTaskStore
        .getState()
        .detailsById["task-1"].actions.map((item) => [item.id, item.status]),
    ).toEqual([
      ["action-1", "executed"],
      ["action-2", "pending"],
    ]);

    useAgentTaskStore.getState().upsertAction(action("action-3"));
    expect(
      useAgentTaskStore.getState().detailsById["task-1"].actions,
    ).toHaveLength(3);

    useAgentTaskStore.getState().setActionBusy("action-2", true);
    useAgentTaskStore.getState().setActionError("action-2", {
      code: "AGENT_ACTION_VERSION_CONFLICT",
      kind: "conflict",
      message: "目标已变化",
      retryable: false,
    });
    expect(useAgentTaskStore.getState().actionBusyById["action-2"]).toBe(true);
    expect(useAgentTaskStore.getState().actionErrorsById["action-2"]).toMatchObject({
      code: "AGENT_ACTION_VERSION_CONFLICT",
    });
    useAgentTaskStore.getState().setActionBusy("action-2", false);
    useAgentTaskStore.getState().setActionError("action-2", null);
    expect(useAgentTaskStore.getState().actionBusyById["action-2"]).toBe(false);
    expect(useAgentTaskStore.getState().actionErrorsById["action-2"]).toBeNull();
  });
});
