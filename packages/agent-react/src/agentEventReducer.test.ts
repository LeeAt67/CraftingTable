import { describe, expect, it } from "vitest";
import type {
  AgentEvent,
  AgentPlanSnapshot,
} from "@craftingtable/agent-protocol";
import {
  createAgentState,
  reduceAgentEvent,
} from "./agentEventReducer";

const baseEvent = {
  version: 1 as const,
  sessionId: "session-1",
  runId: "run-1",
  timestamp: "2026-12-04T00:00:00.000Z",
};

function planUpdateEvent(
  snapshot: AgentPlanSnapshot,
  seq: number,
): AgentEvent {
  return {
    ...baseEvent,
    id: `event-plan-${seq}`,
    seq,
    type: "plan-update",
    data: snapshot,
  };
}

describe("reduceAgentEvent", () => {
  it("merges a live tool result with the history invocation", () => {
    const historyState = createAgentState([
      {
        id: "assistant-history",
        role: "assistant",
        metadata: {
          runId: "run-1",
          agentStatus: "streaming",
        },
        parts: [
          {
            type: "tool-today_search",
            toolCallId: "provider-call-1",
            invocationId: "tool-1",
            toolName: "today_search",
            toolVersion: "1.0.0",
            state: "input-available",
            input: { date: "2026-12-04" },
          },
        ],
      },
    ]);

    const state = reduceAgentEvent(historyState, {
      ...baseEvent,
      id: "event-tool-result",
      seq: 2,
      type: "tool-result",
      data: {
        invocationId: "tool-1",
        result: { ok: true },
        truncated: false,
        encodedBytes: 11,
      },
    });

    expect(state.toolsById["tool-1"]).toMatchObject({
      providerCallId: "provider-call-1",
      status: "completed",
    });
    expect(state.messages[0].parts[0]).toMatchObject({
      toolCallId: "provider-call-1",
      state: "output-available",
      output: { ok: true },
    });
  });

  it("projects a cancelled tool error as a denied tool part", () => {
    const historyState = createAgentState([
      {
        id: "assistant-history",
        role: "assistant",
        metadata: {
          runId: "run-1",
          agentStatus: "streaming",
        },
        parts: [
          {
            type: "tool-ask_question",
            toolCallId: "provider-call-question",
            invocationId: "tool-question",
            toolName: "ask_question",
            toolVersion: "1.0.0",
            state: "input-available",
            input: { type: "text", question: "keep going?" },
          },
        ],
      },
    ]);

    const state = reduceAgentEvent(historyState, {
      ...baseEvent,
      id: "event-tool-cancelled",
      seq: 2,
      type: "tool-error",
      data: {
        invocationId: "tool-question",
        error: {
          code: "TOOL_CANCELLED",
          kind: "tool",
          message: "Tool ask_question was cancelled",
          retryable: false,
        },
        truncated: false,
        encodedBytes: 0,
      },
    });

    expect(state.toolsById["tool-question"]).toMatchObject({
      status: "cancelled",
    });
    expect(state.messages[0].parts[0]).toMatchObject({
      state: "output-denied",
    });
  });

  it("keeps ordinary tool errors as failed", () => {
    const historyState = createAgentState([
      {
        id: "assistant-history",
        role: "assistant",
        metadata: {
          runId: "run-1",
          agentStatus: "streaming",
        },
        parts: [
          {
            type: "tool-today_search",
            toolCallId: "provider-call-search",
            invocationId: "tool-search",
            toolName: "today_search",
            toolVersion: "1.0.0",
            state: "input-available",
            input: {},
          },
        ],
      },
    ]);

    const state = reduceAgentEvent(historyState, {
      ...baseEvent,
      id: "event-tool-failed",
      seq: 2,
      type: "tool-error",
      data: {
        invocationId: "tool-search",
        error: {
          code: "TOOL_EXECUTION_FAILED",
          kind: "tool",
          message: "Tool today_search failed",
          retryable: false,
        },
        truncated: false,
        encodedBytes: 0,
      },
    });

    expect(state.toolsById["tool-search"]).toMatchObject({
      status: "failed",
    });
    expect(state.messages[0].parts[0]).toMatchObject({
      state: "output-error",
    });
  });

  it("aggregates text deltas and completes the active assistant message", () => {
    const start: AgentEvent = {
      ...baseEvent,
      id: "event-start",
      seq: 1,
      type: "run-start",
      data: { assistantMessageId: "assistant-1" },
    };
    const textStart: AgentEvent = {
      ...baseEvent,
      id: "event-text-start",
      seq: 2,
      type: "text-start",
      data: {},
    };
    const textDelta: AgentEvent = {
      ...baseEvent,
      id: "event-text-delta",
      seq: 3,
      type: "text-delta",
      data: { text: "hello" },
    };
    const textEnd: AgentEvent = {
      ...baseEvent,
      id: "event-text-end",
      seq: 4,
      type: "text-end",
      data: {},
    };
    const finish: AgentEvent = {
      ...baseEvent,
      id: "event-finish",
      seq: 5,
      type: "run-finish",
      data: { status: "completed", finishReason: "stop" },
    };

    let state = createAgentState([]);
    for (const event of [
      start,
      textStart,
      textDelta,
      textEnd,
      finish,
    ]) {
      state = reduceAgentEvent(state, event);
    }

    expect(state.status).toBe("ready");
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]).toMatchObject({
      id: "assistant-1",
      metadata: {
        runId: "run-1",
        agentStatus: "complete",
      },
      parts: [
        {
          type: "text",
          text: "hello",
          state: "done",
        },
      ],
    });
  });

  it("accepts sequence numbers that restart for a new Run", () => {
    let state = createAgentState([], "session-1");
    state = reduceAgentEvent(state, {
      ...baseEvent,
      id: "first-run-start",
      seq: 1,
      type: "run-start",
      data: { assistantMessageId: "assistant-1" },
    });
    state = reduceAgentEvent(state, {
      ...baseEvent,
      id: "first-run-finish",
      seq: 5,
      type: "run-finish",
      data: { status: "completed", finishReason: "stop" },
    });

    state = reduceAgentEvent(state, {
      ...baseEvent,
      id: "second-run-start",
      runId: "run-2",
      seq: 1,
      type: "run-start",
      data: { assistantMessageId: "assistant-2" },
    });

    expect(state.runId).toBe("run-2");
    expect(state.lastSequence).toBe(1);
    expect(state.messages).toContainEqual(
      expect.objectContaining({
        id: "assistant-2",
        metadata: expect.objectContaining({
          runId: "run-2",
          agentStatus: "streaming",
        }),
      }),
    );
  });

  it("applies complete plan snapshots idempotently and ignores stale revisions", () => {
    const initialPlan: AgentPlanSnapshot = {
      planId: "plan-1",
      revision: 1,
      explanation: "分两步完成。",
      steps: [
        { id: "step-1", title: "查找资料", status: "in_progress" },
        { id: "step-2", title: "整理结论", status: "pending" },
      ],
    };

    let state = createAgentState([]);
    state = reduceAgentEvent(state, {
      ...baseEvent,
      id: "event-start",
      seq: 1,
      type: "run-start",
      data: { assistantMessageId: "assistant-1" },
    });
    state = reduceAgentEvent(state, planUpdateEvent(initialPlan, 2));
    state = reduceAgentEvent(state, planUpdateEvent(initialPlan, 3));

    let planParts = state.messages[0].parts.filter(
      (part) => part.type === "plan",
    );
    expect(planParts).toHaveLength(1);
    expect(planParts[0]).toMatchObject({
      type: "plan",
      plan: initialPlan,
    });

    const updatedPlan: AgentPlanSnapshot = {
      ...initialPlan,
      revision: 2,
      steps: [
        { id: "step-1", title: "查找资料", status: "completed" },
        { id: "step-2", title: "整理结论", status: "in_progress" },
      ],
    };
    state = reduceAgentEvent(state, planUpdateEvent(updatedPlan, 4));
    state = reduceAgentEvent(state, planUpdateEvent(initialPlan, 5));

    planParts = state.messages[0].parts.filter(
      (part) => part.type === "plan",
    );
    expect(planParts).toHaveLength(1);
    expect(planParts[0]).toMatchObject({
      type: "plan",
      plan: updatedPlan,
      state: "streaming",
    });
  });

  it("keeps a persisted plan revision when reconnect replays the same snapshot", () => {
    const snapshot: AgentPlanSnapshot = {
      planId: "plan-1",
      revision: 3,
      explanation: "正在执行。",
      steps: [
        { id: "step-1", title: "执行任务", status: "in_progress" },
      ],
    };
    const historyState = createAgentState([
      {
        id: "assistant-1",
        role: "assistant",
        metadata: {
          runId: "run-1",
          agentStatus: "streaming",
        },
        parts: [
          {
            id: "assistant-1:plan:plan-1",
            type: "plan",
            plan: snapshot,
            state: "streaming",
          },
        ],
      },
    ]);

    let state = reduceAgentEvent(
      historyState,
      planUpdateEvent(snapshot, 2),
    );
    let planParts = state.messages[0].parts.filter(
      (part) => part.type === "plan",
    );

    expect(planParts).toHaveLength(1);
    expect(planParts[0]).toMatchObject({
      id: "assistant-1:plan:plan-1",
      plan: snapshot,
      state: "streaming",
    });

    const completedPlan: AgentPlanSnapshot = {
      ...snapshot,
      revision: 4,
      steps: [
        { id: "step-1", title: "执行任务", status: "completed" },
      ],
    };
    state = reduceAgentEvent(
      state,
      planUpdateEvent(completedPlan, 3),
    );
    state = reduceAgentEvent(
      state,
      planUpdateEvent(snapshot, 4),
    );
    planParts = state.messages[0].parts.filter(
      (part) => part.type === "plan",
    );

    expect(planParts).toHaveLength(1);
    expect(planParts[0]).toMatchObject({
      id: "assistant-1:plan:plan-1",
      plan: completedPlan,
      state: "done",
    });
  });
});

