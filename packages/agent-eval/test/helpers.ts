import type {
  ModelCallOptions,
  ModelEvent,
  ModelPort,
  ModelRequest,
} from "@craftingtable/agent-model";

export type ScriptedModelStep =
  | {
      events: readonly ModelEvent[];
      error?: Error;
    }
  | ((
      request: ModelRequest,
      callIndex: number,
    ) =>
      | {
          events: readonly ModelEvent[];
          error?: Error;
        }
      | Promise<{
          events: readonly ModelEvent[];
          error?: Error;
        }>);

export function createScriptedModel(
  steps: readonly ScriptedModelStep[],
): ModelPort {
  let callIndex = 0;
  return {
    provider: "scripted-test",
    modelId: "scripted-model",
    async *stream(
      request: ModelRequest,
      _options: ModelCallOptions,
    ): AsyncIterable<ModelEvent> {
      const step = steps[callIndex];
      callIndex += 1;
      if (!step) {
        throw new Error(`No scripted model response for call ${callIndex}`);
      }
      const resolved =
        typeof step === "function"
          ? await step(request, callIndex - 1)
          : step;
      for (const event of resolved.events) {
        yield event;
      }
      if (resolved.error) {
        throw resolved.error;
      }
    },
  };
}

export function textEvents(
  text: string,
  finishReason = "stop",
): ModelEvent[] {
  return [
    { type: "text-delta", text },
    { type: "finish", finishReason },
  ];
}

export function toolCallEvents(
  providerCallId: string,
  toolName: string,
  args: unknown,
): ModelEvent[] {
  return [
    {
      type: "tool-call",
      providerCallId,
      toolName,
      arguments: args,
    },
    { type: "finish", finishReason: "tool_calls" },
  ];
}
