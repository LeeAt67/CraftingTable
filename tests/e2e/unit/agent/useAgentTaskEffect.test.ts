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
import type { AgentTask, AgentTaskDetail } from "@/models/agentTaskContracts";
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

function createClient(overrides: Partial<AgentTaskClient> = {}): AgentTaskClient {
  return {
    listTasks: vi.fn<AgentTaskClient["listTasks"]>(async () => [[task], null]),
    getTask: vi.fn<AgentTaskClient["getTask"]>(async () => [detail, null]),
    createTask: vi.fn<AgentTaskClient["createTask"]>(async () => [task, null]),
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
});
