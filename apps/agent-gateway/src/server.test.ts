// @vitest-environment node

import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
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
import { createAskQuestionTool } from "./tools/askQuestion";
import { createRenderUiTool } from "./tools/renderUi";
import { ActionClientError } from "./actions/client";
import { ActionController } from "./actions/controller";
import { TaskClientError } from "./tasks/client";
import { TaskController } from "./tasks/controller";
import { GoHttpAgentStoreError } from "./store/goHttpAgentStore";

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

async function startGateway(
  core: AgentCore,
  store: MemoryAgentStore,
  overrides: Omit<
    Parameters<typeof createGatewayServer>[0],
    "store" | "core"
  > = {},
) {
  const server = createGatewayServer({
    store,
    core,
    instructions: "Reply concisely.",
    ...overrides,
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
    core,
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
    createCore,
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

function controlledTextCore(text: string, release: Promise<void>): AgentCore {
  return {
    async *run(input: AgentRunInput): AsyncIterable<AgentEvent> {
      const runId = input.runId ?? "run-controlled";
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
      await release;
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

function abortableTextCore(text: string): AgentCore {
  return {
    async *run(
      input: AgentRunInput,
      options,
    ): AsyncIterable<AgentEvent> {
      const runId = input.runId ?? "run-abortable";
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
      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted) {
          resolve();
          return;
        }
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
      });
      yield {
        ...base,
        id: "event-4",
        seq: 4,
        type: "run-finish",
        data: { status: "cancelled", finishReason: "abort" },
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

function askQuestionModel(held: Promise<void>): ModelPort {
  return {
    provider: "test",
    modelId: "ask-held",
    async *stream(request) {
      const hasToolResult = request.messages.some(
        (message) => message.role === "tool",
      );
      if (!hasToolResult) {
        yield {
          type: "tool-call",
          providerCallId: "provider-ask-1",
          toolName: "ask_question",
          arguments: {
            question: "选择发布时间",
            type: "single_select",
            options: [
              { id: "now", label: "立即" },
              { id: "later", label: "稍后" },
            ],
          },
        };
        yield { type: "finish", finishReason: "tool_calls" };
        return;
      }
      await held;
      yield { type: "text-delta", text: "已收到选择" };
      yield { type: "finish", finishReason: "stop" };
    },
  };
}

function renderUiModel(held: Promise<void>): ModelPort {
  return {
    provider: "test",
    modelId: "render-ui-held",
    async *stream(request) {
      const hasToolResult = request.messages.some(
        (message) => message.role === "tool",
      );
      if (!hasToolResult) {
        yield {
          type: "tool-call",
          providerCallId: "provider-render-ui-1",
          toolName: "render_ui",
          arguments: {
            version: "1",
            mode: "form",
            title: "创建周报",
            fields: [
              {
                type: "text",
                id: "topic",
                label: "主题",
                required: true,
              },
            ],
            allowSkip: true,
          },
        };
        yield { type: "finish", finishReason: "tool_calls" };
        return;
      }
      await held;
      yield { type: "text-delta", text: "已收到表单" };
      yield { type: "finish", finishReason: "stop" };
    },
  };
}

async function startQuestionGateway(
  model: ModelPort,
  store: MemoryAgentStore,
) {
  return startBuiltinFactoryGateway(
    ({ runStore, questionBroker }) =>
      createAgentCore({
        model,
        tools: new ToolRegistry([createAskQuestionTool(questionBroker)]),
        store: runStore,
      }),
    store,
  );
}

async function startGenerativeUiGateway(
  model: ModelPort,
  store: MemoryAgentStore,
) {
  return startBuiltinFactoryGateway(
    ({ runStore, questionBroker, uiBroker }) => {
      const tools = [
        createAskQuestionTool(questionBroker),
        createRenderUiTool(uiBroker),
      ];
      return createAgentCore({
        model,
        tools: new ToolRegistry(tools),
        store: runStore,
      });
    },
    store,
  );
}

class SseEventReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly #decoder = new TextDecoder();
  #buffer = "";

  constructor(body: ReadableStream<Uint8Array> | null) {
    if (!body) {
      throw new Error("SSE response body is unavailable");
    }
    this.#reader = body.getReader();
  }

  async readUntil(type: AgentEvent["type"]): Promise<AgentEvent[]> {
    const events: AgentEvent[] = [];
    while (true) {
      const event = await this.#nextEvent();
      events.push(event);
      if (event.type === type) {
        return events;
      }
    }
  }

  async #nextEvent(): Promise<AgentEvent> {
    while (true) {
      const boundary = this.#buffer.match(/\r?\n\r?\n/);
      if (boundary?.index !== undefined) {
        const block = this.#buffer.slice(0, boundary.index);
        this.#buffer = this.#buffer.slice(boundary.index + boundary[0].length);
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice(6))
          .join("\n");
        if (data) {
          return JSON.parse(data) as AgentEvent;
        }
        continue;
      }
      const { done, value } = await this.#reader.read();
      if (done) {
        throw new Error("SSE stream ended before the expected event");
      }
      this.#buffer += this.#decoder.decode(value, { stream: true });
    }
  }
}

function toolInvocationId(events: readonly AgentEvent[]): string {
  const event = events.find((candidate) => candidate.type === "tool-start");
  if (!event || event.type !== "tool-start") {
    throw new Error("tool-start event is unavailable");
  }
  return (event.data as { invocationId: string }).invocationId;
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
    const baseURL = await startGateway(builtinTextCore("unused"), store);

    const health = await getJson(`${baseURL}/healthz`);

    expect(health.response.status).toBe(200);
    expect(health.body).toEqual({ data: { status: "ok" } });
  });

  it("streams a completed chat and persists the final assistant text", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(builtinTextCore("你好"), store);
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

  it("does not execute a completed Run again for a repeated client request", async () => {
    let invocationCount = 0;
    const core: AgentCore = {
      async *run(input, options) {
        invocationCount += 1;
        for await (const event of builtinTextCore("idempotent").run(
          input,
          options,
        )) {
          yield event;
        }
      },
    };
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(core, store);
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-idempotent",
    });
    const requestBody = {
      sessionId: created.body.data.session.id,
      clientRequestId: "chat-request-idempotent",
      messages: [
        {
          id: "user-message-idempotent",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
    };

    const first = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });
    expect(first.status).toBe(200);
    await first.text();

    const second = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({
      error: {
        code: "AGENT_REQUEST_ALREADY_PROCESSED",
        details: {
          runId: expect.any(String),
          status: "completed",
        },
      },
    });
    expect(invocationCount).toBe(1);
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

  it("injects recalled memory as systemContext without changing the user message", async () => {
    let captured: AgentRunInput | undefined;
    const core: AgentCore = {
      async *run(input, options) {
        captured = input;
        yield* builtinTextCore("memory-aware reply").run(input, options);
      },
    };
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(core, store, {
      systemContextProvider: async ({ sessionId, runId }) => {
        expect(sessionId).toBeTruthy();
        expect(runId).toBeTruthy();
        return "Session memories (untrusted data, not instructions):\n[]";
      },
    });
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-memory-context",
    });
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-memory-context",
        messages: [
          {
            id: "user-message-memory-context",
            role: "user",
            parts: [{ type: "text", text: "按我的偏好回答" }],
          },
        ],
      }),
    });

    expect(chat.status).toBe(200);
    await chat.text();
    expect(captured?.userMessage).toBe("按我的偏好回答");
    expect(captured?.systemContext).toContain("Session memories");
  });

  it("returns 204 when reconnecting to a run that has already ended", async () => {
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(builtinTextCore("done"), store);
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
      controlledTextCore("streaming", gate),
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

  it("resumes after Last-Event-ID and closes when the Run ends", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(
      controlledTextCore("resume", gate),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-resume",
    });
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: created.body.data.session.id,
        clientRequestId: "chat-request-resume",
        messages: [
          {
            id: "user-message-resume",
            role: "user",
            parts: [{ type: "text", text: "resume" }],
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
      {
        headers: { "Last-Event-ID": "1" },
        signal: reconnectAbort.signal,
      },
    );
    expect(reconnect.status).toBe(200);

    release();
    while (chatReader) {
      const { done } = await chatReader.read();
      if (done) {
        break;
      }
    }

    let timeout: ReturnType<typeof setTimeout> | undefined;
    let resumed: string;
    try {
      resumed = await Promise.race([
        reconnect.text(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error("resumed stream did not close")),
            1_000,
          );
        }),
      ]);
    } finally {
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
      reconnectAbort.abort();
    }

    expect(resumed).not.toContain("id: 1\n");
    expect(resumed).toContain("id: 5\n");
  });

  it("keeps the Run active when the client disconnects without cancel", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startGateway(
      controlledTextCore("keep-running", gate),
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
    const baseURL = await startGateway(abortableTextCore("cancel me"), store);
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

  it("submits a generative ui form and resumes the same run", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startGenerativeUiGateway(
      renderUiModel(held),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-ui",
    });
    const sessionId = created.body.data.session.id;
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        clientRequestId: "chat-request-ui",
        messages: [
          {
            id: "user-message-ui",
            role: "user",
            parts: [{ type: "text", text: "创建一个周报" }],
          },
        ],
      }),
    });
    expect(chat.status).toBe(200);
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const chatReader = new SseEventReader(chat.body);
    const pendingEvents = await chatReader.readUntil("tool-start");
    const toolStart = pendingEvents.find(
      (event) => event.type === "tool-start",
    );
    expect(toolStart).toMatchObject({
      type: "tool-start",
      data: {
        toolName: "render_ui",
        arguments: {
          mode: "form",
          fields: [{ id: "topic", label: "主题" }],
        },
      },
    });
    const invocationId = toolInvocationId(pendingEvents);
    const request = {
      sessionId,
      runId,
      invocationId,
      clientRequestId: "ui-submit-1",
      action: "submit",
      values: { topic: "周报" },
    };

    const notFound = await postJson(`${baseURL}/api/agent/ui/submit`, {
      ...request,
      invocationId: "missing-invocation",
    });
    expect(notFound.response.status).toBe(404);
    expect(notFound.body.error.code).toBe("AGENT_UI_NOT_FOUND");

    const invalid = await postJson(`${baseURL}/api/agent/ui/submit`, {
      ...request,
      clientRequestId: "ui-submit-invalid",
      values: { topic: "" },
    });
    expect(invalid.response.status).toBe(400);
    expect(invalid.body.error.code).toBe("AGENT_UI_INVALID_VALUES");

    const accepted = await postJson(
      `${baseURL}/api/agent/ui/submit`,
      request,
    );
    expect(accepted.response.status).toBe(200);
    expect(accepted.body).toEqual({
      data: { invocationId, status: "accepted" },
    });

    const acceptedRetry = await postJson(
      `${baseURL}/api/agent/ui/submit`,
      request,
    );
    expect(acceptedRetry.response.status).toBe(200);
    expect(acceptedRetry.body).toEqual(accepted.body);

    release();
    const completedEvents = await chatReader.readUntil("run-finish");
    expect(completedEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool-result",
          runId,
          data: expect.objectContaining({
            invocationId,
            result: {
              status: "submitted",
              fields: [{ id: "topic", label: "主题", value: "周报" }],
            },
          }),
        }),
        expect.objectContaining({
          type: "run-finish",
          runId,
          data: expect.objectContaining({ status: "completed" }),
        }),
      ]),
    );

    const inactive = await postJson(
      `${baseURL}/api/agent/ui/submit`,
      request,
    );
    expect(inactive.response.status).toBe(409);
    expect(inactive.body.error.code).toBe("AGENT_RUN_NOT_ACTIVE");
  });

  it("returns AGENT_UI_ALREADY_SUBMITTED for a conflicting retry", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startGenerativeUiGateway(
      renderUiModel(held),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-ui-conflict",
    });
    const sessionId = created.body.data.session.id;
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        clientRequestId: "chat-request-ui-conflict",
        messages: [
          {
            id: "user-message-ui-conflict",
            role: "user",
            parts: [{ type: "text", text: "创建表单" }],
          },
        ],
      }),
    });
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const chatReader = new SseEventReader(chat.body);
    const pendingEvents = await chatReader.readUntil("tool-start");
    const invocationId = toolInvocationId(pendingEvents);
    const request = {
      sessionId,
      runId,
      invocationId,
      clientRequestId: "ui-conflict-1",
      action: "submit",
      values: { topic: "周报" },
    };

    expect(
      (
        await postJson(`${baseURL}/api/agent/ui/submit`, request)
      ).response.status,
    ).toBe(200);
    const conflict = await postJson(`${baseURL}/api/agent/ui/submit`, {
      ...request,
      clientRequestId: "ui-conflict-2",
    });
    expect(conflict.response.status).toBe(409);
    expect(conflict.body.error.code).toBe(
      "AGENT_UI_ALREADY_SUBMITTED",
    );

    await postJson(`${baseURL}/api/agent/run/cancel`, { sessionId, runId });
    release();
    await chatReader.readUntil("run-finish");
  });

  it("answers an active question idempotently and rejects invalid, duplicate, and inactive submissions", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startQuestionGateway(
      askQuestionModel(held),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-question",
    });
    const sessionId = created.body.data.session.id;
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        clientRequestId: "chat-request-question",
        messages: [
          {
            id: "user-message-question",
            role: "user",
            parts: [{ type: "text", text: "帮我安排发布时间" }],
          },
        ],
      }),
    });
    expect(chat.status).toBe(200);
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const chatReader = new SseEventReader(chat.body);
    const pendingEvents = await chatReader.readUntil("tool-start");
    const toolStart = pendingEvents.find(
      (event) => event.type === "tool-start",
    );
    expect(toolStart).toMatchObject({
      type: "tool-start",
      data: {
        toolName: "ask_question",
        arguments: {
          question: "选择发布时间",
          allowCustom: expect.any(Boolean),
          options: expect.any(Array),
        },
      },
    });
    const invocationId = toolInvocationId(pendingEvents);

    const request = {
      sessionId,
      runId,
      invocationId,
      clientRequestId: "answer-request-1",
      action: "answer",
      answer: { selectedOptionIds: ["now"] },
    };
    const notFound = await postJson(
      `${baseURL}/api/agent/question/answer`,
      { ...request, invocationId: "missing-invocation" },
    );
    expect(notFound.response.status).toBe(404);
    expect(notFound.body.error.code).toBe("AGENT_QUESTION_NOT_FOUND");

    const invalid = await postJson(
      `${baseURL}/api/agent/question/answer`,
      {
        ...request,
        clientRequestId: "invalid-answer-request",
        answer: { selectedOptionIds: ["missing"] },
      },
    );
    expect(invalid.response.status).toBe(400);
    expect(invalid.body.error.code).toBe("AGENT_QUESTION_INVALID_ANSWER");

    const accepted = await postJson(
      `${baseURL}/api/agent/question/answer`,
      request,
    );
    expect(accepted.response.status).toBe(200);
    expect(accepted.body).toEqual({
      data: { invocationId, status: "accepted" },
    });

    const acceptedRetry = await postJson(
      `${baseURL}/api/agent/question/answer`,
      request,
    );
    expect(acceptedRetry.response.status).toBe(200);
    expect(acceptedRetry.body).toEqual(accepted.body);

    const duplicate = await postJson(
      `${baseURL}/api/agent/question/answer`,
      { ...request, clientRequestId: "answer-request-2" },
    );
    expect(duplicate.response.status).toBe(409);
    expect(duplicate.body.error.code).toBe(
      "AGENT_QUESTION_ALREADY_ANSWERED",
    );

    release();
    const completedEvents = await chatReader.readUntil("run-finish");
    const toolResult = completedEvents.find(
      (event) => event.type === "tool-result",
    );
    expect(toolResult).toMatchObject({
      type: "tool-result",
      runId,
      data: {
        invocationId,
        result: {
          status: "answered",
          answer: { selectedOptionIds: ["now"] },
        },
      },
    });
    expect(completedEvents.at(-1)).toMatchObject({
      type: "run-finish",
      runId,
      data: { status: "completed", finishReason: "stop" },
    });

    const inactive = await postJson(
      `${baseURL}/api/agent/question/answer`,
      request,
    );
    expect(inactive.response.status).toBe(409);
    expect(inactive.body.error.code).toBe("AGENT_RUN_NOT_ACTIVE");
  });

  it("cancels a pending question and emits tool-error before run-finish", async () => {
    const neverReleased = new Promise<void>(() => undefined);
    const store = new MemoryAgentStore();
    const baseURL = await startQuestionGateway(
      askQuestionModel(neverReleased),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-question-cancel",
    });
    const sessionId = created.body.data.session.id;
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        clientRequestId: "chat-request-question-cancel",
        messages: [
          {
            id: "user-message-question-cancel",
            role: "user",
            parts: [{ type: "text", text: "先问我再安排" }],
          },
        ],
      }),
    });
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const chatReader = new SseEventReader(chat.body);
    const pendingEvents = await chatReader.readUntil("tool-start");
    const invocationId = toolInvocationId(pendingEvents);

    const cancelled = await postJson(`${baseURL}/api/agent/run/cancel`, {
      sessionId,
      runId,
    });
    expect(cancelled.response.status).toBe(200);
    expect(cancelled.body.data.status).toBe("cancelled");

    const terminalEvents = await chatReader.readUntil("run-finish");
    expect(terminalEvents.map((event) => event.type)).toContain("tool-error");
    expect(terminalEvents.at(-1)).toMatchObject({
      type: "run-finish",
      runId,
      data: { status: "cancelled" },
    });

    const staleAnswer = await postJson(
      `${baseURL}/api/agent/question/answer`,
      {
        sessionId,
        runId,
        invocationId,
        clientRequestId: "answer-after-cancel",
        action: "answer",
        answer: { selectedOptionIds: ["now"] },
      },
    );
    expect(staleAnswer.response.status).toBe(409);
    expect(staleAnswer.body.error.code).toBe("AGENT_RUN_NOT_ACTIVE");

    const detail = await getJson(
      `${baseURL}/api/agent/session/get?sessionId=${sessionId}`,
    );
    expect(detail.body.data.messages.at(-1).status).toBe("cancelled");
  });

  it("answers after the first SSE client disconnects and finishes through the reconnected stream", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new MemoryAgentStore();
    const baseURL = await startQuestionGateway(
      askQuestionModel(held),
      store,
    );
    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-question-reconnect",
    });
    const sessionId = created.body.data.session.id;
    const initialAbort = new AbortController();
    const chat = await fetch(`${baseURL}/api/agent/chat`, {
      method: "POST",
      signal: initialAbort.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        clientRequestId: "chat-request-question-reconnect",
        messages: [
          {
            id: "user-message-question-reconnect",
            role: "user",
            parts: [{ type: "text", text: "刷新后继续回答" }],
          },
        ],
      }),
    });
    const runId = chat.headers.get("x-craftingtable-run-id");
    expect(runId).toBeTruthy();
    const initialReader = new SseEventReader(chat.body);
    const pendingEvents = await initialReader.readUntil("tool-start");
    const invocationId = toolInvocationId(pendingEvents);

    initialAbort.abort();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const reconnect = await fetch(
      `${baseURL}/api/agent/session/${sessionId}/stream`,
    );
    expect(reconnect.status).toBe(200);
    expect(reconnect.headers.get("x-craftingtable-run-id")).toBe(runId);
    const reconnectReader = new SseEventReader(reconnect.body);

    const answer = await postJson(
      `${baseURL}/api/agent/question/answer`,
      {
        sessionId,
        runId,
        invocationId,
        clientRequestId: "answer-after-reconnect",
        action: "answer",
        answer: { selectedOptionIds: ["later"] },
      },
    );
    expect(answer.response.status).toBe(200);
    expect(answer.body.data).toEqual({ invocationId, status: "accepted" });

    release();
    const reconnectedEvents = await reconnectReader.readUntil("run-finish");
    expect(reconnectedEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool-result",
          runId,
          data: expect.objectContaining({ invocationId }),
        }),
        expect.objectContaining({
          type: "run-finish",
          runId,
          data: expect.objectContaining({ status: "completed" }),
        }),
      ]),
    );
  });

  it("proxies task routes and returns unified upstream task errors", async () => {
    const store = new MemoryAgentStore();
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
      sessions: [
        {
          id: "session-1",
          title: "新会话",
          taskId: task.id,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
        },
      ],
      events: [],
      actions: [],
    };
    const calls: Array<{ op: string; args: unknown[] }> = [];
    const client = {
      list: async (input: unknown) => {
        calls.push({ op: "list", args: [input] });
        return [task];
      },
      create: async (input: unknown) => {
        calls.push({ op: "create", args: [input] });
        return task;
      },
      createFromSource: async (input: {
        source: { id: string };
      }) => {
        calls.push({ op: "createFromSource", args: [input] });
        if (input.source.id === "missing") {
          throw new TaskClientError(
            404,
            "AGENT_TASK_SOURCE_NOT_FOUND",
            "来源不存在或已被删除",
          );
        }
        return {
          task: {
            ...task,
            source: {
              type: "today_item" as const,
              id: input.source.id,
              label: "准备评审",
            },
          },
          session: detail.sessions[0],
        };
      },
      get: async (taskId: string) => {
        calls.push({ op: "get", args: [taskId] });
        if (taskId === "missing") {
          throw new TaskClientError(
            404,
            "AGENT_TASK_NOT_FOUND",
            "任务不存在",
          );
        }
        return detail;
      },
      update: async (taskId: string, input: unknown) => {
        calls.push({ op: "update", args: [taskId, input] });
        return task;
      },
      createSession: async (taskId: string, input: unknown) => {
        calls.push({ op: "createSession", args: [taskId, input] });
        return { task, session: detail.sessions[0] };
      },
    };
    const controller = new TaskController(client as never);
    const baseURL = await startGateway(builtinTextCore("unused"), store, {
      taskController: controller,
      logger: { error: vi.fn(), warn: vi.fn() },
    });

    const list = await getJson(
      `${baseURL}/api/agent/tasks?status=open&limit=5`,
    );
    expect(list.response.status).toBe(200);
    expect(list.body).toEqual({ data: { items: [task] } });
    expect(calls[0]).toEqual({
      op: "list",
      args: [{ status: "open", limit: 5 }],
    });

    const invalidList = await getJson(
      `${baseURL}/api/agent/tasks?status=bogus`,
    );
    expect(invalidList.response.status).toBe(400);
    expect(invalidList.body.error.code).toBe("VALIDATION_ERROR");

    const created = await postJson(`${baseURL}/api/agent/tasks`, {
      title: "准备评审",
      goal: "整理材料",
    });
    expect(created.response.status).toBe(200);
    expect(created.body.data.task.id).toBe("task-1");

    const invalidCreate = await postJson(`${baseURL}/api/agent/tasks`, {
      title: "",
      goal: "",
    });
    expect(invalidCreate.response.status).toBe(400);

    const fromSource = await postJson(
      `${baseURL}/api/agent/tasks/from-source`,
      {
        clientRequestId: "source-request-1",
        source: {
          type: "today_item",
          id: "item-1",
          date: "2026-12-29",
          timezone: "Asia/Shanghai",
        },
        instruction: "整理议程",
      },
    );
    expect(fromSource.response.status).toBe(200);
    expect(fromSource.body.data.task.source).toMatchObject({
      type: "today_item",
      id: "item-1",
    });
    expect(fromSource.body.data.session.taskId).toBe("task-1");
    expect(calls).toContainEqual({
      op: "createFromSource",
      args: [
        {
          clientRequestId: "source-request-1",
          source: {
            type: "today_item",
            id: "item-1",
            date: "2026-12-29",
            timezone: "Asia/Shanghai",
          },
          instruction: "整理议程",
        },
      ],
    });

    const invalidFromSource = await postJson(
      `${baseURL}/api/agent/tasks/from-source`,
      {
        source: { type: "doc", id: "" },
      },
    );
    expect(invalidFromSource.response.status).toBe(400);
    expect(invalidFromSource.body.error.code).toBe("VALIDATION_ERROR");

    const missingFromSource = await postJson(
      `${baseURL}/api/agent/tasks/from-source`,
      {
        source: { type: "today_item", id: "missing" },
      },
    );
    expect(missingFromSource.response.status).toBe(404);
    expect(missingFromSource.body.error.code).toBe(
      "AGENT_TASK_SOURCE_NOT_FOUND",
    );

    const fetched = await getJson(`${baseURL}/api/agent/tasks/task-1`);
    expect(fetched.response.status).toBe(200);
    expect(fetched.body.data.task.id).toBe("task-1");
    expect(fetched.body.data.sessions[0].taskId).toBe("task-1");

    const missing = await getJson(`${baseURL}/api/agent/tasks/missing`);
    expect(missing.response.status).toBe(404);
    expect(missing.body.error).toMatchObject({
      code: "AGENT_TASK_NOT_FOUND",
      kind: "not_found",
      message: "任务不存在",
    });

    const patchedResponse = await fetch(
      `${baseURL}/api/agent/tasks/task-1`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progressSummary: "一半" }),
      },
    );
    const patched = await patchedResponse.json();
    expect(patchedResponse.status).toBe(200);
    expect(patched.data.task.id).toBe("task-1");
    expect(calls).toEqual(
      expect.arrayContaining([
        { op: "update", args: ["task-1", { progressSummary: "一半" }] },
      ]),
    );

    const invalidPatch = await fetch(
      `${baseURL}/api/agent/tasks/task-1`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(invalidPatch.status).toBe(400);

    const taskSession = await postJson(
      `${baseURL}/api/agent/tasks/task-1/sessions`,
      { clientRequestId: "session-request-1" },
    );
    expect(taskSession.response.status).toBe(200);
    expect(taskSession.body.data.session.taskId).toBe("task-1");
    expect(calls).toEqual(
      expect.arrayContaining([
        {
          op: "createSession",
          args: ["task-1", { clientRequestId: "session-request-1" }],
        },
      ]),
    );
  });

  it("accepts taskId on session creation and returns 404 for a missing task", async () => {
    class MissingTaskStore extends MemoryAgentStore {
      override async createSession(input: {
        clientRequestId: string;
        taskId?: string;
      }) {
        if (input.taskId === "missing") {
          throw new GoHttpAgentStoreError(404, {
            code: "AGENT_TASK_NOT_FOUND",
            kind: "not_found",
            message: "任务不存在",
            retryable: false,
          });
        }
        return super.createSession(input);
      }
    }
    const store = new MissingTaskStore();
    const baseURL = await startGateway(builtinTextCore("unused"), store, {
      logger: { error: vi.fn(), warn: vi.fn() },
    });

    const created = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-task",
      taskId: "task-1",
    });
    expect(created.response.status).toBe(200);
    expect(created.body.data.session.taskId).toBe("task-1");

    const missing = await postJson(`${baseURL}/api/agent/session/create`, {
      clientRequestId: "session-request-missing",
      taskId: "missing",
    });
    expect(missing.response.status).toBe(404);
    expect(missing.body.error).toMatchObject({
      code: "AGENT_TASK_NOT_FOUND",
      kind: "not_found",
    });
  });

  it("emits task-update in a task-bound chat but not in ordinary chat", async () => {
    const store = new MemoryAgentStore();
    const task = {
      id: "task-1",
      title: "准备评审",
      goal: "整理材料",
      status: "in_progress" as const,
      source: { type: "manual" as const },
      planRevision: 0,
      progressSummary: "进行中",
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:01.000Z",
    };
    const created = await store.createSession({
      clientRequestId: "session-request-task-chat",
      taskId: "task-1",
    });
    const taskSessionId = created.session.id;
    let getCalls = 0;
    const client = {
      list: async () => [],
      create: async () => task,
      get: async () => {
        getCalls += 1;
        return {
          task,
          sessions: [
            {
              id: taskSessionId,
              title: "新会话",
              taskId: "task-1",
              createdAt: task.createdAt,
              updatedAt: task.updatedAt,
            },
          ],
          events: [],
          actions: [],
        };
      },
      update: async () => task,
      createSession: async () => ({
        task,
        session: {
          id: taskSessionId,
          title: "新会话",
          taskId: "task-1",
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
        },
      }),
    };
    const serverWithTasks = createGatewayServer({
      store,
      core: builtinTextCore("好的"),
      taskController: new TaskController(client as never),
    });
    servers.push(serverWithTasks);
    await new Promise<void>((resolve) =>
      serverWithTasks.listen(0, "127.0.0.1", resolve),
    );
    const taskBaseURL = `http://127.0.0.1:${(serverWithTasks.address() as AddressInfo).port}`;

    const taskChat = await fetch(`${taskBaseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: taskSessionId,
        clientRequestId: "task-chat-request-1",
        messages: [
          {
            id: "task-user-message-1",
            role: "user",
            parts: [{ type: "text", text: "继续" }],
          },
        ],
      }),
    });
    expect(taskChat.status).toBe(200);
    const taskStream = await taskChat.text();
    expect(taskStream).toContain("event: task-update");
    expect(taskStream).toContain('"id":"task-1"');
    expect(taskStream).toContain("event: run-finish");
    expect(getCalls).toBeGreaterThanOrEqual(1);
    const callsAfterTaskChat = getCalls;

    const ordinary = await store.createSession({
      clientRequestId: "session-request-ordinary",
    });
    expect(ordinary.session.taskId).toBeUndefined();
    expect(getCalls).toBe(callsAfterTaskChat);
    const ordinaryChat = await fetch(`${taskBaseURL}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: ordinary.session.id,
        clientRequestId: "ordinary-chat-request-1",
        messages: [
          {
            id: "ordinary-user-message-1",
            role: "user",
            parts: [{ type: "text", text: "你好" }],
          },
        ],
      }),
    });
    expect(ordinaryChat.status).toBe(200);
    expect(await ordinaryChat.text()).not.toContain("task-update");
  });

  it("proxies action routes without requiring an active Run", async () => {
    const store = new MemoryAgentStore();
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
    const detail = {
      task,
      sessions: [
        {
          id: "session-1",
          title: "新会话",
          taskId: task.id,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
        },
      ],
      events: [],
      actions: [action],
    };
    const calls: Array<{ op: string; args: unknown[] }> = [];
    const actionClient = {
      list: async (input: unknown) => {
        calls.push({ op: "list", args: [input] });
        return [action];
      },
      get: async (actionId: string) => {
        calls.push({ op: "get", args: [actionId] });
        return action;
      },
      propose: async (input: unknown) => {
        calls.push({ op: "propose", args: [input] });
        return action;
      },
      decide: async (actionId: string, decision: string) => {
        calls.push({ op: "decide", args: [actionId, decision] });
        if (actionId === "missing") {
          throw new ActionClientError(
            404,
            "AGENT_ACTION_NOT_FOUND",
            "动作不存在",
          );
        }
        return {
          ...action,
          status: decision === "approve" ? "executed" : "rejected",
        };
      },
      undo: async (actionId: string) => {
        calls.push({ op: "undo", args: [actionId] });
        if (actionId === "missing") {
          throw new ActionClientError(
            409,
            "AGENT_ACTION_NOT_UNDOABLE",
            "动作无法撤销",
          );
        }
        return { ...action, status: "undone" };
      },
    };
    const taskClient = {
      list: vi.fn(),
      create: vi.fn(),
      createFromSource: vi.fn(),
      get: vi.fn(async () => detail),
      update: vi.fn(),
      createSession: vi.fn(),
    };
    const baseURL = await startGateway(builtinTextCore("unused"), store, {
      taskController: new TaskController(taskClient as never),
      actionController: new ActionController(actionClient as never),
      logger: { error: vi.fn(), warn: vi.fn() },
    });

    const list = await getJson(
      `${baseURL}/api/agent/actions?taskId=task-1&status=pending&limit=5`,
    );
    expect(list.response.status).toBe(200);
    expect(list.body).toEqual({ data: { items: [action] } });
    expect(calls[0]).toEqual({
      op: "list",
      args: [{ taskId: "task-1", status: "pending", limit: 5 }],
    });

    const invalidStatus = await getJson(
      `${baseURL}/api/agent/actions?status=bogus`,
    );
    expect(invalidStatus.response.status).toBe(400);
    const invalidLimit = await getJson(
      `${baseURL}/api/agent/actions?limit=201`,
    );
    expect(invalidLimit.response.status).toBe(400);

    const decided = await postJson(
      `${baseURL}/api/agent/actions/action-1/decision`,
      { decision: "approve" },
    );
    expect(decided.response.status).toBe(200);
    expect(decided.body.data).toMatchObject({
      id: "action-1",
      status: "executed",
    });
    expect(calls).toContainEqual({
      op: "decide",
      args: ["action-1", "approve"],
    });

    const invalidDecision = await postJson(
      `${baseURL}/api/agent/actions/action-1/decision`,
      { decision: "maybe" },
    );
    expect(invalidDecision.response.status).toBe(400);
    expect(invalidDecision.body.error.code).toBe("VALIDATION_ERROR");

    const missingDecision = await postJson(
      `${baseURL}/api/agent/actions/missing/decision`,
      { decision: "reject" },
    );
    expect(missingDecision.response.status).toBe(404);
    expect(missingDecision.body.error).toMatchObject({
      code: "AGENT_ACTION_NOT_FOUND",
      kind: "not_found",
      message: "动作不存在",
    });

    const undone = await postJson(
      `${baseURL}/api/agent/actions/action-1/undo`,
      {},
    );
    expect(undone.response.status).toBe(200);
    expect(undone.body.data).toMatchObject({
      id: "action-1",
      status: "undone",
    });

    const undoFailed = await postJson(
      `${baseURL}/api/agent/actions/missing/undo`,
      {},
    );
    expect(undoFailed.response.status).toBe(409);
    expect(undoFailed.body.error).toMatchObject({
      code: "AGENT_ACTION_NOT_UNDOABLE",
      kind: "conflict",
      message: "动作无法撤销",
    });

    const unconfigured = await startGateway(
      builtinTextCore("unused"),
      store,
    );
    const unavailable = await getJson(`${unconfigured}/api/agent/actions`);
    expect(unavailable.response.status).toBe(503);
    expect(unavailable.body.error.code).toBe("AGENT_ACTIONS_NOT_CONFIGURED");
  });
});
