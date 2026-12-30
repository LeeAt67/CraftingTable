import { describe, expect, it } from "vitest";
import type { AgentAction } from "@craftingtable/agent-protocol";
import { ActionBroker } from "./broker";

function action(
  overrides: Partial<AgentAction> = {},
): AgentAction {
  return {
    id: "action-1",
    sessionId: "session-1",
    runId: "run-1",
    kind: "today.complete_item",
    input: { actionKind: "today.complete_item", reason: "完成它" },
    preview: { title: "完成事项" },
    riskLevel: "medium",
    status: "pending",
    idempotencyKey: "run-1:call-1",
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:01.000Z",
    ...overrides,
  };
}

const registration = {
  actionId: "action-1",
  sessionId: "session-1",
  runId: "run-1",
  invocationId: "tool-1",
};

describe("ActionBroker", () => {
  it("resolves a waiting Run when the user decides", async () => {
    const broker = new ActionBroker();
    const signal = new AbortController().signal;
    const pending = broker.wait(registration, signal);
    const executed = action({ status: "executed" });

    expect(broker.resolve(executed)).toBe(true);
    await expect(pending).resolves.toEqual(executed);
  });

  it("keeps an early decision until the tool starts waiting", async () => {
    const broker = new ActionBroker();
    const executed = action({ status: "executed" });

    expect(broker.resolve(executed)).toBe(false);
    await expect(
      broker.wait(registration, new AbortController().signal),
    ).resolves.toEqual(executed);
  });

  it("rejects and removes waiters when the Run ends", async () => {
    const broker = new ActionBroker();
    const pending = broker.wait(
      registration,
      new AbortController().signal,
    );
    const rejection = expect(pending).rejects.toMatchObject({
      name: "AbortError",
      message: "Run ended",
    });

    broker.clearRun("run-1");
    await rejection;
    expect(broker.resolve(action({ status: "executed" }))).toBe(false);
  });

  it("rejects a waiter when its signal aborts", async () => {
    const broker = new ActionBroker();
    const controller = new AbortController();
    const reason = new DOMException("cancelled", "AbortError");
    const pending = broker.wait(registration, controller.signal);
    const rejection = expect(pending).rejects.toBe(reason);

    controller.abort(reason);
    await rejection;
    expect(broker.resolve(action({ status: "executed" }))).toBe(false);
  });

  it("rejects a duplicate invocation and ignores a late abort after resolution", async () => {
    const broker = new ActionBroker();
    const controller = new AbortController();
    const first = broker.wait(registration, controller.signal);

    await expect(
      broker.wait(registration, new AbortController().signal),
    ).rejects.toThrow("Action tool-1 is already registered");
    const executed = action({ status: "executed" });
    broker.resolve(executed);
    controller.abort(new DOMException("late", "AbortError"));

    await expect(first).resolves.toEqual(executed);
  });
});
