import { describe, expect, it } from "vitest";
import { createFakeAgentModel } from "@/models/fakeAgentModel";

describe("Fake Agent session model", () => {
  it("creates idempotent sessions and returns their empty history", async () => {
    const model = createFakeAgentModel();
    const [first] = await model.createSession({
      clientRequestId: "request-1",
    });
    const [second] = await model.createSession({
      clientRequestId: "request-1",
    });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) {
      return;
    }

    expect(second.session.id).toBe(first.session.id);
    const [detail, error] = await model.getSession(first.session.id);

    expect(error).toBeNull();
    expect(detail).toMatchObject({
      session: first.session,
      messages: [],
      messageParts: [],
      activeRun: null,
    });
  });

  it("reports missing sessions and runs", async () => {
    const model = createFakeAgentModel();

    const [, sessionError] = await model.getSession("missing");
    const [, runError] = await model.cancelRun({
      sessionId: "missing",
      runId: "missing",
    });

    expect(sessionError?.code).toBe("AGENT_SESSION_NOT_FOUND");
    expect(runError?.code).toBe("AGENT_RUN_NOT_FOUND");
  });
});
