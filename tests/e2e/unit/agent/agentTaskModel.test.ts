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
});
