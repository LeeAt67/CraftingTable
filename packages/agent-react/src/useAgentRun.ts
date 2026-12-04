import {
  useChat,
  type UseChatHelpers,
} from "@ai-sdk/react";
import type { ChatInit } from "ai";
import { useMemo } from "react";
import {
  createAgentChatTransport,
  type CraftingTableUIMessage,
} from "./transport";

type AgentRunOptions = {
  sessionId: string;
  apiBase: string;
  initialMessages?: CraftingTableUIMessage[];
  transport?: ChatInit<CraftingTableUIMessage>["transport"];
  createRequestId?: () => string;
  fetch?: typeof fetch;
  headers?: Record<string, string> | Headers;
  onError?: ChatInit<CraftingTableUIMessage>["onError"];
  onFinish?: ChatInit<CraftingTableUIMessage>["onFinish"];
};

export function useAgentRun(
  options: AgentRunOptions,
): UseChatHelpers<CraftingTableUIMessage> {
  const transport = useMemo(
    () =>
      options.transport ??
      createAgentChatTransport({
        apiBase: options.apiBase,
        sessionId: options.sessionId,
        createRequestId: options.createRequestId,
        fetch: options.fetch,
        headers: options.headers,
      }),
    [
      options.apiBase,
      options.createRequestId,
      options.fetch,
      options.headers,
      options.sessionId,
      options.transport,
    ],
  );

  return useChat<CraftingTableUIMessage>({
    id: options.sessionId,
    messages: options.initialMessages,
    transport,
    onError: options.onError,
    onFinish: options.onFinish,
  });
}
