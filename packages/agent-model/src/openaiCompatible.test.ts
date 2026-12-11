import { describe, expect, it, vi } from "vitest";
import {
  ModelError,
  collectModelStream,
  createOpenAICompatibleModel,
  type ModelEvent,
  type ModelRequest,
} from "./index";

const request: ModelRequest = {
  messages: [{ role: "user", content: "hello" }],
};

function sseResponse(chunks: unknown[]): Response {
  const encoder = new TextEncoder();
  const body = chunks
    .map((chunk) => {
      const data = typeof chunk === "string" ? chunk : JSON.stringify(chunk);
      return `data: ${data}\n\n`;
    })
    .join("");

  return new Response(encoder.encode(body), {
    headers: { "content-type": "text/event-stream" },
  });
}

function modelWithChunks(chunks: unknown[]) {
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      sseResponse(chunks),
  );
  const fetch = fetchMock as unknown as typeof globalThis.fetch;

  return {
    fetch: fetchMock,
    model: createOpenAICompatibleModel({
      baseURL: "http://fake/v1",
      apiKey: "secret",
      modelId: "test-model",
      fetch,
    }),
  };
}

async function collectEvents(
  events: AsyncIterable<ModelEvent>,
): Promise<ModelEvent[]> {
  const collected: ModelEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

describe("OpenAI-compatible model adapter", () => {
  it("normalizes text and a fragmented tool call", async () => {
    const { model } = modelWithChunks([
      { choices: [{ delta: { content: "hi" } }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call-1",
                  function: {
                    name: "create_item",
                    arguments: '{"title":',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  function: { arguments: '"Learn"}' },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      "[DONE]",
    ]);

    const events = await collectEvents(
      model.stream(request, {
        signal: new AbortController().signal,
      }),
    );

    expect(events).toContainEqual({
      type: "text-delta",
      text: "hi",
    });
    expect(events).toContainEqual({
      type: "tool-call",
      providerCallId: "call-1",
      toolName: "create_item",
      arguments: { title: "Learn" },
    });
    expect(events.at(-1)).toEqual({
      type: "finish",
      finishReason: "tool_calls",
    });

    const result = await collectModelStream(events);
    expect(result.text).toBe("hi");
    expect(result.toolCalls).toEqual([
      {
        providerCallId: "call-1",
        toolName: "create_item",
        arguments: { title: "Learn" },
      },
    ]);
  });

  it("accepts explicit null optional fields in streamed tool call fragments", async () => {
    const { model } = modelWithChunks([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call-1",
                  function: {
                    name: "create_item",
                    arguments: "",
                  },
                  type: "function",
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: null,
                  function: {
                    name: null,
                    arguments: '{"title":"Learn"}',
                  },
                  type: "function",
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      "[DONE]",
    ]);

    const events = await collectEvents(
      model.stream(request, {
        signal: new AbortController().signal,
      }),
    );

    expect(events).toContainEqual({
      type: "tool-call",
      providerCallId: "call-1",
      toolName: "create_item",
      arguments: { title: "Learn" },
    });
  });

  it("maps reasoning, usage, and the resolved request body", async () => {
    const { fetch, model } = modelWithChunks([
      { choices: [{ delta: { reasoning_content: "plan" } }] },
      {
        choices: [
          {
            delta: { content: "answer" },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 3,
          completion_tokens: 4,
          total_tokens: 7,
        },
      },
      "[DONE]",
    ]);

    const events = await collectEvents(
      model.stream(
        {
          messages: [
            { role: "system", content: "Be concise." },
            { role: "user", content: "hello" },
          ],
          tools: [
            {
              name: "create_item",
              description: "Create an item.",
              inputSchema: {
                type: "object",
                properties: { title: { type: "string" } },
                required: ["title"],
              },
            },
          ],
          toolChoice: "auto",
          temperature: 0.2,
          maxTokens: 100,
        },
        { signal: new AbortController().signal },
      ),
    );

    expect(events).toContainEqual({
      type: "reasoning-delta",
      text: "plan",
    });
    expect(events).toContainEqual({
      type: "usage",
      inputTokens: 3,
      outputTokens: 4,
      totalTokens: 7,
    });

    const [input] = fetch.mock.calls[0] ?? [];
    const outbound = input as Request;
    expect(outbound.url).toBe("http://fake/v1/chat/completions");
    expect(outbound.headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(await outbound.clone().text())).toMatchObject({
      model: "test-model",
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.2,
      max_tokens: 100,
      messages: [
        { role: "system", content: "Be concise." },
        { role: "user", content: "hello" },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "create_item",
            description: "Create an item.",
          },
        },
      ],
      tool_choice: "auto",
    });
  });

  it.each([
    [401, "MODEL_AUTH_ERROR", false],
    [429, "MODEL_RATE_LIMITED", true],
    [500, "MODEL_SERVER_ERROR", true],
  ] as const)(
    "maps HTTP %i to a stable model error",
    async (status, code, retryable) => {
      const fetch = vi.fn(async () => new Response("failed", { status })) as
        unknown as typeof globalThis.fetch;
      const model = createOpenAICompatibleModel({
        baseURL: "http://fake/v1",
        apiKey: "secret",
        modelId: "test-model",
        fetch,
      });

      await expect(
        collectModelStream(
          model.stream(request, {
            signal: new AbortController().signal,
          }),
        ),
      ).rejects.toMatchObject({
        code,
        status,
        retryable,
      } satisfies Partial<ModelError>);
    },
  );

  it("rejects invalid JSON response chunks", async () => {
    const { model } = modelWithChunks(["not-json", "[DONE]"]);

    await expect(
      collectModelStream(
        model.stream(request, {
          signal: new AbortController().signal,
        }),
      ),
    ).rejects.toMatchObject({
      code: "MODEL_INVALID_RESPONSE",
      retryable: false,
    } satisfies Partial<ModelError>);
  });

  it("rejects an interrupted stream with a retryable error", async () => {
    const { model } = modelWithChunks([
      { choices: [{ delta: { content: "partial" } }] },
    ]);

    await expect(
      collectModelStream(
        model.stream(request, {
          signal: new AbortController().signal,
        }),
      ),
    ).rejects.toMatchObject({
      code: "MODEL_STREAM_INTERRUPTED",
      retryable: true,
    } satisfies Partial<ModelError>);
  });

  it("rejects malformed aggregated tool arguments", async () => {
    const { model } = modelWithChunks([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call-1",
                  function: {
                    name: "create_item",
                    arguments: '{"title":',
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      "[DONE]",
    ]);

    await expect(
      collectModelStream(
        model.stream(request, {
          signal: new AbortController().signal,
        }),
      ),
    ).rejects.toMatchObject({
      code: "MODEL_TOOL_ARGUMENTS_INVALID",
      retryable: false,
    } satisfies Partial<ModelError>);
  });

  it("maps an already-aborted signal without calling the provider", async () => {
    const { fetch, model } = modelWithChunks(["[DONE]"]);
    const controller = new AbortController();
    controller.abort();

    await expect(
      collectModelStream(
        model.stream(request, {
          signal: controller.signal,
        }),
      ),
    ).rejects.toMatchObject({
      code: "MODEL_ABORTED",
      retryable: false,
    } satisfies Partial<ModelError>);
    expect(fetch).not.toHaveBeenCalled();
  });
});
