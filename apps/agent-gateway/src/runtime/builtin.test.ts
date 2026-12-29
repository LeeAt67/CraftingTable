import { describe, expect, it, vi } from "vitest";
import type { AgentStore, CreateRunResult } from "@craftingtable/agent";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import { AgentStoreRunAdapter } from "./builtin";

const run: CreateRunResult = {
  runId: "run-1",
  sessionId: "session-1",
  userMessageId: "user-1",
  assistantMessageId: "assistant-1",
  assistantPartId: "part-1",
  reasoningPartId: "reasoning-1",
  initialModelStepId: "step-initial",
  status: "running",
  replayed: false,
};

function adapterWithStore() {
  const startModelStep = vi.fn(async () => ({
    id: "step-created",
    runId: run.runId,
    stepNumber: 1,
  }));
  const completeModelStep = vi.fn(async () => undefined);
  const startToolInvocation = vi.fn(async () => undefined);
  const completeToolInvocation = vi.fn(async () => undefined);
  const adapter = new AgentStoreRunAdapter({
    run,
    store: {
      startModelStep,
      completeModelStep,
      startToolInvocation,
      completeToolInvocation,
    } as unknown as AgentStore,
  });
  return {
    adapter,
    startModelStep,
    completeModelStep,
    startToolInvocation,
    completeToolInvocation,
  };
}

describe("AgentStoreRunAdapter", () => {
  it("reuses the initial model step created with the Run", async () => {
    const { adapter, startModelStep, completeModelStep } = adapterWithStore();

    await adapter.startStep({
      runId: run.runId,
      stepId: "runtime-step-0",
      kind: "model",
      index: 0,
      createdAt: "2026-12-04T00:00:00.000Z",
    });
    await adapter.finishStep({
      runId: run.runId,
      stepId: "runtime-step-0",
      kind: "model",
      index: 0,
      status: "completed",
      assistantText: "hello",
      reasoningText: "",
      finishReason: "stop",
      finishedAt: "2026-12-04T00:00:01.000Z",
    });

    expect(startModelStep).not.toHaveBeenCalled();
    expect(completeModelStep).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: run.runId,
        stepId: "step-initial",
      }),
    );
  });

  it("forwards the terminal model step status and error code", async () => {
    const { adapter, completeModelStep } = adapterWithStore();

    await adapter.finishStep({
      runId: run.runId,
      stepId: "runtime-step-0",
      kind: "model",
      index: 0,
      status: "failed",
      assistantText: "",
      reasoningText: "",
      finishReason: "error",
      error: {
        code: "RUNTIME_MAX_STEPS",
        kind: "runtime",
        message: "Run exceeded maxSteps=8",
        retryable: false,
      },
      finishedAt: "2026-12-04T00:00:01.000Z",
    });

    expect(completeModelStep).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        errorCode: "RUNTIME_MAX_STEPS",
      }),
    );
  });

  it("forwards the step context snapshot to persistence", async () => {
    const { adapter, completeModelStep } = adapterWithStore();
    const contextSnapshot = {
      version: 1 as const,
      estimator: "heuristic-v1" as const,
      stepIndex: 0,
      budget: {
        contextWindowTokens: 4000,
        outputReserveTokens: 400,
        safetyMarginTokens: 100,
        toolMessageMaxTokens: 500,
        availableInputTokens: 3500,
      },
      estimatedInputTokensBefore: 200,
      estimatedInputTokensAfter: 200,
      fixedTokens: 80,
      historyUnitsTotal: 0,
      historyUnitsRetained: 0,
      historyUnitsSummarized: 0,
      conversationUnitsRetained: 0,
      conversationUnitsDropped: 0,
      compressedToolMessages: 0,
      actions: [],
    };

    await adapter.finishStep({
      runId: run.runId,
      stepId: "runtime-step-0",
      kind: "model",
      index: 0,
      status: "completed",
      assistantText: "hello",
      reasoningText: "",
      finishReason: "stop",
      contextSnapshot,
      finishedAt: "2026-12-04T00:00:01.000Z",
    });

    expect(completeModelStep).toHaveBeenCalledWith(
      expect.objectContaining({ contextSnapshot }),
    );
  });

  it("persists only the current step text when terminal Step metadata omits text", async () => {
    const { adapter, completeModelStep } = adapterWithStore();
    const textDelta = (stepId: string, text: string, seq: number) =>
      ({
        version: 1,
        id: `event-${seq}`,
        seq,
        sessionId: run.sessionId,
        runId: run.runId,
        stepId,
        timestamp: "2026-12-17T00:00:00.000Z",
        type: "text-delta",
        data: { text },
      }) satisfies AgentEvent;

    adapter.observe(textDelta("runtime-step-0", "第一段", 1));
    await adapter.finishStep({
      runId: run.runId,
      stepId: "runtime-step-0",
      kind: "model",
      index: 0,
      status: "completed",
      assistantText: "第一段",
      reasoningText: "",
      finishReason: "tool-calls",
      finishedAt: "2026-12-17T00:00:01.000Z",
    });
    adapter.observe(textDelta("runtime-step-1", "第二段", 2));

    await adapter.finishStep({
      runId: run.runId,
      stepId: "runtime-step-1",
      kind: "model",
      index: 1,
      status: "failed",
      reasoningText: "",
      error: {
        code: "AGENT_PROVIDER_FAILED",
        kind: "model",
        message: "failed",
        retryable: true,
      },
      finishedAt: "2026-12-17T00:00:02.000Z",
    });

    expect(completeModelStep).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "第二段" }),
    );
  });

  it("creates a persisted step after the initial model step", async () => {
    const { adapter, startModelStep } = adapterWithStore();

    await adapter.startStep({
      runId: run.runId,
      stepId: "runtime-step-1",
      kind: "model",
      index: 1,
      createdAt: "2026-12-04T00:00:00.000Z",
    });

    expect(startModelStep).toHaveBeenCalledWith({
      runId: run.runId,
      stepNumber: 1,
      provider: "craftingtable",
    });
  });

  it("persists the Core tool invocation ID unchanged", async () => {
    const { adapter, startToolInvocation } = adapterWithStore();

    await adapter.startToolInvocation({
      invocationId: "tool-fixed",
      runId: run.runId,
      stepId: "runtime-step-0",
      providerCallId: "provider-fixed",
      toolName: "today_search",
      toolVersion: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      arguments: { query: "today" },
    });

    expect(startToolInvocation).toHaveBeenCalledWith(
      expect.objectContaining({
        invocationId: "tool-fixed",
        providerCallId: "provider-fixed",
      }),
    );
  });

  it("forwards the terminal tool status to the store", async () => {
    const { adapter, completeToolInvocation } = adapterWithStore();

    await adapter.finishToolInvocation({
      invocationId: "tool-fixed",
      runId: run.runId,
      stepId: "runtime-step-0",
      providerCallId: "provider-fixed",
      toolName: "ask_question",
      status: "cancelled",
      error: {
        code: "TOOL_CANCELLED",
        kind: "tool",
        message: "Tool ask_question was cancelled",
        retryable: false,
      },
      isError: true,
      truncated: false,
      encodedBytes: 0,
      durationMs: 4,
      finishedAt: "2026-12-10T00:00:01.000Z",
    });

    expect(completeToolInvocation).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "cancelled",
        result: {
          type: "error",
          error: {
            code: "TOOL_CANCELLED",
            message: "Tool ask_question was cancelled",
          },
        },
      }),
    );
  });
});
