import { describe, expect, it, vi } from "vitest";
import type { AgentAction } from "@craftingtable/agent-protocol";
import { toModelToolDefinition } from "@craftingtable/agent-core";
import { ActionBroker } from "../actions/broker";
import { createProposeLocalActionTool } from "./localActions";

const pendingAction: AgentAction = {
  id: "action-1",
  sessionId: "session-1",
  runId: "run-1",
  kind: "today.create_item",
  input: { actionKind: "today.create_item", reason: "准备评审", title: "准备评审" },
  preview: { title: "创建事项：准备评审" },
  riskLevel: "low",
  status: "pending",
  idempotencyKey: "run-1:provider-1",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

const input = {
  actionKind: "today.create_item" as const,
  reason: "准备评审",
  title: "准备评审",
};

const context = {
  runId: "run-1",
  sessionId: "session-1",
  invocationId: "tool-1",
  providerCallId: "provider-1",
};

describe("propose_local_action tool", () => {
  it("exposes one flat schema without union keywords", () => {
    const tool = createProposeLocalActionTool(
      { propose: vi.fn() },
      new ActionBroker(),
    );
    const definition = toModelToolDefinition(tool);

    expect(definition.name).toBe("propose_local_action");
    expect(definition.inputSchema).toMatchObject({ type: "object" });
    expect(JSON.stringify(definition.inputSchema)).not.toContain("anyOf");
    expect(JSON.stringify(definition.inputSchema)).not.toContain("oneOf");
    expect(tool).toMatchObject({
      timeoutMs: null,
      sideEffect: true,
      idempotent: true,
    });
  });

  it("injects invocation identity and blocks until the user decides", async () => {
    const propose = vi.fn(async () => pendingAction);
    const broker = new ActionBroker();
    const tool = createProposeLocalActionTool({ propose }, broker);
    const execution = tool.execute(
      input,
      context,
      new AbortController().signal,
    );

    await vi.waitFor(() => expect(propose).toHaveBeenCalledTimes(1));
    expect(propose).toHaveBeenCalledWith({
      sessionId: "session-1",
      runId: "run-1",
      toolInvocationId: "tool-1",
      idempotencyKey: "run-1:provider-1",
      input,
    });
    const executed = { ...pendingAction, status: "executed" as const };
    broker.resolve(executed);

    await expect(execution).resolves.toEqual({
      status: "executed",
      action: executed,
    });
  });

  it("returns a non-pending idempotent result without waiting", async () => {
    const executed = { ...pendingAction, status: "executed" as const };
    const propose = vi.fn(async () => executed);
    const tool = createProposeLocalActionTool({ propose }, new ActionBroker());

    await expect(
      tool.execute(input, context, new AbortController().signal),
    ).resolves.toEqual({ status: "executed", action: executed });
  });

  it("requires session, run, invocation, and provider call context", async () => {
    const propose = vi.fn();
    const tool = createProposeLocalActionTool({ propose }, new ActionBroker());

    await expect(
      tool.execute(
        input,
        { ...context, invocationId: undefined },
        new AbortController().signal,
      ),
    ).rejects.toThrow("propose_local_action requires invocation context");
    expect(propose).not.toHaveBeenCalled();
  });

  it("cleans the waiter when the Run is cancelled", async () => {
    const propose = vi.fn(async () => pendingAction);
    const broker = new ActionBroker();
    const tool = createProposeLocalActionTool({ propose }, broker);
    const controller = new AbortController();
    const execution = tool.execute(input, context, controller.signal);
    const rejection = expect(execution).rejects.toMatchObject({
      name: "AbortError",
    });

    await vi.waitFor(() => expect(propose).toHaveBeenCalledTimes(1));
    controller.abort(new DOMException("cancelled", "AbortError"));
    await rejection;
    expect(
      broker.resolve({ ...pendingAction, status: "executed" }),
    ).toBe(false);
  });
});
