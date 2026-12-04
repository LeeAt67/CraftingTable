import { SseError, abortedError, isRetryableHttpStatus } from "./errors";
import { parseSseResponse } from "./parse";
import type {
  SseConnectOptions,
  SseConnection,
  SseMessage,
  SseRetryOptions,
} from "./types";

const defaultRetry: SseRetryOptions = {
  maxAttempts: 0,
  initialDelayMs: 500,
  maxDelayMs: 10_000,
  backoffFactor: 2,
};

export async function connectSse(
  input: RequestInfo | URL,
  options: SseConnectOptions = {},
): Promise<SseConnection> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new SseError(
      "SSE_NETWORK_ERROR",
      "No fetch implementation is available",
      { retryable: false },
    );
  }

  const lifecycle = createLifecycleController(options.signal);
  const retry = normalizeRetry(options.retry);
  let lastEventId = options.lastEventId;
  let closed = false;
  let initialResponse: Response | undefined;

  const open = async (): Promise<Response> => {
    const response = await openWithRetry({
      input,
      options,
      fetchImpl,
      signal: lifecycle.controller.signal,
      retry,
      lastEventId,
    });

    initialResponse ??= response;
    return response;
  };

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    lifecycle.controller.abort();
    lifecycle.cleanup();
  };

  let initial: Response;
  try {
    initial = await open();
  } catch (error) {
    lifecycle.cleanup();
    throw error;
  }

  async function* messages(): AsyncIterable<SseMessage> {
    let response = initial;

    try {
      while (!closed) {
        let streamError: SseError | undefined;

        try {
          for await (const message of parseSseResponse(response, {
            signal: lifecycle.controller.signal,
            maxBufferSize: options.maxBufferSize,
            idleTimeoutMs: options.idleTimeoutMs,
          })) {
            if (message.id !== undefined) {
              lastEventId = message.id;
            }
            yield message;
          }
        } catch (error) {
          streamError = toSseError(error, lifecycle.controller.signal);
        }

        if (closed) {
          return;
        }
        if (streamError && !streamError.retryable) {
          throw streamError;
        }
        if (!retry && streamError) {
          throw streamError;
        }
        if (!retry) {
          return;
        }

        response = await open();
        if (closed) {
          return;
        }
      }
    } finally {
      close();
    }
  }

  return {
    response: initialResponse ?? initial,
    get lastEventId() {
      return lastEventId;
    },
    messages: messages(),
    close,
  };
}

type OpenWithRetryInput = {
  input: RequestInfo | URL;
  options: SseConnectOptions;
  fetchImpl: typeof globalThis.fetch;
  signal: AbortSignal;
  retry: SseRetryOptions | undefined;
  lastEventId: string | undefined;
};

async function openWithRetry({
  input,
  options,
  fetchImpl,
  signal,
  retry,
  lastEventId,
}: OpenWithRetryInput): Promise<Response> {
  const maxAttempts = retry?.maxAttempts ?? 0;
  let lastError: SseError | undefined;

  for (let attempt = 0; attempt <= maxAttempts; attempt += 1) {
    if (signal.aborted) {
      throw abortedError(signal.reason);
    }

    try {
      const response = await fetchWithTimeout({
        request: buildRequest(input, options, lastEventId, signal),
        fetchImpl,
        signal,
        timeoutMs: options.connectionTimeoutMs,
      });

      if (response.ok) {
        return response;
      }

      const error = new SseError(
        "SSE_HTTP_ERROR",
        `SSE request failed with status ${response.status}`,
        {
          status: response.status,
          retryable: isRetryableHttpStatus(response.status),
        },
      );
      await response.body?.cancel().catch(() => undefined);
      if (!error.retryable) {
        throw error;
      }
      lastError = error;
    } catch (error) {
      const sseError = toSseError(error, signal);
      if (!sseError.retryable) {
        throw sseError;
      }
      lastError = sseError;
    }

    if (attempt < maxAttempts && retry) {
      await delay(backoffDelay(retry, attempt), signal);
    }
  }

  if (retry && maxAttempts > 0) {
    throw new SseError(
      "SSE_RECONNECT_EXHAUSTED",
      `SSE reconnect attempts exhausted after ${maxAttempts + 1} attempts`,
      {
        attempts: maxAttempts + 1,
        cause: lastError,
      },
    );
  }

  throw (
    lastError ??
    new SseError("SSE_NETWORK_ERROR", "Failed to connect to SSE")
  );
}

function buildRequest(
  input: RequestInfo | URL,
  options: SseConnectOptions,
  lastEventId: string | undefined,
  signal: AbortSignal,
): Request {
  const source = input instanceof Request ? input.clone() : new Request(input);
  const headers = new Headers(source.headers);

  new Headers(options.headers).forEach((value, key) => {
    headers.set(key, value);
  });
  if (!headers.has("accept")) {
    headers.set("accept", "text/event-stream");
  }
  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-cache");
  }
  if (lastEventId !== undefined) {
    headers.set("last-event-id", lastEventId);
  }

  return new Request(source, { headers, signal });
}

async function fetchWithTimeout(input: {
  request: Request;
  fetchImpl: typeof globalThis.fetch;
  signal: AbortSignal;
  timeoutMs: number | undefined;
}): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => {
    controller.abort(input.signal.reason);
  };
  const timeout =
    input.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, input.timeoutMs);

  input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    return await input.fetchImpl(
      new Request(input.request, { signal: controller.signal }),
    );
  } catch (error) {
    if (input.signal.aborted) {
      throw abortedError(input.signal.reason);
    }
    if (timedOut) {
      throw new SseError("SSE_TIMEOUT", "SSE connection timed out", {
        cause: error,
      });
    }
    throw new SseError("SSE_NETWORK_ERROR", "Failed to connect to SSE", {
      cause: error,
    });
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
    input.signal.removeEventListener("abort", onAbort);
  }
}

function normalizeRetry(
  retry: SseConnectOptions["retry"],
): SseRetryOptions | undefined {
  if (!retry) {
    return undefined;
  }

  return {
    ...defaultRetry,
    ...retry,
    maxAttempts: Math.max(0, Math.floor(retry.maxAttempts)),
    initialDelayMs: Math.max(
      0,
      retry.initialDelayMs ?? defaultRetry.initialDelayMs ?? 0,
    ),
    maxDelayMs: Math.max(0, retry.maxDelayMs ?? defaultRetry.maxDelayMs ?? 0),
    backoffFactor: Math.max(
      1,
      retry.backoffFactor ?? defaultRetry.backoffFactor ?? 1,
    ),
  };
}

function backoffDelay(retry: SseRetryOptions, attempt: number): number {
  return Math.min(
    retry.maxDelayMs ?? 10_000,
    (retry.initialDelayMs ?? 500) *
      Math.pow(retry.backoffFactor ?? 2, attempt),
  );
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(abortedError(signal.reason));
  }
  if (ms === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(abortedError(signal.reason));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function createLifecycleController(signal: AbortSignal | undefined): {
  controller: AbortController;
  cleanup(): void;
} {
  const controller = new AbortController();
  const onAbort = () => {
    controller.abort(signal?.reason);
  };

  if (signal?.aborted) {
    controller.abort(signal.reason);
  } else {
    signal?.addEventListener("abort", onAbort, { once: true });
  }

  return {
    controller,
    cleanup() {
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

function toSseError(error: unknown, signal: AbortSignal): SseError {
  if (signal.aborted) {
    return abortedError(signal.reason);
  }
  if (error instanceof SseError) {
    return error;
  }
  return new SseError("SSE_STREAM_ERROR", "SSE transport failed", {
    cause: error,
  });
}
