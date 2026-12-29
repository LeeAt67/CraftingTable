import { describe, expect, it } from "vitest";
import { MemoryAgentStore } from "./memoryAgentStore";

describe("MemoryAgentStore plan persistence", () => {
  it("restores the latest complete plan snapshot before assistant text", async () => {
    const store = new MemoryAgentStore();
    const { session } = await store.createSession({
      clientRequestId: "plan-session",
    });
    const run = await store.createRun({
      sessionId: session.id,
      clientRequestId: "plan-run",
      userMessage: { id: "plan-user", text: "分步完成" },
    });
    const initialPlan = {
      planId: "plan-1",
      revision: 1,
      explanation: "先确认",
      steps: [
        { id: "step-1", title: "确认", status: "in_progress" as const },
        { id: "step-2", title: "执行", status: "pending" as const },
      ],
    };
    const updatedPlan = {
      ...initialPlan,
      revision: 2,
      steps: [
        { id: "step-1", title: "确认", status: "completed" as const },
        { id: "step-2", title: "执行", status: "in_progress" as const },
      ],
    };

    await store.savePlan({ runId: run.runId, plan: initialPlan });
    await store.savePlan({ runId: run.runId, plan: updatedPlan });
    await store.savePlan({ runId: run.runId, plan: initialPlan });
    const detail = await store.getSession({ sessionId: session.id });

    const planParts = detail.messageParts.filter(
      (part) => part.type === "plan",
    );
    expect(planParts).toHaveLength(1);
    expect(planParts[0]).toMatchObject({
      id: `${run.runId}-plan`,
      index: 0,
      status: "streaming",
      content: { type: "plan", plan: updatedPlan },
    });
    const textPart = detail.messageParts.find(
      (part) =>
        part.messageId === run.assistantMessageId && part.type === "text",
    );
    expect(textPart?.index).toBe(2);
  });
});
