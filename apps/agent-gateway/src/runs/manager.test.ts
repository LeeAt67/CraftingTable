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
});
