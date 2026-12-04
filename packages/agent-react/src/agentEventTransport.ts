import {
  parseAgentEvent,
  type AgentEvent,
} from "@craftingtable/agent-protocol";
import { parseSseResponse } from "@craftingtable/agent-sse";
import type { CraftingTableUIMessage } from "./agentMessage";

export type AgentEventTransportOptions = {
  apiBase: string;
  fetch?: typeof globalThis.fetch;
  headers?: HeadersInit;
  createRequestId?: () => string;
};

export type AgentEventStreamResult = {
  runId?: string;
  lastEventId?: string;
};

type StreamRequest = {
  onEvent(event: AgentEvent): void;
  signal?: AbortSignal;
  lastEventId?: string;
};

function defaultRequestId(): string {
  return globalThis.crypto.randomUUID();
}

function normalizeApiBase(apiBase: string): string {
  return apiBase.replace(/\/+$/, "");
}

async function responseError(response: Response): Promise<Error> {
  try {
    const payload = (await response.json()) as {
      error?: { message?: unknown; code?: unknown; retryable?: unknown };
    };
    const error = new Error(
      typeof payload.error?.message === "string"
        ? payload.error.message
        : `Agent request failed with ${response.status}`,
    );
    Object.assign(error, {
      code: payload.error?.code,
      status: response.status,
      retryable: payload.error?.retryable,
    });
    return error;
  } catch {
    return new Error(`Agent request failed with ${response.status}`);
  }
}

async function consume(
  response: Response,
  options: StreamRequest,
): Promise<AgentEventStreamResult> {
  if (response.status === 204) {
    return {};
  }
  if (!response.ok) {
    throw await responseError(response);
  }

  let lastEventId = options.lastEventId;
  let runId = response.headers.get("x-craftingtable-run-id") ?? undefined;
  for await (const message of parseSseResponse(response, {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })) {
    if (message.id !== undefined) {
      lastEventId = message.id;
    }
    const parsed = JSON.parse(message.data) as unknown;
    const event = parseAgentEvent(parsed);
    runId = event.runId;
    options.onEvent(event);
  }
  return {
    ...(runId === undefined ? {} : { runId }),
    ...(lastEventId === undefined ? {} : { lastEventId }),
  };
}

export function createAgentEventTransport(
  options: AgentEventTransportOptions,
) {
  const apiBase = normalizeApiBase(options.apiBase);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const requestId = options.createRequestId ?? defaultRequestId;

  return {
    async send(input: {
      sessionId: string;
      messages: readonly CraftingTableUIMessage[];
      trigger?: "submit-message" | "regenerate-message";
      onEvent(event: AgentEvent): void;
      signal?: AbortSignal;
    }): Promise<AgentEventStreamResult> {
      const response = await fetchImpl(`${apiBase}/chat`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          ...Object.fromEntries(new Headers(options.headers)),
        },
        body: JSON.stringify({
          sessionId: input.sessionId,
          clientRequestId: requestId(),
          trigger: input.trigger ?? "submit-message",
          messages: input.messages,
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      return consume(response, input);
    },

    async reconnect(
      input: {
        sessionId: string;
      } & StreamRequest,
    ): Promise<AgentEventStreamResult> {
      const headers = new Headers(options.headers);
      headers.set("accept", "text/event-stream");
      if (input.lastEventId) {
        headers.set("last-event-id", input.lastEventId);
      }
      const response = await fetchImpl(
        `${apiBase}/session/${encodeURIComponent(input.sessionId)}/stream`,
        {
          method: "GET",
          headers,
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        },
      );
      return consume(response, input);
    },

    async cancel(input: {
      sessionId: string;
      runId?: string;
      signal?: AbortSignal;
    }): Promise<void> {
      const response = await fetchImpl(`${apiBase}/run/cancel`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...Object.fromEntries(new Headers(options.headers)),
        },
        body: JSON.stringify({
          sessionId: input.sessionId,
          ...(input.runId === undefined ? {} : { runId: input.runId }),
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (!response.ok) {
        throw await responseError(response);
      }
    },
  };
}

