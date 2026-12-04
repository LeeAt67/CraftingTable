import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import type {
  AgentCore,
  AgentRunInput,
} from "@craftingtable/agent-core";
import { createAgentCore } from "@craftingtable/agent-core";
import type { ModelPort } from "@craftingtable/agent-model";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import { ToolRegistry } from "@craftingtable/agent-tools";
import { createGatewayServer } from "./server";
import { MemoryAgentStore } from "./store/memoryAgentStore";

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: {
    total: 5,
    text: 5,
    reasoning: undefined,
  },
};

const servers: Array<{ close: (callback: (error?: Error) => void) => void }> = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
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

function textModel(text: string) {
  return new MockLanguageModelV4({
    doStream: {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "text-1" });
          controller.enqueue({
            type: "text-delta",
            id: "text-1",
            delta: text,
          });
          controller.enqueue({ type: "text-end", id: "text-1" });
          controller.enqueue({
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage,
          });
          controller.close();
        },
      }),
    },
  });
}

function controlledTextModel(text: string, release: Promise<void>) {
  return new MockLanguageModelV4({
    doStream: {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "text-1" });
          controller.enqueue({
            type: "text-delta",
            id: "text-1",
            delta: text,
          });
          void release.then(() => {
            controller.enqueue({ type: "text-end", id: "text-1" });
            controller.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: undefined },
              usage,
            });
            controller.close();
          });
        },
      }),
    },
  });
}

function abortableTextModel(text: string) {
  return new MockLanguageModelV4({
    doStream: async (options) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "text-1" });
          controller.enqueue({
            type: "text-delta",
            id: "text-1",
            delta: text,
          });
          const finish = () => {
            try {
              controller.enqueue({ type: "text-end", id: "text-1" });
              controller.enqueue({
                type: "finish",
                finishReason: { unified: "stop", raw: undefined },
                usage,
              });
              controller.close();
            } catch {
              // The stream may already be closed by the AI SDK.
            }
          };
          options.abortSignal?.addEventListener("abort", finish, {
            once: true,
          });
        },
      });
      return { stream };
    },
  });
}

