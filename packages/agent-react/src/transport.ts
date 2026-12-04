import {
  DefaultChatTransport,
  type UIMessage,
} from "ai";

export type CraftingTableUIMessageMetadata = {
  runId?: string;
  [key: string]: unknown;
};

export type CraftingTableUIMessage =
  UIMessage<CraftingTableUIMessageMetadata>;

type AgentChatTransportOptions = {
  apiBase: string;
  sessionId: string;
  createRequestId?: () => string;
  fetch?: typeof fetch;
  headers?: Record<string, string> | Headers;
};

function normalizeApiBase(apiBase: string) {
  return apiBase.replace(/\/+$/, "");
}

function createRequestId() {
  return globalThis.crypto.randomUUID();
}

export function createAgentChatTransport(
  options: AgentChatTransportOptions,
) {
  const apiBase = normalizeApiBase(options.apiBase);
  const createRequestIdImpl = options.createRequestId ?? createRequestId;

  return new DefaultChatTransport<CraftingTableUIMessage>({
    api: `${apiBase}/chat`,
    fetch: options.fetch,
    headers: options.headers,
    prepareSendMessagesRequest: ({ id, messages, trigger }) => ({
      body: {
        sessionId: id,
        clientRequestId: createRequestIdImpl(),
        trigger,
        messages,
      },
    }),
    prepareReconnectToStreamRequest: ({ id }) => ({
      api: `${apiBase}/session/${encodeURIComponent(id)}/stream`,
    }),
  });
}
