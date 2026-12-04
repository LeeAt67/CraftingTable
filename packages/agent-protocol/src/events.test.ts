import { describe, expect, it } from "vitest";
import {
  AgentEventSchema,
  AgentRunSchema,
  AgentStepSchema,
  agentEventTypes,
  isKnownAgentEvent,
  parseAgentEvent,
} from "./index";

describe("agent protocol events", () => {
  it("round-trips a text delta event", () => {
    const event = AgentEventSchema.parse({
      version: 1,
      id: "event-1",
      seq: 1,
      type: "text-delta",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: { text: "hello" },
    });

    expect(parseAgentEvent(event)).toEqual(event);
    expect(isKnownAgentEvent(event)).toBe(true);
  });

  it("rejects a negative sequence", () => {
    const result = AgentEventSchema.safeParse({
      version: 1,
      id: "event-1",
      seq: -1,
      type: "run-start",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {},
    });

    expect(result.success).toBe(false);
  });

  it("rejects malformed data for a known event type", () => {
    const result = AgentEventSchema.safeParse({
      version: 1,
      id: "event-1",
      seq: 1,
      type: "text-delta",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {},
    });

    expect(result.success).toBe(false);
  });

  it("keeps unknown event types parseable without treating them as known", () => {
    const event = AgentEventSchema.parse({
      version: 1,
      id: "event-2",
      seq: 2,
      type: "future-event",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: { future: true },
    });

    expect(event.type).toBe("future-event");
    expect(event.data).toEqual({ future: true });
    expect(isKnownAgentEvent(event)).toBe(false);
  });

  it("parses every declared event type", () => {
    const error = {
      code: "RUNTIME_FAILED",
      kind: "runtime",
      message: "failed",
      retryable: false,
    };
    const eventData = {
      "run-start": {},
      "run-finish": { status: "completed" },
      "step-start": { kind: "model", index: 0 },
      "step-finish": { kind: "model" },
      "step-error": { error },
      "text-start": {},
      "text-delta": { text: "hello" },
      "text-end": {},
      "reasoning-start": {},
      "reasoning-delta": { text: "thinking" },
      "reasoning-end": {},
      "skill-load-start": { skillName: "today" },
      "skill-loaded": {
        activationId: "activation-1",
        skillName: "today",
        skillVersion: "1.0.0",
        allowedTools: ["today_search"],
      },
      "skill-load-error": { skillName: "today", error },
      "tool-start": {
        invocationId: "invocation-1",
        providerCallId: "call-1",
        toolName: "today_search",
        toolVersion: "1.0.0",
        arguments: { query: "评审" },
      },
      "tool-result": {
        invocationId: "invocation-1",
        result: { events: [] },
        truncated: false,
        encodedBytes: 13,
      },
      "tool-error": {
        invocationId: "invocation-1",
        error,
        truncated: false,
        encodedBytes: 7,
      },
      usage: { inputTokens: 10, outputTokens: 5 },
      error: { error },
    } as const;

    expect(Object.keys(eventData).sort()).toEqual([...agentEventTypes].sort());

    for (const type of agentEventTypes) {
      const event = AgentEventSchema.parse({
        version: 1,
        id: `event-${type}`,
        seq: 1,
        type,
        sessionId: "session-1",
        runId: "run-1",
        timestamp: "2026-12-04T00:00:00.000Z",
        data: eventData[type],
      });

      expect(isKnownAgentEvent(event)).toBe(true);
    }
  });

  it("validates durable run and step records", () => {
    const run = {
      id: "run-1",
      sessionId: "session-1",
      userMessageId: "message-user-1",
      assistantMessageId: "message-assistant-1",
      status: "running",
      lastSequence: 3,
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:01.000Z",
    };
    const step = {
      id: "step-1",
      runId: "run-1",
      kind: "model",
      index: 0,
      status: "completed",
      createdAt: "2026-12-04T00:00:00.000Z",
      finishedAt: "2026-12-04T00:00:01.000Z",
    };

    expect(AgentRunSchema.parse(run)).toEqual(run);
    expect(AgentStepSchema.parse(step)).toEqual(step);
  });
});
