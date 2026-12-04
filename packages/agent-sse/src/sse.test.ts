import { describe, expect, it, vi } from "vitest";
import {
  SseError,
  connectSse,
  encodeSseMessage,
  parseSseResponse,
  type SseMessage,
} from "./index";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

async function collect(
  messages: AsyncIterable<SseMessage>,
): Promise<SseMessage[]> {
  const collected: SseMessage[] = [];
  for await (const message of messages) {
    collected.push(message);
  }
  return collected;
}

describe("agent SSE transport", () => {
  it("parses split events with the standard parser", async () => {
    const response = new Response(
      streamOf("id: 1\ndata: hel", "lo\n\n"),
      { headers: { "content-type": "text/event-stream" } },
    );

    expect(await collect(parseSseResponse(response))).toEqual([
      { id: "1", data: "hello" },
    ]);
  });

  it("encodes messages with the standard encoder", async () => {
    const encoded = encodeSseMessage({
      event: "text-delta",
      id: "event-1",
      data: "hello\nworld",
    });
    const response = new Response(encoded.buffer as ArrayBuffer, {
      headers: { "content-type": "text/event-stream" },
    });

    expect(await collect(parseSseResponse(response))).toEqual([
      {
        event: "text-delta",
        id: "event-1",
        data: "hello\nworld",
      },
    ]);
  });

  it("maps non-success responses to an HTTP SseError", async () => {
    const response = new Response("upstream unavailable", { status: 502 });

    await expect(collect(parseSseResponse(response))).rejects.toMatchObject({
      name: "SseError",
      code: "SSE_HTTP_ERROR",
      status: 502,
      retryable: true,
    } satisfies Partial<SseError>);
  });

  it("maps parser buffer failures to a non-retryable SseError", async () => {
    const response = new Response(
      streamOf(`data: ${"x".repeat(100)}`),
      {
        headers: { "content-type": "text/event-stream" },
      },
    );

    await expect(
      collect(parseSseResponse(response, { maxBufferSize: 16 })),
    ).rejects.toMatchObject({
      code: "SSE_PARSE_ERROR",
      retryable: false,
    } satisfies Partial<SseError>);
  });

  it("resumes with Last-Event-ID after a dropped stream", async () => {
    const requests: Request[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      requests.push(request.clone());
      const id = requests.length === 1 ? "1" : "2";
      return new Response(streamOf(`id: ${id}\ndata: message-${id}\n\n`), {
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof globalThis.fetch;
    const connection = await connectSse("http://gateway.test/events", {
      fetch,
      retry: {
        maxAttempts: 2,
        initialDelayMs: 0,
      },
    });
    const messages: SseMessage[] = [];

    for await (const message of connection.messages) {
      messages.push(message);
      if (messages.length === 2) {
        break;
      }
    }

    expect(messages.map((message) => message.data)).toEqual([
      "message-1",
      "message-2",
    ]);
    expect(requests[0]?.headers.get("last-event-id")).toBeNull();
    expect(requests[1]?.headers.get("last-event-id")).toBe("1");
  });

  it("maps abort while reading to an SseError", async () => {
    const controller = new AbortController();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(
            new TextEncoder().encode("id: 1\ndata: first\n\n"),
          );
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
    const iterator = parseSseResponse(response, {
      signal: controller.signal,
    })[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toMatchObject({
      value: { id: "1", data: "first" },
    });
    controller.abort();

    await expect(iterator.next()).rejects.toMatchObject({
      code: "SSE_ABORTED",
      retryable: false,
    } satisfies Partial<SseError>);
  });

  it("fails once retry attempts are exhausted", async () => {
    const fetch = vi.fn(async () => new Response("unavailable", { status: 503 })) as
      unknown as typeof globalThis.fetch;

    await expect(
      connectSse("http://gateway.test/events", {
        fetch,
        retry: {
          maxAttempts: 2,
          initialDelayMs: 0,
        },
      }),
    ).rejects.toMatchObject({
      code: "SSE_RECONNECT_EXHAUSTED",
      attempts: 3,
      retryable: true,
    } satisfies Partial<SseError>);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("does not reconnect after a non-retryable parse error", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(streamOf(`data: ${"x".repeat(100)}`), {
          headers: { "content-type": "text/event-stream" },
        }),
      )
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 })) as
      unknown as typeof globalThis.fetch;
    const connection = await connectSse("http://gateway.test/events", {
      fetch,
      maxBufferSize: 16,
      retry: {
        maxAttempts: 1,
        initialDelayMs: 0,
      },
    });

    await expect(collect(connection.messages)).rejects.toMatchObject({
      code: "SSE_PARSE_ERROR",
      retryable: false,
    } satisfies Partial<SseError>);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
