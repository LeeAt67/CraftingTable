import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  GoHttpAgentStore,
  GoHttpAgentStoreError,
} from "./goHttpAgentStore";

const runningServers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    runningServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error) {
              reject(error);
              return;
            }
            resolve();
          });
        }),
    ),
  );
});

async function startServer(
  handler: Parameters<typeof createServer>[1],
): Promise<string> {
  const server = createServer(handler);
  runningServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("test server has no TCP address");
  }
  return `http://127.0.0.1:${address.port}`;
}

describe("GoHttpAgentStore", () => {
  it("posts an authenticated run command and unwraps the data envelope", async () => {
    let recordedToken = "";
    let requestUrl = "";
    const baseURL = await startServer(async (request, response) => {
      recordedToken = String(request.headers["x-craftingtable-internal-token"]);
      requestUrl = request.url ?? "";
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          data: {
            runId: "run-1",
            sessionId: "session-1",
            userMessageId: "user-1",
            assistantMessageId: "assistant-1",
            assistantPartId: "part-1",
            reasoningPartId: "reasoning-1",
            initialModelStepId: "step-1",
            status: "running",
            replayed: false,
          },
        }),
      );
    });
    const store = new GoHttpAgentStore({
      baseURL,
      token: "test-token",
    });

    const result = await store.createRun({
      sessionId: "session-1",
      clientRequestId: "request-1",
      userMessage: { id: "user-1", text: "hello" },
    });

    expect(recordedToken).toBe("test-token");
    expect(requestUrl).toBe("/internal/agent/run/create");
    expect(result).toEqual({
      runId: "run-1",
      sessionId: "session-1",
      userMessageId: "user-1",
      assistantMessageId: "assistant-1",
      assistantPartId: "part-1",
      reasoningPartId: "reasoning-1",
      initialModelStepId: "step-1",
      status: "running",
      replayed: false,
    });
  });

  it("preserves the stable Go error without exposing the token", async () => {
    const baseURL = await startServer((_request, response) => {
      response.statusCode = 409;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          error: {
            code: "AGENT_REQUEST_ID_CONFLICT",
            kind: "conflict",
            message: "request id conflict",
            retryable: false,
            requestId: "request-id-1",
          },
        }),
      );
    });
    const store = new GoHttpAgentStore({
      baseURL,
      token: "secret-token",
    });

    const error = await store
      .createRun({
        sessionId: "session-1",
        clientRequestId: "request-1",
        userMessage: { id: "user-1", text: "hello" },
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GoHttpAgentStoreError);
    expect(error).toMatchObject({
      code: "AGENT_REQUEST_ID_CONFLICT",
      kind: "conflict",
      message: "request id conflict",
      retryable: false,
      requestId: "request-id-1",
    });
    expect(String(error)).not.toContain("secret-token");
  });

  it("uses the retry command for a regenerated run", async () => {
    let requestUrl = "";
    let requestBody: unknown;
    const baseURL = await startServer(async (request, response) => {
      requestUrl = request.url ?? "";
      for await (const chunk of request) {
        requestBody = JSON.parse(String(chunk));
      }
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          data: {
            runId: "run-2",
            sessionId: "session-1",
            userMessageId: "user-1",
            assistantMessageId: "assistant-1",
            assistantPartId: "part-2",
            reasoningPartId: "reasoning-2",
            initialModelStepId: "step-2",
            status: "running",
            replayed: false,
          },
        }),
      );
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });

    await store.createRun({
      sessionId: "session-1",
      clientRequestId: "request-2",
      userMessage: { id: "user-1", text: "hello" },
      retryAssistantMessageId: "assistant-1",
    });

    expect(requestUrl).toBe("/internal/agent/run/retry");
    expect(requestBody).toEqual({
      sessionId: "session-1",
      clientRequestId: "request-2",
      assistantMessageId: "assistant-1",
    });
  });

  it("sends the model step terminal status and error code", async () => {
    let requestUrl = "";
    let requestBody: unknown;
    const baseURL = await startServer(async (request, response) => {
      requestUrl = request.url ?? "";
      for await (const chunk of request) {
        requestBody = JSON.parse(String(chunk));
      }
      response.statusCode = 204;
      response.end();
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });

    await store.completeModelStep({
      runId: "run-1",
      stepId: "step-1",
      stepNumber: 0,
      status: "failed",
      text: "",
      reasoningText: "",
      finishReason: "error",
      errorCode: "RUNTIME_MAX_STEPS",
      contextSnapshot: {
        version: 1,
        estimator: "heuristic-v1",
        stepIndex: 0,
      },
    });

    expect(requestUrl).toBe("/internal/agent/model-step/complete");
    expect(requestBody).toEqual({
      runId: "run-1",
      stepId: "step-1",
      stepNumber: 0,
      status: "failed",
      text: "",
      reasoningText: "",
      finishReason: "error",
      errorCode: "RUNTIME_MAX_STEPS",
      contextSnapshot: {
        version: 1,
        estimator: "heuristic-v1",
        stepIndex: 0,
      },
    });
  });

  it("forwards the Core tool invocation ID unchanged", async () => {
    let requestUrl = "";
    let requestBody: unknown;
    const baseURL = await startServer(async (request, response) => {
      requestUrl = request.url ?? "";
      for await (const chunk of request) {
        requestBody = JSON.parse(String(chunk));
      }
      response.statusCode = 204;
      response.end();
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });

    await store.startToolInvocation({
      invocationId: "tool-fixed",
      runId: "run-1",
      stepId: "step-1",
      providerCallId: "provider-call-1",
      toolName: "today_search",
      toolVersion: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      arguments: { query: "today" },
    });

    expect(requestUrl).toBe("/internal/agent/tool-call/create");
    expect(requestBody).toEqual({
      invocationId: "tool-fixed",
      runId: "run-1",
      parentStepId: "step-1",
      providerCallId: "provider-call-1",
      toolName: "today_search",
      toolVersion: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      arguments: { query: "today" },
    });
  });

  it("completes a tool invocation with the persisted tool step id", async () => {
    const createBodies: unknown[] = [];
    const completeBodies: unknown[] = [];
    const baseURL = await startServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      const body: unknown = JSON.parse(
        Buffer.concat(chunks).toString("utf8"),
      );
      if (request.url === "/internal/agent/tool-call/create") {
        createBodies.push(body);
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify({ data: { stepId: "tool-step-persisted" } }),
        );
        return;
      }
      if (request.url === "/internal/agent/tool-call/complete") {
        completeBodies.push(body);
        response.statusCode = 204;
        response.end();
        return;
      }
      response.statusCode = 404;
      response.end();
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });
    const completion = {
      runId: "run-1",
      stepId: "model-step-1",
      providerCallId: "provider-call-1",
      toolName: "today_search",
      result: { type: "result" as const, output: { matches: 1 } },
      encodedBytes: 14,
    };

    await store.startToolInvocation({
      invocationId: "tool-fixed",
      runId: "run-1",
      stepId: "model-step-1",
      providerCallId: "provider-call-1",
      toolName: "today_search",
      toolVersion: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      arguments: { query: "today" },
    });
    // 保留的映射已被前一次完成消费；后续完成应回退到调用方提供的 stepId。
    await store.completeToolInvocation(completion);

    expect(createBodies).toEqual([
      {
        invocationId: "tool-fixed",
        runId: "run-1",
        parentStepId: "model-step-1",
        providerCallId: "provider-call-1",
        toolName: "today_search",
        toolVersion: "1.0.0",
        skillName: "today",
        skillVersion: "1.0.0",
        arguments: { query: "today" },
      },
    ]);
    expect(completeBodies).toEqual([
      {
        runId: "run-1",
        stepId: "tool-step-persisted",
        providerCallId: "provider-call-1",
        toolName: "today_search",
        result: { type: "result", output: { matches: 1 } },
        encodedBytes: 14,
      },
    ]);

    await store.completeToolInvocation(completion);

    expect(completeBodies).toHaveLength(2);
    expect(completeBodies[1]).toMatchObject({ stepId: "model-step-1" });
  });

  it("sends the terminal tool status in the completion body", async () => {
    const completeBodies: unknown[] = [];
    const baseURL = await startServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      if (request.url === "/internal/agent/tool-call/complete") {
        completeBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        response.statusCode = 204;
        response.end();
        return;
      }
      response.statusCode = 404;
      response.end();
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });

    await store.completeToolInvocation({
      runId: "run-1",
      stepId: "tool-step-1",
      providerCallId: "provider-call-1",
      toolName: "ask_question",
      status: "cancelled",
      result: {
        type: "error",
        error: { code: "TOOL_CANCELLED", message: "cancelled" },
      },
      encodedBytes: 9,
    });

    expect(completeBodies).toEqual([
      expect.objectContaining({ status: "cancelled" }),
    ]);
  });

  it("saves complete plan snapshots through the internal plan endpoint", async () => {
    let requestUrl = "";
    let requestBody: unknown;
    const baseURL = await startServer(async (request, response) => {
      requestUrl = request.url ?? "";
      for await (const chunk of request) {
        requestBody = JSON.parse(String(chunk));
      }
      response.statusCode = 204;
      response.end();
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });
    const plan = {
      planId: "plan-1",
      revision: 2,
      explanation: "先确认，再执行。",
      steps: [
        { id: "step-1", title: "确认", status: "completed" as const },
        { id: "step-2", title: "执行", status: "in_progress" as const },
      ],
    };

    await store.savePlan({ runId: "run-1", plan });

    expect(requestUrl).toBe("/internal/agent/plan/save");
    expect(requestBody).toEqual({ runId: "run-1", plan });
  });

  it("forwards taskId when creating a task session and preserves not-found errors", async () => {
    let requestUrl = "";
    let requestBody: unknown;
    let mode: "ok" | "missing" = "ok";
    const baseURL = await startServer(async (request, response) => {
      requestUrl = request.url ?? "";
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      requestBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      response.setHeader("content-type", "application/json");
      if (mode === "missing") {
        response.statusCode = 404;
        response.end(
          JSON.stringify({
            error: {
              code: "AGENT_TASK_NOT_FOUND",
              kind: "not_found",
              message: "任务不存在",
              retryable: false,
            },
          }),
        );
        return;
      }
      response.end(
        JSON.stringify({
          data: {
            session: {
              id: "session-1",
              title: "新会话",
              taskId: "task-1",
              createdAt: "2026-12-30T00:00:00.000Z",
              updatedAt: "2026-12-30T00:00:00.000Z",
            },
          },
        }),
      );
    });
    const store = new GoHttpAgentStore({ baseURL, token: "test-token" });

    await store.createSession({
      clientRequestId: "session-request-1",
      taskId: "task-1",
    });

    expect(requestUrl).toBe("/internal/agent/session/create");
    expect(requestBody).toEqual({
      clientRequestId: "session-request-1",
      taskId: "task-1",
    });

    mode = "missing";
    const error = await store
      .createSession({ clientRequestId: "session-request-2", taskId: "missing" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GoHttpAgentStoreError);
    expect(error).toMatchObject({
      status: 404,
      code: "AGENT_TASK_NOT_FOUND",
      kind: "not_found",
    });
  });
});
