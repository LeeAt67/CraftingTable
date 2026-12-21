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
    if (url.endsWith("/question/answer")) {
      return Response.json({
        data: { invocationId: "tool-1", status: "accepted" },
      });
    }
    if (url.endsWith("/ui/submit")) {
      return Response.json({
        data: { invocationId: "tool-ui-1", status: "accepted" },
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

  it("posts answers through the gateway", async () => {
    const fetchImpl = gatewayFetch();
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    await model.answerQuestion({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      clientRequestId: "answer-1",
      action: "answer",
      answer: { selectedOptionIds: ["now"] },
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://gateway.test/api/agent/question/answer",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          sessionId: "session-1",
          runId: "run-1",
          invocationId: "tool-1",
          clientRequestId: "answer-1",
          action: "answer",
          answer: { selectedOptionIds: ["now"] },
        }),
      }),
    );
  });

  it("posts generative ui submissions through the gateway", async () => {
    const fetchImpl = gatewayFetch();
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });
    const request = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-ui-1",
      clientRequestId: "ui-request-1",
      action: "submit" as const,
      values: { topic: "周报" },
    };

    await model.submitGenerativeUi(request);

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://gateway.test/api/agent/ui/submit",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  });

  it("preserves AGENT_UI_ALREADY_SUBMITTED from the gateway", async () => {
    const fetchImpl = vi.fn<AgentFetch>(async () =>
      Response.json(
        {
          error: {
            code: "AGENT_UI_ALREADY_SUBMITTED",
            kind: "conflict",
            message: "表单已经提交",
            retryable: false,
          },
        },
        { status: 409 },
      ),
    );
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    const [data, error] = await model.submitGenerativeUi({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-ui-1",
      clientRequestId: "ui-request-2",
      action: "skip",
    });

    expect(data).toBeNull();
    expect(error).toMatchObject({
      code: "AGENT_UI_ALREADY_SUBMITTED",
      kind: "conflict",
    });
  });

  it("preserves stable question errors from the gateway", async () => {
    const fetchImpl = vi.fn<AgentFetch>(async () =>
      Response.json(
        {
          error: {
            code: "AGENT_QUESTION_ALREADY_ANSWERED",
            kind: "conflict",
            message: "问题已回答",
            retryable: false,
          },
        },
        { status: 409 },
      ),
    );
    const model = createApiAgentSessionClient({
      gatewayBaseUrl: "http://gateway.test/api/agent",
      fetchImpl,
    });

    const [data, error] = await model.answerQuestion({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      clientRequestId: "answer-2",
      action: "skip",
    });

    expect(data).toBeNull();
    expect(error).toMatchObject({
      code: "AGENT_QUESTION_ALREADY_ANSWERED",
      kind: "conflict",
    });
  });
});
