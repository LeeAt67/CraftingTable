import { ModelError } from "./errors";
import type {
  ModelEvent,
  ModelResult,
  ModelToolCall,
  ModelUsage,
} from "./types";

export async function collectModelStream(
  events: AsyncIterable<ModelEvent> | Iterable<ModelEvent>,
): Promise<ModelResult> {
  let text = "";
  let reasoning = "";
  let usage: ModelUsage | undefined;
  let finishReason: string | undefined;
  const toolCalls: ModelToolCall[] = [];

  for await (const event of events) {
    switch (event.type) {
      case "text-delta":
        text += event.text;
        break;
      case "reasoning-delta":
        reasoning += event.text;
        break;
      case "tool-call":
        toolCalls.push({
          providerCallId: event.providerCallId,
          toolName: event.toolName,
          arguments: event.arguments,
        });
        break;
      case "usage":
        usage = {
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          ...(event.totalTokens === undefined
            ? {}
            : { totalTokens: event.totalTokens }),
          ...(event.reasoningTokens === undefined
            ? {}
            : { reasoningTokens: event.reasoningTokens }),
          ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
        };
        break;
      case "finish":
        finishReason = event.finishReason;
        break;
      case "error":
        throw ModelError.fromAgentError(event.error);
    }
  }

  return {
    text,
    reasoning,
    toolCalls,
    ...(usage ? { usage } : {}),
    ...(finishReason === undefined ? {} : { finishReason }),
  };
}
