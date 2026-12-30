import { describe, expect, it, vi } from "vitest";
import {
  createApiAgentTaskClient,
  createFakeAgentTaskModel,
} from "@/models/agentTaskModel";
import type { AgentFetch } from "@/models/agentTransport";

const task = {
  id: "task-1",
  title: "准备评审",
  goal: "整理材料",
  status: "open" as const,
  source: { type: "manual" as const },
  planRevision: 0,
  progressSummary: "",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

const detail = {
  task,
  sessions: [],
  events: [],
  actions: [],
};

describe("API Agent task model", () => {
  it("routes task list, create, get, update and session calls through the gateway", async () => {
    const requests: Array<{
      url: string;
      method: string;
      body?: unknown;
    }> = [];
    const fetchImpl = vi.fn<AgentFetch>(async (input, init) => {
      const url = String(input);
      requests.push({
        url,
        method: init?.method ?? "GET",
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (url.endsWith("/tasks/task-1") && (init?.method ?? "GET") === "GET") {
        return Response.json({ data: detail });
      }
      if (url.endsWith("/tasks/task-1") && init?.method === "PATCH") {
        return Response.json({ data: detail });
      }
      if (url.endsWith("/tasks/task-1/sessions")) {
        return Response.json({
          data: {
            task,
            session: {
              id: "session-1",
              title: "新会话",
              taskId: "task-1",
              createdAt: task.createdAt,
              updatedAt: task.updatedAt,
            },
          },
        });
      }
      if (url.endsWith("/tasks") && init?.method === "POST") {
        return Response.json({ data: { task } });
      }
      if (url.endsWith("/tasks") || url.includes("/tasks?")) {
        return Response.json({ data: { items: [task] } });
      }
      return Response.json(
        {
          error: {
            code: "NOT_FOUND",
            kind: "not_found",
            message: "unexpected URL",
            retryable: false,
          },
        },
        { status: 404 },
      );
    });
    const model = createApiAgentTaskClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    expect(await model.listTasks("all")).toEqual([[task], null]);
    expect(
      await model.listTasks("waiting_for_approval"),
    ).toEqual([[task], null]);
    expect(await model.createTask({ title: "准备评审", goal: "整理材料" })).toEqual(
      [task, null],
    );
    expect(await model.getTask("task-1")).toEqual([detail, null]);
    expect(
      await model.updateTask("task-1", { progressSummary: "一半" }),
    ).toEqual([detail, null]);
    expect(
      await model.createTaskSession("task-1", {
        clientRequestId: "session-request-1",
      }),
    ).toEqual(
      [
        {
          task,
          session: {
            id: "session-1",
            title: "新会话",
            taskId: "task-1",
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
          },
        },
        null,
      ],
    );

    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual(
      [
        "GET http://gateway.test/api/agent/tasks",
        "GET http://gateway.test/api/agent/tasks?status=waiting_for_approval",
        "POST http://gateway.test/api/agent/tasks",
        "GET http://gateway.test/api/agent/tasks/task-1",
        "PATCH http://gateway.test/api/agent/tasks/task-1",
        "POST http://gateway.test/api/agent/tasks/task-1/sessions",
      ],
    );
    expect(requests[2].body).toEqual({
      title: "准备评审",
      goal: "整理材料",
    });
    expect(requests[4].body).toEqual({ progressSummary: "一半" });
    expect(requests[5].body).toEqual({
      clientRequestId: "session-request-1",
    });
  });

  it("unwraps gateway task errors into the model result tuple", async () => {
    const fetchImpl = vi.fn<AgentFetch>(async () =>
      Response.json(
        {
          error: {
            code: "AGENT_TASK_NOT_FOUND",
            kind: "not_found",
            message: "任务不存在",
            retryable: false,
          },
        },
        { status: 404 },
      ),
    );
    const model = createApiAgentTaskClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    const [data, error] = await model.getTask("missing");
    expect(data).toBeNull();
    expect(error).toMatchObject({
      code: "AGENT_TASK_NOT_FOUND",
      kind: "not_found",
      message: "任务不存在",
      retryable: false,
    });
  });

  it("creates a task from source through the gateway and preserves source errors", async () => {
    const requests: Array<{
      url: string;
      method: string;
      body?: unknown;
    }> = [];
    const fetchImpl = vi.fn<AgentFetch>(async (input, init) => {
      const url = String(input);
      requests.push({
        url,
        method: init?.method ?? "GET",
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (
        url.endsWith("/tasks/from-source") &&
        typeof init?.body === "string" &&
        !init.body.includes("missing-doc")
      ) {
        return Response.json({
          data: {
            task,
            session: {
              id: "session-1",
              title: "新会话",
              taskId: task.id,
              createdAt: task.createdAt,
              updatedAt: task.updatedAt,
            },
          },
        });
      }
      return Response.json(
        {
          error: {
            code: "AGENT_TASK_SOURCE_NOT_FOUND",
            kind: "not_found",
            message: "来源不存在或已被删除",
            retryable: false,
          },
        },
        { status: 404 },
      );
    });
    const model = createApiAgentTaskClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    const [created, createError] = await model.createTaskFromSource({
      clientRequestId: "source-request-1",
      source: {
        type: "today_item",
        id: "item-1",
        date: "2026-12-30",
        timezone: "Asia/Shanghai",
      },
      instruction: "整理材料",
    });
    expect(createError).toBeNull();
    expect(created?.task).toEqual(task);
    expect(created?.session.taskId).toBe(task.id);
    expect(requests).toEqual([
      {
        url: "http://gateway.test/api/agent/tasks/from-source",
        method: "POST",
        body: {
          clientRequestId: "source-request-1",
          source: {
            type: "today_item",
            id: "item-1",
            date: "2026-12-30",
            timezone: "Asia/Shanghai",
          },
          instruction: "整理材料",
        },
      },
    ]);

    const [missing, missingError] = await model.createTaskFromSource({
      clientRequestId: "source-request-2",
      source: { type: "doc", id: "missing-doc" },
    });
    expect(missing).toBeNull();
    expect(missingError).toMatchObject({
      code: "AGENT_TASK_SOURCE_NOT_FOUND",
      kind: "not_found",
      message: "来源不存在或已被删除",
      retryable: false,
    });
  });

  it("lists, decides, and undoes actions through the gateway", async () => {
    const action = {
      id: "action-1",
      taskId: "task-1",
      sessionId: "session-1",
      kind: "today.complete_item" as const,
      input: { actionKind: "today.complete_item", reason: "完成它" },
      preview: { title: "完成事项：准备评审" },
      riskLevel: "medium" as const,
      status: "pending" as const,
      idempotencyKey: "run-1:call-1",
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:01.000Z",
    };
    const requests: Array<{
      url: string;
      method: string;
      body?: unknown;
    }> = [];
    const fetchImpl = vi.fn<AgentFetch>(async (input, init) => {
      const url = String(input);
      requests.push({
        url,
        method: init?.method ?? "GET",
        body:
          typeof init?.body === "string"
            ? JSON.parse(init.body)
            : undefined,
      });
      if (url.includes("/actions/action%2F1/decision")) {
        return Response.json({
          data: { ...action, status: "executed" },
        });
      }
      if (url.includes("/actions/action-1/undo")) {
        return Response.json({
          data: { ...action, status: "undone" },
        });
      }
      return Response.json({ data: { items: [action] } });
    });
    const model = createApiAgentTaskClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    expect(
      await model.listActions({
        taskId: "task-1",
        sessionId: "session-1",
        status: "pending",
        limit: 5,
      }),
    ).toEqual([[action], null]);
    expect(await model.decideAction("action/1", "approve")).toEqual([
      { ...action, status: "executed" },
      null,
    ]);
    expect(await model.undoAction("action-1")).toEqual([
      { ...action, status: "undone" },
      null,
    ]);
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual(
      [
        "GET http://gateway.test/api/agent/actions?taskId=task-1&sessionId=session-1&status=pending&limit=5",
        "POST http://gateway.test/api/agent/actions/action%2F1/decision",
        "POST http://gateway.test/api/agent/actions/action-1/undo",
      ],
    );
    expect(requests[1].body).toEqual({ decision: "approve" });
    expect(requests[2].body).toEqual({});
  });

  it("preserves action errors from the gateway", async () => {
    const fetchImpl = vi.fn<AgentFetch>(async () =>
      Response.json(
        {
          error: {
            code: "AGENT_ACTION_VERSION_CONFLICT",
            kind: "conflict",
            message: "目标已变化",
            retryable: false,
          },
        },
        { status: 409 },
      ),
    );
    const model = createApiAgentTaskClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    const [action, error] = await model.decideAction("action-1", "approve");
    expect(action).toBeNull();
    expect(error).toMatchObject({
      code: "AGENT_ACTION_VERSION_CONFLICT",
      kind: "conflict",
      message: "目标已变化",
      retryable: false,
    });
  });
});

describe("fake Agent task model", () => {
  it("creates, updates, filters and reuses task sessions", async () => {
    const model = createFakeAgentTaskModel();
    const [created, createError] = await model.createTask({
      title: "  准备评审  ",
      goal: "  整理材料  ",
    });
    expect(createError).toBeNull();
    expect(created).toMatchObject({
      title: "准备评审",
      goal: "整理材料",
      status: "open",
    });

    const [updated, updateError] = await model.updateTask(created!.id, {
      status: "completed",
      progressSummary: "  已整理  ",
    });
    expect(updateError).toBeNull();
    expect(updated?.task).toMatchObject({
      status: "completed",
      progressSummary: "已整理",
    });

    expect((await model.listTasks("active"))[0]).toHaveLength(0);
    expect((await model.listTasks("completed"))[0]).toHaveLength(1);
    expect((await model.listTasks("all"))[0]).toHaveLength(1);

    const [first] = await model.createTaskSession(created!.id, {
      clientRequestId: "session-request-1",
    });
    const [replayed] = await model.createTaskSession(created!.id, {
      clientRequestId: "session-request-1",
    });
    const [second] = await model.createTaskSession(created!.id, {
      clientRequestId: "session-request-2",
    });
    expect(first?.session.taskId).toBe(created!.id);
    expect(replayed?.session.id).toBe(first?.session.id);
    expect(second?.session.id).not.toBe(first?.session.id);
  });

  it("creates source-bound tasks with snapshots, idempotency and no accidental replay", async () => {
    const model = createFakeAgentTaskModel();
    const input = {
      clientRequestId: "source-request-1",
      source: {
        type: "today_item" as const,
        id: "item-1",
        date: "2026-12-30",
        timezone: "Asia/Shanghai",
      },
    };

    const [first, firstError] = await model.createTaskFromSource(input);
    expect(firstError).toBeNull();
    expect(first?.task.goal).toBe("处理：今日事项");
    expect(first?.task.source).toMatchObject({
      type: "today_item",
      id: "item-1",
      snapshot: {
        type: "today_item",
        id: "item-1",
        date: "2026-12-30",
        timezone: "Asia/Shanghai",
      },
    });
    expect(first?.session.taskId).toBe(first?.task.id);

    const [replayed] = await model.createTaskFromSource(input);
    expect(replayed?.task.id).toBe(first?.task.id);
    expect(replayed?.session.id).toBe(first?.session.id);

    const [conflict, conflictError] = await model.createTaskFromSource({
      ...input,
      instruction: "另一条指令",
    });
    expect(conflict).toBeNull();
    expect(conflictError?.code).toBe("AGENT_REQUEST_ID_CONFLICT");

    const [withoutRequestId] = await model.createTaskFromSource({
      source: {
        type: "doc",
        id: "doc-1",
        selection: { text: "**重点**内容" },
      },
      instruction: "整理成行动项",
    });
    const [secondWithoutRequestId] = await model.createTaskFromSource({
      source: {
        type: "doc",
        id: "doc-1",
        selection: { text: "**重点**内容" },
      },
      instruction: "整理成行动项",
    });
    expect(withoutRequestId?.task.id).not.toBe(secondWithoutRequestId?.task.id);
    expect(withoutRequestId?.task.source.snapshot).toMatchObject({
      type: "doc",
      id: "doc-1",
      hasSelection: true,
      selectedText: "**重点**内容",
    });
  });
});
