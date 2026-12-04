import { describe, expect, it, vi } from "vitest";
import { createApiAgentSessionClient } from "@/models/agentModel";
import type { AgentFetch } from "@/models/agentTransport";

function gatewayFetch() {
  return vi.fn<AgentFetch>(async (input) => {
    const url = String(input);
    if (url.endsWith("/session/list")) {
      return Response.json({ data: [] });
    }
    if (url.endsWith("/session/get?sessionId=session-1")) {
      return Response.json({ data: {} });
    }
    if (url.endsWith("/session/create")) {
      return Response.json({
        data: {
          session: {
            id: "session-1",
            title: "New session",
            createdAt: "2026-12-04T00:00:00.000Z",
            updatedAt: "2026-12-04T00:00:00.000Z",
          },
        },
      });
    }
    if (url.endsWith("/run/cancel")) {
      return Response.json({
        data: { runId: "run-1", status: "cancelled" },
      });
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
}

describe("API Agent session model", () => {
  it("routes session operations through the gateway", async () => {
    const fetchImpl = gatewayFetch();
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    await model.listSessions();
    await model.getSession("session-1");
    await model.createSession({ clientRequestId: "request-1" });

    expect(fetchImpl.mock.calls.map(([input]) => String(input))).toEqual([
      "http://gateway.test/api/agent/session/list",
      "http://gateway.test/api/agent/session/get?sessionId=session-1",
      "http://gateway.test/api/agent/session/create",
    ]);
  });

  it("cancels a run without duplicating the gateway prefix", async () => {
    const fetchImpl = gatewayFetch();
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    await model.cancelRun({ sessionId: "session-1", runId: "run-1" });

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://gateway.test/api/agent/run/cancel",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ sessionId: "session-1", runId: "run-1" }),
      }),
    );
  });

  it("can cancel by session before a run id is available", async () => {
    const fetchImpl = gatewayFetch();
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    await model.cancelRun({ sessionId: "session-1" });

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://gateway.test/api/agent/run/cancel",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ sessionId: "session-1" }),
      }),
    );
  });
});
