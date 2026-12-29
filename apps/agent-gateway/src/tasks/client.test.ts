import { describe, expect, it, vi } from "vitest";
import { TaskClient, TaskClientError } from "./client";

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

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("TaskClient", () => {
  it("proxies task list, create, get, update, and session calls", async () => {
    const requests: Array<{
      url: string;
      method: string;
      token: string | null;
      body: unknown;
    }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      const url = String(input);
      requests.push({
        url,
        method: init?.method ?? "GET",
        token: new Headers(init?.headers).get("X-CraftingTable-Internal-Token"),
        body,
      });
      if (url.includes("/task/list")) {
        return response({ data: { items: [task] } });
      }
      if (url.includes("/task/session/create")) {
        return response({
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
      if (url.includes("/task/create-from-source")) {
        return response({
          data: {
            task: {
              ...task,
              source: { type: "today_item", id: "item-1" },
            },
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
      if (url.includes("/task/get")) {
        return response({
          data: {
            task,
            sessions: [],
            events: [],
            actions: [],
          },
        });
      }
      return response({ data: { task } });
    });
    const client = new TaskClient({
      baseURL: "http://127.0.0.1:4000/",
      token: "internal-token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(await client.list({ status: "open", limit: 10 })).toEqual([task]);
    expect(await client.create({ title: "准备评审", goal: "整理材料" })).toEqual(
      task,
    );
    const fromSource = await client.createFromSource({
      clientRequestId: "source-request",
      source: {
        type: "today_item",
        id: "item-1",
        date: "2026-12-29",
        timezone: "Asia/Shanghai",
      },
      instruction: "帮我安排到明天",
    });
    expect(fromSource.task.source.type).toBe("today_item");
    expect(fromSource.session.id).toBe("session-1");
    expect((await client.get("task/1")).task.id).toBe("task-1");
    expect(await client.update("task-1", { progressSummary: "一半" })).toEqual(
      task,
    );
    expect(
      (await client.createSession("task-1", { clientRequestId: "session-request" }))
        .session.taskId,
    ).toBe("task-1");

    expect(requests.map((request) => request.url)).toEqual([
      "http://127.0.0.1:4000/internal/agent/task/list?status=open&limit=10",
      "http://127.0.0.1:4000/internal/agent/task/create",
      "http://127.0.0.1:4000/internal/agent/task/create-from-source",
      "http://127.0.0.1:4000/internal/agent/task/get?taskId=task%2F1",
      "http://127.0.0.1:4000/internal/agent/task/update",
      "http://127.0.0.1:4000/internal/agent/task/session/create",
    ]);
    expect(requests.every((request) => request.token === "internal-token")).toBe(
      true,
    );
    expect(requests[0].method).toBe("GET");
    expect(requests[1]).toMatchObject({
      method: "POST",
      body: { title: "准备评审", goal: "整理材料" },
    });
    expect(requests[2]).toMatchObject({
      method: "POST",
      body: {
        clientRequestId: "source-request",
        source: {
          type: "today_item",
          id: "item-1",
          date: "2026-12-29",
          timezone: "Asia/Shanghai",
        },
        instruction: "帮我安排到明天",
      },
    });
    expect(requests[4].body).toEqual({
      taskId: "task-1",
      progressSummary: "一半",
    });
    expect(requests[5].body).toEqual({
      taskId: "task-1",
      clientRequestId: "session-request",
    });
  });

  it("preserves Go task errors and rejects invalid JSON", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        response(
          {
            error: {
              code: "AGENT_TASK_NOT_FOUND",
              message: "任务不存在",
            },
          },
          404,
        ),
      )
      .mockResolvedValueOnce(new Response("not-json", { status: 502 }));
    const client = new TaskClient({
      baseURL: "http://127.0.0.1:4000",
      token: "token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.get("missing")).rejects.toMatchObject({
      name: "TaskClientError",
      status: 404,
      code: "AGENT_TASK_NOT_FOUND",
      message: "任务不存在",
    });
    const invalid = await client.get("broken").catch((error: unknown) => error);
    expect(invalid).toBeInstanceOf(TaskClientError);
    expect(invalid).toMatchObject({
      status: 502,
      code: "AGENT_TASK_INVALID_RESPONSE",
    });
  });
});
