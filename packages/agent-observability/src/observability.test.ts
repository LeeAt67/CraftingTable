import { describe, expect, it } from "vitest";
import {
  InMemoryTraceSink,
  redactTraceValue,
  type TraceEvent,
} from "./index";

function event(id: string): TraceEvent {
  return {
    id,
    type: "tool-finish",
    timestamp: "2026-12-04T00:00:00.000Z",
    name: "today_search",
    sessionId: "session-1",
    runId: "run-1",
    attributes: {
      headers: {
        authorization: "Bearer secret",
        cookie: "session=secret",
      },
      text: "x".repeat(100),
    },
  };
}

describe("agent observability", () => {
  it("redacts authorization and truncates large values", () => {
    const value = redactTraceValue(
      {
        headers: { authorization: "Bearer secret" },
        text: "x".repeat(100),
      },
      40,
    );

    expect(value).toMatchObject({
      headers: { authorization: "[REDACTED]" },
    });
    const text = (value as { text: string }).text;
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(40);
    expect(text).toContain("[truncated]");
  });

  it("redacts sensitive keys recursively and handles cycles", () => {
    const value: Record<string, unknown> = {
      apiKey: "secret-key",
      nested: [{ password: "secret-password" }],
    };
    value.self = value;

    expect(redactTraceValue(value, 120)).toMatchObject({
      apiKey: "[REDACTED]",
      nested: [{ password: "[REDACTED]" }],
      self: "[Circular]",
    });
  });

  it("records an immutable snapshot without secret material", () => {
    const sink = new InMemoryTraceSink({ maxBytes: 40 });
    sink.record(event("event-1"));

    expect(sink.events).toHaveLength(1);
    expect(JSON.stringify(sink.events)).not.toContain("Bearer secret");
    expect(JSON.stringify(sink.events)).not.toContain("session=secret");
    expect(Object.isFrozen(sink.events)).toBe(true);
  });

  it("evicts the oldest event when capacity is exceeded", () => {
    const sink = new InMemoryTraceSink({ capacity: 2 });
    sink.record(event("event-1"));
    sink.record(event("event-2"));
    sink.record(event("event-3"));

    expect(sink.events.map((entry) => entry.id)).toEqual([
      "event-2",
      "event-3",
    ]);
  });

  it("clears buffered events", () => {
    const sink = new InMemoryTraceSink();
    sink.record(event("event-1"));
    sink.clear();

    expect(sink.events).toEqual([]);
  });
});
