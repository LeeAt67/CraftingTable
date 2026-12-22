import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  parseAgentEvent,
  type AgentEvent,
} from "@craftingtable/agent-protocol";
import type {
  ModelEvent,
  ModelPort,
  ModelRequest,
} from "@craftingtable/agent-model";
import { SkillRegistry } from "@craftingtable/agent-skills";
import {
  ToolRegistry,
  defineTool,
  type ToolExecutionResult,
} from "@craftingtable/agent-tools";
import {
  createAgentCore,
  exposedToolNames,
  type AgentRunStore,
  type AgentRunStoreCall,
} from "./index";

type Script = ModelEvent[] | Error;

function createModel(scripts: Script[]): ModelPort & {
  requests: ModelRequest[];
} {
  const requests: ModelRequest[] = [];
  return {
    provider: "test",
    modelId: "test-model",
    requests,
    async *stream(request) {
      requests.push(request);
      const script = scripts.shift();
      if (!script) {
        throw new Error("No scripted model response");
      }
      if (script instanceof Error) {
        throw script;
      }
      for (const event of script) {
        yield event;
      }
    },
  };
}

function createTool(options: {
  name?: string;
  execute?: () => Promise<unknown> | unknown;
  permissions?: string[];
  timeoutMs?: number;
} = {}) {
  const tool = defineTool({
    name: options.name ?? "today_search",
    version: "1.0.0",
    description: "Search today's items",
    inputSchema: z.object({ query: z.string().optional() }),
    permissions: options.permissions,
    timeoutMs: options.timeoutMs,
    sideEffect: false,
    idempotent: true,
    execute:
      options.execute ??
      (() => ({
        items: ["Write tests"],
      })),
  });
  return tool;
}

class RecordingStore implements AgentRunStore {
  readonly log: AgentRunStoreCall[] = [];
  failStartTool = false;
  finishRunInput?: Parameters<AgentRunStore["finishRun"]>[0];

  async createRun(input: Parameters<AgentRunStore["createRun"]>[0]) {
    this.log.push("createRun");
    void input;
  }

  async startStep(input: Parameters<AgentRunStore["startStep"]>[0]) {
    this.log.push(`startStep:${input.index}`);
  }

  async finishStep(input: Parameters<AgentRunStore["finishStep"]>[0]) {
    this.log.push(`finishStep:${input.index}`);
  }

  async startToolInvocation(
    input: Parameters<AgentRunStore["startToolInvocation"]>[0],
  ) {
    this.log.push(`startToolInvocation:${input.toolName}`);
    if (this.failStartTool) {
      throw new Error("store unavailable");
    }
  }

  async finishToolInvocation(
    input: Parameters<AgentRunStore["finishToolInvocation"]>[0],
  ) {
    this.log.push(`finishToolInvocation:${input.toolName}`);
  }

  async finishRun(input: Parameters<AgentRunStore["finishRun"]>[0]) {
    this.finishRunInput = input;
    this.log.push(`finishRun:${input.status}`);
  }
}

async function collect(
  stream: AsyncIterable<AgentEvent>,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of stream) {
    expect(parseAgentEvent(event)).toEqual(event);
    events.push(event);
  }
  return events;
}

function eventData(events: AgentEvent[], type: AgentEvent["type"]) {
  return events.find((event) => event.type === type)?.data;
}