async function startGateway(model: MockLanguageModelV4, store: MemoryAgentStore) {
  const server = createGatewayServer({
    store,
    model,
    instructions: "Reply concisely.",
    tools: {},
    skills: [],
    maxSteps: 2,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function startBuiltinGateway(
  core: AgentCore,
  store: MemoryAgentStore,
) {
  const server = createGatewayServer({
    store,
    runtime: "builtin",
    model: null,
    core,
    tools: {},
    skills: [],
    maxSteps: 2,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function startBuiltinFactoryGateway(
  createCore: Parameters<typeof createGatewayServer>[0]["createCore"],
  store: MemoryAgentStore,
) {
  const server = createGatewayServer({
    store,
    runtime: "builtin",
    model: null,
    createCore,
    tools: {},
    skills: [],
    maxSteps: 2,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function builtinTextCore(text: string): AgentCore {
  return {
    async *run(
      input: AgentRunInput,
    ): AsyncIterable<AgentEvent> {
      const runId = input.runId ?? "run-builtin";
      const base = {
        version: 1 as const,
        sessionId: input.sessionId,
        runId,
        timestamp: "2026-12-04T00:00:00.000Z",
      };
      yield {
        ...base,
        id: "event-1",
        seq: 1,
        type: "run-start",
        data: {},
      };
      yield {
        ...base,
        id: "event-2",
        seq: 2,
        type: "text-start",
        data: {},
      };
      yield {
        ...base,
        id: "event-3",
        seq: 3,
        type: "text-delta",
        data: { text },
      };
      yield {
        ...base,
        id: "event-4",
        seq: 4,
        type: "text-end",
        data: {},
      };
      yield {
        ...base,
        id: "event-5",
        seq: 5,
        type: "run-finish",
        data: { status: "completed", finishReason: "stop" },
      };
    },
  };
}

function builtinModel(text: string): ModelPort {
  return {
    provider: "test",
    modelId: "test-model",
    async *stream() {
      yield { type: "text-delta", text };
      yield { type: "finish", finishReason: "stop" };
    },
  };
}

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return {
    response,
    body: text ? JSON.parse(text) : undefined,
  };
}

async function getJson(url: string) {
  const response = await fetch(url);
  const text = await response.text();
  return {
    response,
    body: text ? JSON.parse(text) : undefined,
  };
}

describe("Agent Gateway", () => {
  it("reports health without invoking the model", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(textModel("unused"), store);

    const health = await getJson(`${baseURL}/healthz`);

    expect(health.response.status).toBe(200);
    expect(health.body).toEqual({ data: { status: "ok" } });
  });

  it("streams a completed chat and persists the final assistant text", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(textModel("你好"), store);
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-1",
    });

    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-1",
        messages: [
          {
            id: "user-message-1",
            role: "user",
            parts: [{ type: "text", text: "hi" }],
          },
        ],
      }),
    });

    expect(chat.status).toBe(200);
    expect(chat.headers.get("content-type")).toContain("text/event-stream");
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const streamBody = await chat.text();
    expect(streamBody).toContain("你好");
    expect(streamBody).toContain(`"runId":"${runId}"`);

    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${created.body.data.session.id}`,
    );
    expect(detail.response.status).toBe(200);
    expect(detail.body.data.messages.at(-1).status).toBe("complete");
    expect(detail.body.data.messageParts.at(-1).content.text).toBe("你好");
  });

  it("uses the builtin runtime and streams AgentEvent payloads", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startBuiltinGateway(
      builtinTextCore("builtin hello"),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-builtin",
    });

    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-builtin",
        messages: [
          {
            id: "user-message-builtin",
            role: "user",
            parts: [{ type: "text", text: "hello" }],
          },
        ],
      }),
    });

    expect(chat.status).toBe(200);
    expect(chat.headers.get("content-type")).toContain("text/event-stream");
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const body = await chat.text();
    expect(body).toContain("event: text-delta");
    expect(body).toContain("builtin hello");
    expect(body).toContain("event: run-finish");

    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${created.body.data.session.id}`,
    );
    expect(detail.body.data.messages.at(-1).status).toBe("complete");
    expect(detail.body.data.messageParts.at(-1).content.text).toBe(
      "builtin hello",
    );
  });

  it("composes the source-derived core through the builtin factory", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startBuiltinFactoryGateway(
      ({ runStore }) =>
        createAgentCore({
          model: builtinModel("factory hello"),
          tools: new ToolRegistry(),
          store: runStore,
        }),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-factory",
    });
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-factory",
        messages: [
          {
            id: "user-message-factory",
            role: "user",
            parts: [{ type: "text", text: "hello" }],
          },
        ],
      }),
    });

    expect(chat.status).toBe(200);
    expect(await chat.text()).toContain("factory hello");
    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${created.body.data.session.id}`,
    );
    expect(detail.body.data.messages.at(-1).status).toBe("complete");
    expect(detail.body.data.messageParts.at(-1).content.text).toBe(
      "factory hello",
    );
  });

  it("returns 204 when reconnecting to a run that has already ended", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(textModel("done"), store);
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-2",
    });
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-2",
        messages: [
          {
            id: "user-message-2",
            role: "user",
            parts: [{ type: "text", text: "finish" }],
          },
        ],
      }),
    });
    await chat.text();

    const reconnect = await fetch(
      `${baseURL}/api/agent/session/${created.body.data.session.id}/stream`,
    );
    expect(reconnect.status).toBe(204);
  });

  it("replays an active Run before it ends", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(
      controlledTextModel("streaming", gate),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-3",
    });
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-3",
        messages: [
          {
            id: "user-message-3",
            role: "user",
            parts: [{ type: "text", text: "stream" }],
          },
        ],
      }),
    });
    const chatReader = chat.body?.getReader();
    expect(chatReader).toBeTruthy();
    await chatReader?.read();

    const reconnectAbort = new AbortController();
    const reconnect = await fetch(
      `${baseURL}/api/agent/session/${created.body.data.session.id}/stream`,
      { signal: reconnectAbort.signal },
    );
    expect(reconnect.status).toBe(200);
    expect(reconnect.headers.get("content-type")).toContain("text/event-stream");
    reconnectAbort.abort();

    release();
    while (chatReader) {
      const { done } = await chatReader.read();
      if (done) {
        break;
      }
    }
    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${created.body.data.session.id}`,
    );
    expect(detail.body.data.messages.at(-1).status).toBe("complete");
  });

  it("keeps the Run active when the client disconnects without cancel", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(
      controlledTextModel("keep-running", gate),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-4",
    });
    const abort = new AbortController();
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: abort.signal,
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-4",
        messages: [
          {
            id: "user-message-4",
            role: "user",
            parts: [{ type: "text", text: "disconnect" }],
          },
        ],
      }),
    });
    const reader = chat.body?.getReader();
    await reader?.read();
    abort.abort();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${created.body.data.session.id}`,
    );
    expect(detail.body.data.messages.at(-1).status).toBe("streaming");
    release();
  });

  it("marks an explicitly cancelled Run as cancelled", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(abortableTextModel("cancel me"), store);
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-5",
    });
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-5",
        messages: [
          {
            id: "user-message-5",
            role: "user",
            parts: [{ type: "text", text: "cancel" }],
          },
        ],
      }),
    });
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const reader = chat.body?.getReader();
    await reader?.read();

    const cancelled = await fetch(`${baseURL}/api/agent/run/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        runId,
      }),
    });
    expect(cancelled.status).toBe(200);
    while (reader) {
      const { done } = await reader.read();
      if (done) {
        break;
      }
    }

    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${created.body.data.session.id}`,
    );
    expect(detail.body.data.messages.at(-1).status).toBe("cancelled");
  });
});
