import { describe, expect, it, vi } from "vitest";
import { sendAgentTaskInitialPrompt } from "@/models/agentTaskPromptTransport";

const baseInput = {
  sessionId: "session-1",
  prompt: "帮我拆解并安排到明天",
  clientRequestId: "initial-request-1",
  apiBase: "http://gateway.test/api/agent",
};

describe("agent task initial prompt transport", () => {
  it("sends the first prompt through the chat endpoint with a stable request id", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));

    await sendAgentTaskInitialPrompt({
      ...baseInput,
      fetch: fetch as unknown as typeof globalThis.fetch,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://gateway.test/api/agent/chat");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      sessionId: "session-1",
      clientRequestId: "initial-request-1",
      trigger: "submit-message",
      messages: [
        {
          id: "task-initial-initial-request-1",
          role: "user",
          parts: [
            {
              type: "text",
              text: "帮我拆解并安排到明天",
              state: "done",
            },
          ],
        },
      ],
    });
  });

  it.each(["AGENT_SESSION_BUSY", "AGENT_REQUEST_ALREADY_PROCESSED"])(
    "treats 409 %s as already started instead of showing a failed first run",
    async (code) => {
      const fetch = vi.fn(async () =>
        Response.json(
          {
            error: {
              code,
              message: "请求已经处理",
              retryable: false,
            },
          },
          { status: 409 },
        ),
      );

      await expect(
        sendAgentTaskInitialPrompt({
          ...baseInput,
          fetch: fetch as unknown as typeof globalThis.fetch,
        }),
      ).resolves.toBeUndefined();
    },
  );

  it("rethrows other failures so the panel can keep the task and offer retry", async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        {
          error: {
            code: "AGENT_PROVIDER_FAILED",
            message: "模型服务请求失败",
            retryable: true,
          },
        },
        { status: 502 },
      ),
    );

    await expect(
      sendAgentTaskInitialPrompt({
        ...baseInput,
        fetch: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow("模型服务请求失败");
  });
});
