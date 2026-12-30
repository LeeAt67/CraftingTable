import { describe, expect, it, vi } from "vitest";
import { ActionClient, ActionClientError } from "./client";

const action = {
  id: "action-1",
  taskId: "task-1",
  sessionId: "session-1",
  runId: "run-1",
  kind: "today.create_item" as const,
  input: {
    actionKind: "today.create_item",
    reason: "整理今天的事项",
    title: "准备评审",
  },
  preview: { title: "创建事项：准备评审" },
  riskLevel: "low" as const,
  status: "pending" as const,
  idempotencyKey: "run-1:call-1",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ActionClient", () => {
  it("proxies propose, list, get, decide, and undo calls", async () => {
    const requests: Array<{
      url: string;
      method: string;
      token: string | null;
      body: unknown;
    }> = [];
    const fetchImpl = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const body =
          typeof init?.body === "string"
            ? JSON.parse(init.body)
            : undefined;
        const url = String(input);
        requests.push({
          url,
          method: init?.method ?? "GET",
          token: new Headers(init?.headers).get(
            "X-CraftingTable-Internal-Token",
          ),
          body,
        });
        if (url.includes("/action/list")) {
          return response({ data: { items: [action] } });
        }
        if (url.includes("/action/decide")) {
          return response({
            data: { action: { ...action, status: "executed" } },
          });
        }
        if (url.includes("/action/undo")) {
          return response({
            data: { action: { ...action, status: "undone" } },
          });
        }
        return response({ data: { action } });
      },
    );
    const client = new ActionClient({
      baseURL: "http://127.0.0.1:4000/",
      token: "internal-token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const input = {
      actionKind: "today.create_item" as const,
      reason: "整理今天的事项",
      title: "准备评审",
    };

    expect(
      await client.propose({
        sessionId: "session-1",
        runId: "run-1",
        taskId: "task-1",
        toolInvocationId: "tool-1",
        idempotencyKey: "run-1:call-1",
        input,
      }),
    ).toEqual(action);
    expect(
      await client.list({
        taskId: "task/1",
        sessionId: "session-1",
        status: "pending",
        limit: 5,
      }),
    ).toEqual([action]);
    expect(await client.get("action/1")).toEqual(action);
    expect(await client.decide("action-1", "approve")).toMatchObject({
      id: "action-1",
      status: "executed",
    });
    expect(await client.undo("action-1")).toMatchObject({
      id: "action-1",
      status: "undone",
    });

    expect(requests.map((request) => request.url)).toEqual([
      "http://127.0.0.1:4000/internal/agent/action/propose",
      "http://127.0.0.1:4000/internal/agent/action/list?taskId=task%2F1&sessionId=session-1&status=pending&limit=5",
      "http://127.0.0.1:4000/internal/agent/action/get?actionId=action%2F1",
      "http://127.0.0.1:4000/internal/agent/action/decide",
      "http://127.0.0.1:4000/internal/agent/action/undo",
    ]);
    expect(
      requests.every((request) => request.token === "internal-token"),
    ).toBe(true);
    expect(requests[0]).toMatchObject({
      method: "POST",
      body: {
        sessionId: "session-1",
        runId: "run-1",
        taskId: "task-1",
        toolInvocationId: "tool-1",
        idempotencyKey: "run-1:call-1",
        input,
      },
    });
    expect(requests[1].method).toBe("GET");
    expect(requests[2].method).toBe("GET");
    expect(requests[3].body).toEqual({
      actionId: "action-1",
      decision: "approve",
    });
    expect(requests[4].body).toEqual({ actionId: "action-1" });
  });

  it("preserves Go action errors and rejects invalid JSON", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        response(
          {
            error: {
              code: "AGENT_ACTION_VERSION_CONFLICT",
              message: "事项已变化",
            },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(new Response("not-json", { status: 502 }));
    const client = new ActionClient({
      baseURL: "http://127.0.0.1:4000",
      token: "token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.decide("missing", "approve")).rejects.toMatchObject({
      name: "ActionClientError",
      status: 409,
      code: "AGENT_ACTION_VERSION_CONFLICT",
      message: "事项已变化",
    });
    const invalid = await client.get("broken").catch((error: unknown) => error);
    expect(invalid).toBeInstanceOf(ActionClientError);
    expect(invalid).toMatchObject({
      status: 502,
      code: "AGENT_ACTION_INVALID_RESPONSE",
    });
  });
});
