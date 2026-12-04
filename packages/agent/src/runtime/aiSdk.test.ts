import { tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createAgent,
  defineBusinessTool,
  mapToolExecutionResult,
  type AgentStore,
  type CompleteModelStepInput,
} from "../index";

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

function createStore() {
  const completeModelStep = vi.fn(async (_input: CompleteModelStepInput) => {});
  const startModelStep = vi.fn(async (input: { stepNumber: number }) => ({
    id: `step-${input.stepNumber + 1}`,
    runId: "run-1",
    stepNumber: input.stepNumber,
  }));
  const startToolInvocation = vi.fn(async () => {});
  const completeToolInvocation = vi.fn(async () => {});

  const store: AgentStore = {
    createSession: async () => {
      throw new Error("not used");
    },
    listSessions: async () => [],
    getSession: async () => {
      throw new Error("not used");
    },
    createRun: async () => {
      throw new Error("not used");
    },
    startModelStep,
    completeModelStep,
    startToolInvocation,
    completeToolInvocation,
    updateAssistantParts: async () => {},
    completeRun: vi.fn(async () => {}),
  };

  return {
    store,
    startModelStep,
    completeModelStep,
    startToolInvocation,
    completeToolInvocation,
  };
}

describe("AI SDK runtime", () => {
  it("runs a two-step tool loop while only completing model steps", async () => {
    const executed: string[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-skill",
              toolName: "skill_load",
              input: JSON.stringify({ name: "echo" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "echo",
              input: JSON.stringify({ value: "hello" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "echo complete" }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ],
    });
    const { store, startModelStep, completeModelStep } = createStore();

    const agent = createAgent({
      model,
      instructions: "Run the provided tool when needed.",
      tools: {
        echo: tool({
          description: "Echo one value.",
          inputSchema: z.object({ value: z.string() }),
          execute: async ({ value }) => {
            executed.push(value);
            return { value };
          },
        }),
      },
      skills: [
        {
          name: "echo",
          title: "Echo",
          description: "Echo one value.",
          version: "1.0.0",
          instructions: "Use echo to repeat the requested value.",
          tools: ["echo"],
        },
      ],
      store,
      context: { runId: "run-1" },
      initialModelStepId: "step-1",
      maxSteps: 4,
    });

    const result = await agent.generate({
      prompt: "Use echo with hello.",
    });

    expect(executed).toEqual(["hello"]);
    expect(result.text).toBe("echo complete");
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(startModelStep).toHaveBeenCalledTimes(2);
    expect(startModelStep).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        stepNumber: 1,
      }),
    );
    expect(completeModelStep).toHaveBeenCalledTimes(3);
    expect(completeModelStep.mock.calls.map(([input]) => input.stepId)).toEqual([
      "step-1",
      "step-2",
      "step-3",
    ]);
    expect(store.completeRun).not.toHaveBeenCalled();
  });

  it("opens only a loaded skill's tools on the next step", async () => {
    const searched: string[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-skill",
              toolName: "skill_load",
              input: JSON.stringify({ name: "today" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-search",
              toolName: "today_search",
              input: JSON.stringify({ query: "review" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "search complete" }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ],
    });

    const agent = createAgent({
      model,
      tools: {
        today_search: tool({
          description: "Search today tasks.",
          inputSchema: z.object({ query: z.string() }),
          execute: async ({ query }) => {
            searched.push(query);
            return { query };
          },
        }),
      },
      skills: [
        {
          name: "today",
          title: "Today",
          description: "Read today tasks.",
          version: "1.0.0",
          instructions: "Search before answering.",
          tools: ["today_search"],
        },
      ],
      context: { runId: "run-skill" },
      initialModelStepId: "step-1",
      maxSteps: 4,
    });

    const result = await agent.generate({ prompt: "Find review tasks." });

    expect(result.text).toBe("search complete");
    expect(searched).toEqual(["review"]);
    expect(
      model.doGenerateCalls[0].tools?.map((registeredTool) => registeredTool.name),
    ).toEqual(["skill_load"]);
    expect(
      model.doGenerateCalls[1].tools
        ?.map((registeredTool) => registeredTool.name)
        .sort(),
    ).toEqual(["skill_load", "today_search"]);
  });

  it("records tool invocations from AI SDK lifecycle events", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-skill",
              toolName: "skill_load",
              input: JSON.stringify({ name: "today" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-search",
              toolName: "today_search",
              input: JSON.stringify({ query: "review" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "search complete" }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ],
    });
    const {
      store,
      startToolInvocation,
      completeToolInvocation,
    } = createStore();

    const agent = createAgent({
      model,
      tools: {
        today_search: defineBusinessTool({
          name: "today_search",
          version: "1.2.0",
          skillName: "today",
          skillVersion: "1.1.0",
          description: "Search today tasks.",
          inputSchema: z.object({ query: z.string() }),
          execute: async ({ query }) => ({ query }),
        }),
      },
      skills: [
        {
          name: "today",
          title: "Today",
          description: "Read today tasks.",
          version: "1.1.0",
          instructions: "Search before answering.",
          tools: ["today_search"],
        },
      ],
      store,
      context: { runId: "run-tools" },
      initialModelStepId: "step-1",
      maxSteps: 4,
    });

    await agent.generate({ prompt: "Find review tasks." });

    expect(startToolInvocation).toHaveBeenCalledTimes(2);
    expect(startToolInvocation).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-tools",
        stepId: "step-2",
        toolName: "today_search",
        toolVersion: "1.2.0",
        skillName: "today",
        skillVersion: "1.1.0",
        arguments: { query: "review" },
      }),
    );
    expect(completeToolInvocation).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-tools",
        stepId: "step-2",
        toolName: "today_search",
        result: expect.objectContaining({
          type: "result",
        }),
      }),
    );
  });

  it("maps tool-error output without reading an output field", () => {
    const result = mapToolExecutionResult({
      type: "tool-error",
      error: new Error("provider rejected the call"),
    });

    expect(result).toEqual({
      type: "error",
      error: {
        code: "TOOL_EXECUTION_FAILED",
        message: "Error: provider rejected the call",
      },
    });
  });
});
