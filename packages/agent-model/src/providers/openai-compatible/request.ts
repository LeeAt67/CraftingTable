import type {
  ModelMessage,
  ModelRequest,
  ModelToolChoice,
  OpenAICompatibleConfig,
} from "../../types";

export function buildOpenAICompatibleRequest(
  config: OpenAICompatibleConfig,
  request: ModelRequest,
  signal: AbortSignal,
): Request {
  const headers = new Headers(config.headers);
  headers.set("content-type", "application/json");
  headers.set("accept", "text/event-stream");
  if (config.apiKey) {
    headers.set("authorization", `Bearer ${config.apiKey}`);
  }

  return new Request(buildEndpoint(config.baseURL), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.modelId,
      messages: request.messages.map(mapMessage),
      stream: true,
      stream_options: { include_usage: true },
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              type: "function",
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema,
              },
            })),
          }
        : {}),
      ...(request.toolChoice === undefined
        ? {}
        : { tool_choice: mapToolChoice(request.toolChoice) }),
      ...(request.temperature === undefined
        ? {}
        : { temperature: request.temperature }),
      ...(request.topP === undefined ? {} : { top_p: request.topP }),
      ...(request.maxTokens === undefined
        ? {}
        : { max_tokens: request.maxTokens }),
      ...(request.stopSequences?.length
        ? { stop: request.stopSequences }
        : {}),
    }),
    signal,
  });
}

function buildEndpoint(baseURL: string): string {
  const normalized = baseURL.replace(/\/+$/, "");
  return normalized.endsWith("/chat/completions")
    ? normalized
    : `${normalized}/chat/completions`;
}

function mapMessage(message: ModelMessage): Record<string, unknown> {
  switch (message.role) {
    case "system":
    case "user":
      return {
        role: message.role,
        content: message.content,
      };
    case "assistant":
      return {
        role: "assistant",
        content: message.content,
        ...(message.toolCalls?.length
          ? {
              tool_calls: message.toolCalls.map((toolCall) => ({
                id: toolCall.providerCallId,
                type: "function",
                function: {
                  name: toolCall.toolName,
                  arguments: JSON.stringify(toolCall.arguments),
                },
              })),
            }
          : {}),
      };
    case "tool":
      return {
        role: "tool",
        tool_call_id: message.toolCallId,
        content: message.content,
      };
  }
}

function mapToolChoice(choice: ModelToolChoice): unknown {
  if (choice === "auto" || choice === "none" || choice === "required") {
    return choice;
  }

  return {
    type: "function",
    function: {
      name: choice.toolName,
    },
  };
}