describe("agent core", () => {
  it("keeps ask_question available before and after Skill activation", () => {
    expect(
      exposedToolNames({
        toolNames: ["today_search", "ask_question"],
        hasSkills: true,
        activeSkills: [],
      }),
    ).toEqual(["ask_question", "loadSkill"]);

    expect(
      exposedToolNames({
        toolNames: ["today_search", "ask_question"],
        hasSkills: true,
        activeSkills: [{ allowedTools: ["today_search"] } as never],
      }),
    ).toEqual(["ask_question", "today_search"]);
  });

  it("runs a tool and asks the model for a final answer", async () => {
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: { query: "today" },
        },
      ],
      [
        { type: "text-delta", text: "You have " },
        { type: "text-delta", text: "one item." },
        { type: "finish", finishReason: "stop" },
      ],
    ]);
    const tools = new ToolRegistry().register(createTool());
    const store = new RecordingStore();
    const core = createAgentCore({
      model,
      tools,
      store,
      now: () => new Date("2026-12-04T00:00:00.000Z"),
      idFactory: (prefix) => `${prefix}-1`,
    });

    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessageId: "user-1",
          assistantMessageId: "assistant-1",
          userMessage: "What is on my schedule?",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(events.map((event) => event.type)).toEqual([
      "run-start",
      "step-start",
      "tool-start",
      "tool-result",
      "step-finish",
      "step-start",
      "text-start",
      "text-delta",
      "text-delta",
      "text-end",
      "step-finish",
      "run-finish",
    ]);
    expect(model.requests[1].messages).toContainEqual({
      role: "tool",
      toolCallId: "provider-call-1",
      toolName: "today_search",
      content: expect.stringContaining("Write tests"),
    });
    expect(eventData(events, "run-finish")).toMatchObject({
      status: "completed",
    });
  });

  it("preserves paragraph boundaries between model step texts", async () => {
    const model = createModel([
      [
        { type: "text-delta", text: "第一段说明" },
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: {},
        },
        { type: "finish", finishReason: "tool-calls" },
      ],
      [
        { type: "text-delta", text: "第二段总结" },
        { type: "finish", finishReason: "stop" },
      ],
    ]);
    const store = new RecordingStore();
    const core = createAgentCore({
      model,
      tools: new ToolRegistry().register(createTool()),
      store,
    });

    await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "整理结果",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(store.finishRunInput?.assistantText).toBe(
      "第一段说明\n\n第二段总结",
    );
  });

  it("injects the persisted invocation identity into ToolContext", async () => {
    let seen: Record<string, unknown> | undefined;
    const tool = defineTool({
      name: "inspect_context",
      version: "1.0.0",
      description: "Inspect context.",
      inputSchema: z.object({}),
      sideEffect: false,
      idempotent: true,
      execute: (_input, context) => {
        seen = context;
        return { ok: true };
      },
    });
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "inspect_context",
          arguments: {},
        },
      ],
      [
        { type: "text-delta", text: "done" },
        { type: "finish", finishReason: "stop" },
      ],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry().register(tool),
      store: new RecordingStore(),
    });

    await collect(
      core.run({
        sessionId: "session-1",
        runId: "run-1",
        userMessage: "inspect",
      }),
    );

    expect(seen).toMatchObject({
      invocationId: expect.any(String),
      providerCallId: "provider-call-1",
    });
  });

  it("persists run, step, and tool lifecycle in order", async () => {
    const executionOrder: string[] = [];
    const store = new RecordingStore();
    const tool = createTool({
      execute() {
        executionOrder.push("executeTool");
        return { ok: true };
      },
    });
    const originalStart = store.startToolInvocation.bind(store);
    store.startToolInvocation = async (input) => {
      executionOrder.push("startToolInvocation");
      await originalStart(input);
    };
    const originalFinish = store.finishToolInvocation.bind(store);
    store.finishToolInvocation = async (input) => {
      executionOrder.push("finishToolInvocation");
      await originalFinish(input);
    };
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: {},
        },
      ],
      [{ type: "text-delta", text: "Done" }, { type: "finish", finishReason: "stop" }],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry().register(tool),
      store,
    });

    await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Find today",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(executionOrder).toEqual([
      "startToolInvocation",
      "executeTool",
      "finishToolInvocation",
    ]);
    expect(store.log).toEqual([
      "createRun",
      "startStep:0",
      "startToolInvocation:today_search",
      "finishToolInvocation:today_search",
      "finishStep:0",
      "startStep:1",
      "finishStep:1",
      "finishRun:completed",
    ]);
  });

  it("loads a skill progressively and exposes its allowed tools next step", async () => {
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "skill-call-1",
          toolName: "loadSkill",
          arguments: { name: "today" },
        },
      ],
      [{ type: "text-delta", text: "Ready" }, { type: "finish", finishReason: "stop" }],
    ]);
    const tools = new ToolRegistry().register(createTool());
    const skills = new SkillRegistry().register(
      {
        name: "today",
        version: "1.2.0",
        title: "Today",
        description: "Today tools",
        instructions: "Use today_search for every schedule question.",
        allowedTools: ["today_search"],
        enabled: true,
      },
      tools,
    );
    const core = createAgentCore({
      model,
      tools,
      skills,
      store: new RecordingStore(),
      instructions: "You are CraftingTable.",
    });

    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Plan today",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(model.requests[0].tools?.map((tool) => tool.name)).toEqual([
      "loadSkill",
    ]);
    expect(model.requests[1].tools?.map((tool) => tool.name)).toEqual([
      "today_search",
    ]);
    expect(model.requests[1].messages).toContainEqual({
      role: "system",
      content: expect.stringContaining("Use today_search"),
    });
    expect(events.map((event) => event.type)).toEqual([
      "run-start",
      "step-start",
      "skill-load-start",
      "skill-loaded",
      "step-finish",
      "step-start",
      "text-start",
      "text-delta",
      "text-end",
      "step-finish",
      "run-finish",
    ]);
  });

  it("injects the Skill catalog before loadSkill activation", async () => {
    const model = createModel([
      [{ type: "finish", finishReason: "stop" }],
    ]);
    const tools = new ToolRegistry().register(createTool());
    const skills = new SkillRegistry().register(
      {
        name: "today",
        version: "1.0.0",
        title: "Today",
        description: "Read today's data.",
        instructions: "Use today_search.",
        allowedTools: ["today_search"],
        enabled: true,
      },
      tools,
    );
    const core = createAgentCore({
      model,
      tools,
      skills,
      store: new RecordingStore(),
      instructions: "You are CraftingTable.",
    });

    await collect(
      core.run({
        sessionId: "session-1",
        runId: "run-1",
        userMessage: "Plan today",
      }),
    );

    expect(model.requests[0].messages[0].content).toContain(
      "Available Skills:",
    );
    expect(model.requests[0].messages[0].content).not.toContain(
      "Use today_search.",
    );
    expect(model.requests[0].tools?.map((tool) => tool.name)).toEqual([
      "loadSkill",
    ]);
  });

  it("persists repaired tool arguments before execution", async () => {
    let received: unknown;
    const tool = defineTool({
      name: "typed_tool",
      version: "1.0.0",
      description: "Receive typed input.",
      inputSchema: z.object({
        enabled: z.boolean(),
        tags: z.array(z.string()),
      }),
      sideEffect: false,
      idempotent: true,
      execute(input) {
        received = input;
        return { ok: true };
      },
    });
    const store = new RecordingStore();
    const started: unknown[] = [];
    const originalStart = store.startToolInvocation.bind(store);
    store.startToolInvocation = async (input) => {
      started.push(input.arguments);
      await originalStart(input);
    };
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "call-1",
          toolName: "typed_tool",
          arguments: {
            enabled: "true",
            tags: "[\"today\"]",
          },
        },
      ],
      [
        { type: "text-delta", text: "done" },
        { type: "finish", finishReason: "stop" },
      ],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry().register(tool),
      store,
    });

    await collect(
      core.run({
        sessionId: "session-1",
        runId: "run-1",
        userMessage: "Use typed tool",
      }),
    );

    expect(started).toEqual([
      { enabled: true, tags: ["today"] },
    ]);
    expect(received).toEqual({ enabled: true, tags: ["today"] });
  });

  it("fails before calling the model when a tool schema is incompatible", async () => {
    const tool = defineTool({
      name: "broken_schema_tool",
      version: "1.0.0",
      description: "Has an unsupported model schema.",
      inputSchema: z.object({
        payload: z.record(z.unknown()),
      }),
      sideEffect: false,
      idempotent: true,
      execute: () => ({ ok: true }),
    });
    const model = createModel([
      [
        { type: "text-delta", text: "should not run" },
        { type: "finish", finishReason: "stop" },
      ],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry([tool]),
      store: new RecordingStore(),
    });

    const events = await collect(
      core.run({
        sessionId: "session-1",
        runId: "run-1",
        userMessage: "Use the broken tool",
      }),
    );

    expect(model.requests).toHaveLength(0);
    expect(eventData(events, "run-finish")).toMatchObject({
      status: "failed",
      error: {
        code: "TOOL_INVALID_DEFINITION",
        kind: "tool",
        retryable: false,
      },
    });
  });

  it("retries a model failure only before output starts", async () => {
    const scriptError: ModelEvent = {
      type: "error",
      error: {
        code: "MODEL_UNAVAILABLE",
        kind: "model",
        message: "temporary",
        retryable: true,
      },
    };
    const model = createModel([
      [scriptError],
      [{ type: "text-delta", text: "Recovered" }, { type: "finish", finishReason: "stop" }],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry(),
      store: new RecordingStore(),
    });
    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Hello",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(model.requests).toHaveLength(2);
    expect(eventData(events, "run-finish")).toMatchObject({
      status: "completed",
    });

    const outputThenError = createModel([
      [
        { type: "text-delta", text: "partial" },
        {
          type: "error",
          error: {
            code: "MODEL_STREAM_INTERRUPTED",
            kind: "model",
            message: "connection lost",
            retryable: true,
          },
        },
      ],
    ]);
    const failedCore = createAgentCore({
      model: outputThenError,
      tools: new ToolRegistry(),
      store: new RecordingStore(),
    });
    const failedEvents = await collect(
      failedCore.run(
        {
          sessionId: "session-1",
          runId: "run-2",
          userMessage: "Hello",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(outputThenError.requests).toHaveLength(1);
    expect(eventData(failedEvents, "run-finish")).toMatchObject({
      status: "failed",
    });
  });

  it("fails closed on permission denial and persistence failure", async () => {
    const protectedTool = createTool({ permissions: ["calendar:write"] });
    const deniedModel = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: {},
        },
      ],
    ]);
    const deniedCore = createAgentCore({
      model: deniedModel,
      tools: new ToolRegistry().register(protectedTool),
      store: new RecordingStore(),
    });
    const deniedEvents = await collect(
      deniedCore.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Write",
        },
        { signal: new AbortController().signal, permissions: [] },
      ),
    );

    expect(deniedModel.requests).toHaveLength(1);
    expect(eventData(deniedEvents, "run-finish")).toMatchObject({
      status: "failed",
    });

    let executed = false;
    const store = new RecordingStore();
    store.failStartTool = true;
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: {},
        },
      ],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry().register(
        createTool({
          execute() {
            executed = true;
            return { ok: true };
          },
        }),
      ),
      store,
    });
    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-2",
          userMessage: "Search",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(executed).toBe(false);
    expect(eventData(events, "run-finish")).toMatchObject({
      status: "failed",
    });
  });

  it("enforces model-step and tool-call budgets", async () => {
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: {},
        },
      ],
    ]);
    const core = createAgentCore({
      model,
      tools: new ToolRegistry().register(createTool()),
      store: new RecordingStore(),
      policies: { maxSteps: 1 },
    });
    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Search",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(eventData(events, "run-finish")).toMatchObject({
      status: "failed",
      error: {
        code: "RUNTIME_MAX_STEPS",
        message: "本次请求需要的处理步骤过多，请重试或拆分请求",
        details: { maxSteps: 1 },
      },
    });

    const toolBudgetModel = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "provider-call-1",
          toolName: "today_search",
          arguments: {},
        },
        {
          type: "tool-call",
          providerCallId: "provider-call-2",
          toolName: "today_search",
          arguments: {},
        },
      ],
    ]);
    const toolBudgetCore = createAgentCore({
      model: toolBudgetModel,
      tools: new ToolRegistry().register(createTool()),
      store: new RecordingStore(),
      policies: { maxToolCalls: 1 },
    });
    const toolBudgetEvents = await collect(
      toolBudgetCore.run(
        {
          sessionId: "session-1",
          runId: "run-2",
          userMessage: "Search twice",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(eventData(toolBudgetEvents, "run-finish")).toMatchObject({
      status: "failed",
      error: {
        code: "RUNTIME_MAX_TOOL_CALLS",
        message: "本次请求需要的工具调用过多，请重试或拆分请求",
        details: { maxToolCalls: 1 },
      },
    });
  });

  it("feeds recoverable unknown and timed-out tools back to the model", async () => {
    const model = createModel([
      [
        {
          type: "tool-call",
          providerCallId: "unknown-call",
          toolName: "missing_tool",
          arguments: {},
        },
        {
          type: "tool-call",
          providerCallId: "slow-call",
          toolName: "slow_tool",
          arguments: {},
        },
      ],
      [
        { type: "text-delta", text: "Recovered" },
        { type: "finish", finishReason: "stop" },
      ],
    ]);
    const tools = new ToolRegistry().register(
      createTool({
        name: "slow_tool",
        timeoutMs: 5,
        execute: () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ ok: true }), 50);
          }),
      }),
    );
    const core = createAgentCore({
      model,
      tools,
      store: new RecordingStore(),
    });
    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Try tools",
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(
      events.filter((event) => event.type === "tool-error"),
    ).toHaveLength(2);
    expect(model.requests[1].messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "tool",
          toolCallId: "unknown-call",
          content: expect.stringContaining("TOOL_NOT_FOUND"),
        }),
        expect.objectContaining({
          role: "tool",
          toolCallId: "slow-call",
          content: expect.stringContaining("TOOL_TIMEOUT"),
        }),
      ]),
    );
    expect(eventData(events, "run-finish")).toMatchObject({
      status: "completed",
    });
  });

  it("cancels before invoking the model when the caller signal is aborted", async () => {
    const model = createModel([]);
    const controller = new AbortController();
    controller.abort();
    const core = createAgentCore({
      model,
      tools: new ToolRegistry(),
      store: new RecordingStore(),
    });
    const events = await collect(
      core.run(
        {
          sessionId: "session-1",
          runId: "run-1",
          userMessage: "Hello",
        },
        { signal: controller.signal },
      ),
    );

    expect(model.requests).toHaveLength(0);
    expect(events.map((event) => event.type)).toEqual([
      "run-start",
      "error",
      "run-finish",
    ]);
    expect(eventData(events, "run-finish")).toMatchObject({
      status: "cancelled",
    });
  });
});

