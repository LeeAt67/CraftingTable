import { describe, expect, it } from "vitest";
import { RunManager } from "./manager";

describe("RunManager", () => {
  it("applies an early session cancellation to the next Run", () => {
    const manager = new RunManager();

    expect(manager.cancel({ sessionId: "session-1" })).toEqual({
      runId: "",
      pending: true,
    });

    const run = manager.begin({
      runId: "run-1",
      sessionId: "session-1",
    });

    expect(run.cancelledExplicitly).toBe(true);
    expect(run.abortController.signal.aborted).toBe(true);
  });

  it("allocates a single event sequence across core and injected task events", () => {
    const manager = new RunManager();
    manager.begin({ runId: "run-1", sessionId: "session-1" });
    const first = manager.publishEvent("run-1", {
      version: 1,
      id: "event-1",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-30T00:00:00.000Z",
      type: "run-start",
      data: {},
    });
    const injected = manager.publishEvent("run-1", {
      version: 1,
      id: "event-task",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-30T00:00:00.000Z",
      type: "task-update",
      data: {
        id: "task-1",
        title: "准备评审",
        goal: "整理材料",
        status: "in_progress",
        source: { type: "manual" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:00.000Z",
      },
    });
    const third = manager.publishEvent("run-1", {
      version: 1,
      id: "event-3",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-30T00:00:01.000Z",
      type: "run-finish",
      data: { status: "completed" },
    });

    expect(first?.seq).toBe(1);
    expect(injected?.seq).toBe(2);
    expect(third?.seq).toBe(3);
    expect(manager.get("run-1")!.journal.replay().map((entry) => entry.sequence))
      .toEqual([1, 2, 3]);
    manager.finishEvents("run-1");
    expect(manager.get("run-1")!.journal.isClosed).toBe(true);
  });
});
