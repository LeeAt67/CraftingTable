import type { EventSourceMessage } from "eventsource-parser";

export type SseMessage = EventSourceMessage;

export type SseOutgoingMessage = {
  data: string;
  event?: string;
  id?: string | number;
  retry?: number;
};

export type SseRetryOptions = {
  maxAttempts: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffFactor?: number;
};

export type SseParserOptions = {
  signal?: AbortSignal;
  maxBufferSize?: number;
  idleTimeoutMs?: number;
  onRetry?: (retryMs: number) => void;
  onComment?: (comment: string) => void;
};

export type SseConnectOptions = {
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
  headers?: HeadersInit;
  lastEventId?: string;
  maxBufferSize?: number;
  connectionTimeoutMs?: number;
  idleTimeoutMs?: number;
  retry?: SseRetryOptions;
};

export type SseConnection = {
  readonly response: Response;
  readonly lastEventId: string | undefined;
  readonly messages: AsyncIterable<SseMessage>;
  close(): void;
};
