export type SseErrorCode =
  | "SSE_ABORTED"
  | "SSE_HTTP_ERROR"
  | "SSE_NETWORK_ERROR"
  | "SSE_INVALID_RESPONSE"
  | "SSE_PARSE_ERROR"
  | "SSE_STREAM_ERROR"
  | "SSE_TIMEOUT"
  | "SSE_RECONNECT_EXHAUSTED";

const retryableCodes = new Set<SseErrorCode>([
  "SSE_HTTP_ERROR",
  "SSE_NETWORK_ERROR",
  "SSE_STREAM_ERROR",
  "SSE_TIMEOUT",
  "SSE_RECONNECT_EXHAUSTED",
]);

type SseErrorOptions = {
  status?: number;
  attempts?: number;
  retryable?: boolean;
  cause?: unknown;
};

export class SseError extends Error {
  readonly kind = "transport";
  readonly code: SseErrorCode;
  readonly status?: number;
  readonly attempts?: number;
  readonly retryable: boolean;

  constructor(
    code: SseErrorCode,
    message: string,
    options: SseErrorOptions = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "SseError";
    this.code = code;
    this.status = options.status;
    this.attempts = options.attempts;
    this.retryable = options.retryable ?? retryableCodes.has(code);
  }
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function abortedError(cause?: unknown): SseError {
  return new SseError("SSE_ABORTED", "SSE request was aborted", {
    retryable: false,
    cause,
  });
}
