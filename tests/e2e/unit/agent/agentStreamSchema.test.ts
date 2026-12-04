import { describe, expect, it } from "vitest";
import { parseAgentStreamPart } from "@/models/agentStreamSchema";

describe("agentStreamSchema", () => {
  it("classifies an unknown chunk without exposing it as a domain event", () => {
    const [parsed, error] = parseAgentStreamPart({
      type: "future-warning",
      message: "not part of the current protocol",
    });

    expect(error).toBeNull();
    expect(parsed).toEqual({ kind: "unknown" });
  });

  it("returns a stable error value for a malformed known chunk", () => {
    const [parsed, error] = parseAgentStreamPart({
      type: "text-delta",
      id: "part-1",
    });

    expect(parsed).toBeNull();
    expect(error).toMatchObject({
      code: "PROTOCOL_INVALID_METADATA",
      kind: "protocol",
      retryable: false,
    });
  });

  it("accepts reasoning chunks from the server protocol", () => {
    const [started, startError] = parseAgentStreamPart({
      type: "reasoning-start",
      id: "reasoning-1",
    });
    const [delta, deltaError] = parseAgentStreamPart({
      type: "reasoning-delta",
      id: "reasoning-1",
      delta: "先分析",
    });
    const [ended, endError] = parseAgentStreamPart({
      type: "reasoning-end",
      id: "reasoning-1",
    });

    expect(startError).toBeNull();
    expect(deltaError).toBeNull();
    expect(endError).toBeNull();
    expect(started?.kind).toBe("known");
    expect(delta?.kind).toBe("known");
    expect(ended?.kind).toBe("known");
  });

  it("accepts tool start and result chunks", () => {
    const [started, startError] = parseAgentStreamPart({
      type: "tool-call-start",
      id: "step-tool-1",
      toolCallId: "call-1",
      toolName: "today_search",
      toolVersion: "1.0.0",
      arguments: { date: "2026-11-06" },
    });
    const [result, resultError] = parseAgentStreamPart({
      type: "tool-call-result",
      id: "step-tool-1",
      toolCallId: "call-1",
      toolName: "today_search",
      toolVersion: "1.0.0",
      arguments: { date: "2026-11-06" },
      status: "completed",
      result: {
        content: [{ type: "text", text: "found" }],
        isError: false,
        truncated: false,
        encodedBytes: 7,
      },
    });

    expect(startError).toBeNull();
    expect(resultError).toBeNull();
    expect(started?.kind).toBe("known");
    expect(result?.kind).toBe("known");
  });
});
