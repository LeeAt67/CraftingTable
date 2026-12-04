import { describe, expect, it } from "vitest";
import { createAgentChatTransport } from "./transport";

describe("createAgentChatTransport", () => {
  it("sends the session, request id, and current UI messages", async () => {
    let body: unknown;
    const userMessage = {
      id: "user-message-1",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "hello" }],
    };
    const transport = createAgentChatTransport({
      apiBase: "/api/agent",
      sessionId: "session-1",
      createRequestId: () => "request-1",
      fetch: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response(new ReadableStream(), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    });

    await transport.sendMessages({
      chatId: "session-1",
      messages: [userMessage],
      abortSignal: undefined,
      trigger: "submit-message",
      messageId: undefined,
      headers: undefined,
      body: undefined,
      metadata: undefined,
    });

    expect(body).toEqual({
      sessionId: "session-1",
      clientRequestId: "request-1",
      trigger: "submit-message",
      messages: [userMessage],
    });
  });

  it("marks regenerated messages separately from new submissions", async () => {
    let body: unknown;
    const userMessage = {
      id: "user-message-1",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "hello" }],
    };
    const transport = createAgentChatTransport({
      apiBase: "/api/agent",
      sessionId: "session-1",
      createRequestId: () => "request-2",
      fetch: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response(new ReadableStream(), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    });

    await transport.sendMessages({
      chatId: "session-1",
      messages: [userMessage],
      abortSignal: undefined,
      trigger: "regenerate-message",
      messageId: undefined,
      headers: undefined,
      body: undefined,
      metadata: undefined,
    });

    expect(body).toEqual({
      sessionId: "session-1",
      clientRequestId: "request-2",
      trigger: "regenerate-message",
      messages: [userMessage],
    });
  });
});
