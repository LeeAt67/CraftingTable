import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import { createAgentEventTransport } from "./agentEventTransport";

const textEvent = {
  version: 1,
  id: "event-1",
  seq: 1,
  type: "text-delta",
  sessionId: "session-1",
  runId: "run-1",
  timestamp: "2026-12-04T00:00:00.000Z",
  data: { text: "hello" },
};

describe("createAgentEventTransport", () => {
  it("sends messages and parses AgentEvent SSE data", async () => {
    let requestURL = "";
    let requestBody: unknown;
    const transport = createAgentEventTransport({
      apiBase: "/api/agent/",
      fetch: async (input, init) => {
        requestURL = String(input);
        requestBody = JSON.parse(String(init?.body));
        return new Response(
          [
            "event: text-delta",
            `data: ${JSON.stringify(textEvent)}`,
            "",
            "",
          ].join("\n"),
          {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          },
        );
      },
      createRequestId: () => "request-1",
    });
    const events: AgentEvent[] = [];
    const result = await transport.send({
      sessionId: "session-1",
      messages: [
        {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
      onEvent(event) {
        events.push(event);
      },
    });

    expect(requestURL).toBe("/api/agent/chat");
    expect(requestBody).toEqual({
      sessionId: "session-1",
      clientRequestId: "request-1",
      trigger: "submit-message",
      messages: [
        {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
    });
    expect(events).toEqual([textEvent]);
    expect(result.runId).toBe("run-1");
  });

  it("reconnects to the session stream with Last-Event-ID", async () => {
    let requestURL = "";
    let requestHeaders: Headers | undefined;
    const transport = createAgentEventTransport({
      apiBase: "/api/agent",
      fetch: async (input, init) => {
        requestURL = String(input);
        requestHeaders = new Headers(init?.headers);
        return new Response(null, {
          status: 204,
        });
      },
    });

    await transport.reconnect({
      sessionId: "session-1",
      lastEventId: "3",
      onEvent() {},
    });

    expect(requestURL).toBe("/api/agent/session/session-1/stream");
    expect(requestHeaders?.get("last-event-id")).toBe("3");
  });
});

