import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@craftingtable/agent-protocol";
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
});

