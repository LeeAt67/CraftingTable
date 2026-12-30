import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAgentTaskEffect,
  useAgentTaskEffect,
} from "@/controllers/effects/useAgentTaskEffect";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";
import type {
  AgentAction,
  AgentTask,
  AgentTaskDetail,
} from "@/models/agentTaskContracts";
import type { AgentTaskClient } from "@/models/agentTaskModel";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const task: AgentTask = {
  id: "task-1",
  title: "准备评审",
  goal: "整理材料",
  status: "open",
  source: { type: "manual" },
  planRevision: 0,
  progressSummary: "",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

const detail: AgentTaskDetail = {
  task,
  sessions: [],
  events: [],
  actions: [],
};

const pendingAction: AgentAction = {
  id: "action-1",
  taskId: "task-1",
  sessionId: "session-1",
  kind: "today.complete_item",
  input: { actionKind: "today.complete_item", reason: "完成它" },
  preview: { title: "完成事项：准备评审" },
  riskLevel: "medium",
  status: "pending",
  idempotencyKey: "run-1:call-1",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

function createClient(overrides: Partial<AgentTaskClient> = {}): AgentTaskClient {
  return {
    listTasks: vi.fn<AgentTaskClient["listTasks"]>(async () => [[task], null]),
    getTask: vi.fn<AgentTaskClient["getTask"]>(async () => [detail, null]),
    createTask: vi.fn<AgentTaskClient["createTask"]>(async () => [task, null]),
    createTaskFromSource: vi.fn<AgentTaskClient["createTaskFromSource"]>(
      async () => [
        {
          task,
          session: {
            id: "session-1",
            title: "新会话",
            taskId: task.id,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
          },
        },
        null,
      ],
    ),
    updateTask: vi.fn<AgentTaskClient["updateTask"]>(async () => [
      detail,
      null,
    ]),
    createTaskSession: vi.fn<AgentTaskClient["createTaskSession"]>(
      async () => [
        {
          task,
          session: {
            id: "session-1",
            title: "新会话",
            taskId: task.id,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
          },
        },
        null,
      ],
    ),
    listActions: vi.fn<AgentTaskClient["listActions"]>(
      async () => [[], null],
    ),
    decideAction: vi.fn<AgentTaskClient["decideAction"]>(
      async () => [pendingAction, null],
    ),
    undoAction: vi.fn<AgentTaskClient["undoAction"]>(
      async () => [pendingAction, null],
    ),
    ...overrides,
  };
}

describe("AgentTaskEffect", () => {
  beforeEach(() => {
    resetAgentTaskStore();
    resetAgentStore();
    vi.clearAllMocks();
  });

  it("loads all tasks once for filtering in the UI and supports a forced refresh", async () => {
    const client = createClient();
    const effect = createAgentTaskEffect(client);

    const first = await effect.loadTasks("completed");
    const cached = await effect.loadTasks("active");
    await effect.loadTasks("all", { force: true });

    expect(first).toEqual([[task], null]);
    expect(cached).toEqual([[task], null]);
    expect(client.listTasks).toHaveBeenCalledTimes(2);
    expect(client.listTasks).toHaveBeenNthCalledWith(1, "all");
    expect(client.listTasks).toHaveBeenNthCalledWith(2, "all");
    expect(useAgentTaskStore.getState().listPhase).toBe("ready");
    expect(useAgentTaskStore.getState().tasks).toEqual([task]);
  });

  it("reports list and detail failures through the store", async () => {
    const failure = {
      code: "AGENT_TASK_NOT_FOUND",
      kind: "not_found",
      message: "任务不存在",
      retryable: false,
    } as const;
    const client = createClient({
      listTasks: vi.fn(async () => [null, failure] as const),
      getTask: vi.fn(async () => [null, failure] as const),
    });
    const effect = createAgentTaskEffect(client);

    await effect.loadTasks();
    expect(useAgentTaskStore.getState()).toMatchObject({
      listPhase: "error",
      error: failure,
    });

    await effect.loadTask("missing");
    expect(useAgentTaskStore.getState().detailPhasesById["missing"]).toBe(
      "error",
    );
    expect(useAgentTaskStore.getState().error).toEqual(failure);
  });

  it("creates, updates and starts task sessions with store side effects", async () => {
    const updatedDetail: AgentTaskDetail = {
      ...detail,
      task: { ...task, progressSummary: "一半", status: "in_progress" },
    };
    const client = createClient({
      updateTask: vi.fn(async () => [updatedDetail, null] as const),
    });
    const effect = createAgentTaskEffect(client);

    const [created, createError] = await effect.createTask({
      title: "准备评审",
      goal: "整理材料",
    });
    expect(createError).toBeNull();
    expect(created?.id).toBe("task-1");
    expect(useAgentTaskStore.getState().tasks).toContainEqual(task);
    expect(toast.success).toHaveBeenCalledWith("已创建任务");

    const [updated, updateError] = await effect.updateTask("task-1", {
      progressSummary: "一半",
    });
    expect(updateError).toBeNull();
    expect(updated?.task.progressSummary).toBe("一半");
    expect(
      useAgentTaskStore.getState().detailsById["task-1"].task.status,
    ).toBe("in_progress");

    const [session, sessionError] = await effect.createTaskSession("task-1");
    expect(sessionError).toBeNull();
    expect(session?.session.taskId).toBe("task-1");
    expect(
      useAgentStore.getState().sessions.find(
        (item) => item.id === session?.session.id,
      )?.taskId,
    ).toBe("task-1");
  });

  it("creates a source-bound task and registers its first session", async () => {
    const sourceTask: AgentTask = {
      ...task,
      source: {
        type: "today_item",
        id: "item-1",
        label: "准备评审",
        snapshot: { type: "today_item", id: "item-1" },
      },
    };
    const sourceSession = {
      id: "session-source",
      title: "新会话",
      taskId: sourceTask.id,
      createdAt: sourceTask.createdAt,
      updatedAt: sourceTask.updatedAt,
    };
    const createTaskFromSource = vi.fn<
      AgentTaskClient["createTaskFromSource"]
    >(async () => [{ task: sourceTask, session: sourceSession }, null]);
    const client = createClient({ createTaskFromSource });
    const effect = createAgentTaskEffect(client);
    const input = {
      source: {
        type: "today_item" as const,
        id: "item-1",
        date: "2026-12-30",
        timezone: "Asia/Shanghai",
      },
      instruction: "整理材料",
      clientRequestId: "source-request-1",
    };

    const [created, error] = await effect.createTaskFromSource(input);

    expect(error).toBeNull();
    expect(created?.task).toEqual(sourceTask);
    expect(createTaskFromSource).toHaveBeenCalledWith(input);
    expect(useAgentTaskStore.getState().tasks).toContainEqual(sourceTask);
    expect(useAgentStore.getState().sessions).toContainEqual(sourceSession);
    expect(useAgentTaskStore.getState().error).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("已创建任务");
  });

  it("loads tasks on hook mount", async () => {
    const client = createClient();
    renderHook(() => useAgentTaskEffect(client));

    await waitFor(() => {
      expect(client.listTasks).toHaveBeenCalledWith("all");
    });
    await waitFor(() => {
      expect(useAgentTaskStore.getState().listPhase).toBe("ready");
    });
  });

  it("keeps state consistent when the model throws", async () => {
    const client = createClient({
      createTask: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const effect = createAgentTaskEffect(client);

    const [created, error] = await act(async () =>
      effect.createTask({ title: "准备评审", goal: "整理材料" }),
    );
    expect(created).toBeNull();
    expect(error).toMatchObject({
      code: "INTERNAL_ERROR",
      message: "创建任务失败",
      retryable: true,
    });
    expect(useAgentTaskStore.getState().error).toEqual(error);
  });

  it("loads actions into a task detail and decides an action without losing others", async () => {
    const otherAction: AgentAction = {
      ...pendingAction,
      id: "action-2",
      kind: "today.update_item",
    };
    const executed: AgentAction = {
      ...pendingAction,
      status: "executed",
      result: {
        targetType: "today_item",
        targetId: "item-1",
        version: "2026-12-30T00:00:02.000Z",
        summary: "已完成事项",
      },
      undo: {
        undoable: true,
        targetType: "today_item",
        targetId: "item-1",
        version: "2026-12-30T00:00:02.000Z",
      },
    };
    const refreshedDetail: AgentTaskDetail = {
      ...detail,
      actions: [executed, otherAction],
    };
    const client = createClient({
      listActions: vi.fn<AgentTaskClient["listActions"]>(
        async () => [[pendingAction, otherAction], null],
      ),
      decideAction: vi.fn<AgentTaskClient["decideAction"]>(
        async () => [executed, null],
      ),
      getTask: vi.fn<AgentTaskClient["getTask"]>(
        async () => [refreshedDetail, null],
      ),
    });
    const effect = createAgentTaskEffect(client);
    useAgentTaskStore.getState().upsertDetail({
      ...detail,
      actions: [pendingAction],
    });

    const [listed, listError] = await effect.loadActions({ taskId: "task-1" });
    expect(listError).toBeNull();
    expect(listed).toHaveLength(2);
    expect(
      useAgentTaskStore.getState().detailsById["task-1"].actions,
    ).toHaveLength(2);

    const [decided, decideError] = await effect.decideAction(
      "action-1",
      "approve",
    );
    expect(decideError).toBeNull();
    expect(decided).toEqual(executed);
    expect(client.decideAction).toHaveBeenCalledWith("action-1", "approve");
    expect(client.getTask).toHaveBeenCalledWith("task-1");
    const state = useAgentTaskStore.getState();
    expect(state.detailsById["task-1"].actions).toEqual([
      executed,
      otherAction,
    ]);
    expect(state.actionBusyById["action-1"]).toBe(false);
    expect(state.actionErrorsById["action-1"]).toBeNull();
  });

  it("undoes an executed action and keeps failure details in the store", async () => {
    const executed: AgentAction = {
      ...pendingAction,
      status: "executed",
      undo: {
        undoable: true,
        targetType: "today_item",
        targetId: "item-1",
        version: "2026-12-30T00:00:02.000Z",
      },
    };
    const undone: AgentAction = {
      ...executed,
      status: "undone",
      undoResult: {
        targetType: "today_item",
        targetId: "item-1",
        version: "2026-12-30T00:00:03.000Z",
        summary: "已撤销事项变更",
      },
    };
    const client = createClient({
      undoAction: vi.fn<AgentTaskClient["undoAction"]>(
        async () => [undone, null],
      ),
      getTask: vi.fn<AgentTaskClient["getTask"]>(async () => [
        { ...detail, actions: [undone] },
        null,
      ]),
    });
    const effect = createAgentTaskEffect(client);
    useAgentTaskStore.getState().upsertDetail({
      ...detail,
      actions: [executed],
    });

    const [result, error] = await effect.undoAction("action-1");
    expect(error).toBeNull();
    expect(result).toEqual(undone);
    expect(
      useAgentTaskStore.getState().detailsById["task-1"].actions[0].status,
    ).toBe("undone");
    expect(useAgentTaskStore.getState().actionBusyById["action-1"]).toBe(
      false,
    );

    const failure = {
      code: "AGENT_ACTION_VERSION_CONFLICT",
      kind: "conflict",
      message: "目标已变化",
      retryable: false,
    } as const;
    const failedClient = createClient({
      decideAction: vi.fn<AgentTaskClient["decideAction"]>(
        async () => [null, failure],
      ),
    });
    const failedEffect = createAgentTaskEffect(failedClient);
    const [failedAction, failedError] = await failedEffect.decideAction(
      "action-1",
      "approve",
    );
    expect(failedAction).toBeNull();
    expect(failedError).toEqual(failure);
    const state = useAgentTaskStore.getState();
    expect(state.error).toEqual(failure);
    expect(state.actionErrorsById["action-1"]).toEqual(failure);
    expect(state.actionBusyById["action-1"]).toBe(false);
  });
});
