import { SseError } from "@craftingtable/agent-sse";
import { ModelError } from "../../errors";
import type {
  ModelCallOptions,
  ModelEvent,
  ModelPort,
  ModelRequest,
  OpenAICompatibleConfig,
} from "../../types";
import { buildOpenAICompatibleRequest } from "./request";
import { normalizeOpenAICompatibleStream } from "./response";

export function createOpenAICompatibleModel(
  config: OpenAICompatibleConfig,
): ModelPort {
  const fetchImpl = config.fetch ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new ModelError(
      "MODEL_NETWORK_ERROR",
      "No fetch implementation is available",
    );
  }

  return {
    provider: config.providerName ?? "openai-compatible",
    modelId: config.modelId,

    async *stream(
      request: ModelRequest,
      options: ModelCallOptions,
    ): AsyncIterable<ModelEvent> {
      if (options.signal.aborted) {
        throw new ModelError("MODEL_ABORTED", "Model request was aborted");
      }

      let response: Response;
      try {
        response = await fetchImpl(
          buildOpenAICompatibleRequest(config, request, options.signal),
        );
      } catch (error) {
        if (options.signal.aborted) {
          throw new ModelError("MODEL_ABORTED", "Model request was aborted", {
            cause: error,
          });
        }
        throw new ModelError(
          "MODEL_NETWORK_ERROR",
          "Failed to reach the model provider",
          { retryable: true, cause: error },
        );
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
      }

      try {
        yield* normalizeOpenAICompatibleStream(response, options);
      } catch (error) {
        throw toModelError(error, options.signal);
      }
    },
  };
}

function statusError(status: number): ModelError {
  if (status === 401 || status === 403) {
    return new ModelError(
      "MODEL_AUTH_ERROR",
      "The model provider rejected the credentials",
      { status, retryable: false },
    );
  }
  if (status === 429) {
    return new ModelError(
      "MODEL_RATE_LIMITED",
      "The model provider rate limited the request",
      { status, retryable: true },
    );
  }
  if (status === 408) {
    return new ModelError(
      "MODEL_TIMEOUT",
      "The model provider timed out the request",
      { status, retryable: true },
    );
  }
  if (status >= 500) {
    return new ModelError(
      "MODEL_SERVER_ERROR",
      `The model provider failed with status ${status}`,
      { status, retryable: true },
    );
  }
  if (status >= 400) {
    return new ModelError(
      "MODEL_BAD_REQUEST",
      `The model provider rejected the request with status ${status}`,
      { status, retryable: false },
    );
  }

  return new ModelError(
    "MODEL_PROVIDER_ERROR",
    `The model provider returned status ${status}`,
    { status, retryable: false },
  );
}

function toModelError(error: unknown, signal: AbortSignal): ModelError {
  if (error instanceof ModelError) {
    return error;
  }
  if (signal.aborted) {
    return new ModelError("MODEL_ABORTED", "Model request was aborted", {
      cause: error,
    });
  }
  if (error instanceof SseError) {
    switch (error.code) {
      case "SSE_ABORTED":
        return new ModelError("MODEL_ABORTED", "Model request was aborted", {
          cause: error,
        });
      case "SSE_TIMEOUT":
        return new ModelError("MODEL_TIMEOUT", "Model stream timed out", {
          retryable: true,
          cause: error,
        });
      case "SSE_PARSE_ERROR":
      case "SSE_INVALID_RESPONSE":
        return new ModelError(
          "MODEL_INVALID_RESPONSE",
          "The model provider returned an invalid stream",
          { cause: error },
        );
      case "SSE_NETWORK_ERROR":
      case "SSE_STREAM_ERROR":
        return new ModelError(
          "MODEL_STREAM_INTERRUPTED",
          "The model provider stream was interrupted",
          { retryable: true, cause: error },
        );
      case "SSE_HTTP_ERROR":
        return statusError(error.status ?? 500);
      case "SSE_RECONNECT_EXHAUSTED":
        return new ModelError(
          "MODEL_NETWORK_ERROR",
          "The model provider connection failed",
          { retryable: true, cause: error },
        );
    }
  }

  return new ModelError(
    "MODEL_UNKNOWN",
    "The model provider failed unexpectedly",
    { cause: error },
  );
}
