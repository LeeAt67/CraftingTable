import { describe, expect, it, vi } from "vitest";
import type { AgentStore, CreateRunResult } from "@craftingtable/agent";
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
  const adapter = new AgentStoreRunAdapter({
    run,
    store: {
      startModelStep,
      completeModelStep,
      startToolInvocation,
    } as unknown as AgentStore,
  });
  return {
    adapter,
    startModelStep,
    completeModelStep,
    startToolInvocation,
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
});
