import { EventSourceParserStream, ParseError } from "eventsource-parser/stream";
import { SseError, abortedError } from "./errors";
import type { SseMessage, SseParserOptions } from "./types";

const DEFAULT_MAX_BUFFER_SIZE = 8 * 1024 * 1024;

export async function* parseSseResponse(
  response: Response,
  options: SseParserOptions = {},
): AsyncIterable<SseMessage> {
  if (options.signal?.aborted) {
    throw abortedError(options.signal.reason);
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new SseError(
      "SSE_HTTP_ERROR",
      `SSE request failed with status ${response.status}`,
      {
        status: response.status,
        retryable:
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500,
      },
    );
  }

  if (!response.body) {
    throw new SseError(
      "SSE_INVALID_RESPONSE",
      "SSE response does not contain a readable body",
      { retryable: false },
    );
  }

  let reader: ReadableStreamDefaultReader<SseMessage> | undefined;

  try {
    const messages = response.body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(
        new EventSourceParserStream({
          maxBufferSize: options.maxBufferSize ?? DEFAULT_MAX_BUFFER_SIZE,
          onError: "terminate",
          onRetry: options.onRetry,
          onComment: options.onComment,
        }),
      );
    reader = messages.getReader();

    while (true) {
      const result = await readWithControls(reader, options);
      if (result.done) {
        return;
      }
      yield result.value;
    }
  } catch (error) {
    if (error instanceof SseError) {
      throw error;
    }
    if (options.signal?.aborted) {
      throw abortedError(options.signal.reason);
    }
    if (isParseError(error)) {
      throw new SseError("SSE_PARSE_ERROR", "Failed to parse the SSE stream", {
        retryable: false,
        cause: error,
      });
    }
    throw new SseError(
      "SSE_STREAM_ERROR",
      "Failed while reading the SSE stream",
      {
        retryable: true,
        cause: error,
      },
    );
  } finally {
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}

function isParseError(error: unknown): error is ParseError {
  return (
    error instanceof ParseError ||
    (error instanceof Error &&
      error.name === "ParseError" &&
      "type" in error)
  );
}

function readWithControls(
  reader: ReadableStreamDefaultReader<SseMessage>,
  options: SseParserOptions,
): Promise<ReadableStreamReadResult<SseMessage>> {
  if (options.signal?.aborted) {
    return Promise.reject(abortedError(options.signal.reason));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
      options.signal?.removeEventListener("abort", onAbort);
    };
    const finish = (
      callback: (
        value:
          | ReadableStreamReadResult<SseMessage>
          | PromiseLike<ReadableStreamReadResult<SseMessage>>,
      ) => void,
      value: ReadableStreamReadResult<SseMessage>,
    ) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      callback(value);
    };
    const fail = (error: SseError) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      void reader.cancel(error).catch(() => undefined);
      reject(error);
    };
    const onAbort = () => {
      fail(abortedError(options.signal?.reason));
    };

    options.signal?.addEventListener("abort", onAbort, { once: true });

    if (options.idleTimeoutMs !== undefined) {
      timeout = setTimeout(() => {
        fail(
          new SseError("SSE_TIMEOUT", "SSE stream exceeded the idle timeout"),
        );
      }, options.idleTimeoutMs);
    }

    reader.read().then(
      (result) => finish(resolve, result),
      (error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}
