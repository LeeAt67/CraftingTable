import { createHash } from "node:crypto";
import {
  createOpenAICompatibleModel,
  ModelError,
  type ModelCallOptions,
  type ModelEvent,
  type ModelPort,
  type ModelRequest,
} from "@craftingtable/agent-model";
import type { AgentError } from "@craftingtable/agent-protocol";
import type { EvalFault, EvalModelCallTrace } from "./types";

type ModelEvalFault = Extract<
  EvalFault,
  {
    kind:
      | "model_rate_limit"
      | "model_server_error"
      | "model_invalid_response"
      | "model_interrupt_after_text"
      | "model_interrupt_after_events";
  }
>;

export type EvalModelConfig = {
  baseURL: string;
  apiKey: string;
  modelId: string;
  provider: string;
  baseURLHash: string;
};

export class MissingModelConfigError extends Error {
  readonly code = "MODEL_CONFIG_MISSING";

  constructor(message: string) {
    super(message);
    this.name = "MissingModelConfigError";
  }
}

function trimmed(value: string | undefined): string | undefined {
  const result = value?.trim();
  return result ? result : undefined;
}

export function resolveModelConfig(
  env: NodeJS.ProcessEnv = process.env,
): EvalModelConfig {
  const baseURL = trimmed(
    env.CRAFTINGTABLE_AGENT_BASE_URL ?? env.AGENT_API_BASE_URL,
  );
  const apiKey = trimmed(
    env.CRAFTINGTABLE_AGENT_API_KEY ?? env.AGENT_API_KEY,
  );
  const modelId = trimmed(
    env.CRAFTINGTABLE_AGENT_MODEL ?? env.AGENT_MODEL,
  );
  const missing = [
    !baseURL ? "CRAFTINGTABLE_AGENT_BASE_URL/AGENT_API_BASE_URL" : undefined,
    !apiKey ? "CRAFTINGTABLE_AGENT_API_KEY/AGENT_API_KEY" : undefined,
    !modelId ? "CRAFTINGTABLE_AGENT_MODEL/AGENT_MODEL" : undefined,
  ].filter((item): item is string => item !== undefined);

  if (missing.length > 0) {
    throw new MissingModelConfigError(
      `Missing real model configuration: ${missing.join(", ")}`,
    );
  }

  const normalizedBaseURL = baseURL!;
  return {
    baseURL: normalizedBaseURL,
    apiKey: apiKey!,
    modelId: modelId!,
    provider: "openai-compatible",
    baseURLHash: createHash("sha256")
      .update(normalizedBaseURL)
      .digest("hex"),
  };
}

export function createConfiguredEvalModel(
  config: EvalModelConfig,
): ModelPort {
  return createOpenAICompatibleModel({
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    modelId: config.modelId,
    providerName: config.provider,
  });
}

export function toAgentError(error: unknown): AgentError {
  if (error instanceof ModelError) {
    return error.toAgentError();
  }
  return {
    code: "MODEL_STREAM_FAILED",
    kind: "model",
    message:
      error instanceof Error && error.message
        ? error.message
        : "Model stream failed",
    retryable: true,
  };
}

export function createRecordingModel(
  base: ModelPort,
  onTrace?: (trace: EvalModelCallTrace) => void,
): ModelPort {
  let callIndex = 0;
  return {
    provider: base.provider,
    modelId: base.modelId,
    async *stream(
      request: ModelRequest,
      options: ModelCallOptions,
    ): AsyncIterable<ModelEvent> {
      const trace: EvalModelCallTrace = {
        index: callIndex,
        request,
        events: [],
      };
      callIndex += 1;
      try {
        for await (const event of base.stream(request, options)) {
          trace.events.push(event);
          yield event;
        }
      } catch (error) {
        trace.error = toAgentError(error);
        throw error;
      } finally {
        onTrace?.(trace);
      }
    },
  };
}

function faultMatches(
  callIndexes: readonly number[] | undefined,
  callIndex: number,
): boolean {
  return callIndexes === undefined || callIndexes.includes(callIndex);
}

function preStreamFault(
  faults: readonly ModelEvalFault[],
  callIndex: number,
): ModelError | undefined {
  for (const fault of faults) {
    if (!faultMatches(fault.callIndexes, callIndex)) {
      continue;
    }
    switch (fault.kind) {
      case "model_rate_limit":
        return new ModelError(
          "MODEL_RATE_LIMITED",
          "Injected model rate limit",
          { status: 429, retryable: true },
        );
      case "model_server_error":
        return new ModelError(
          "MODEL_SERVER_ERROR",
          "Injected model server error",
          { status: 500, retryable: true },
        );
      case "model_invalid_response":
        return new ModelError(
          "MODEL_INVALID_RESPONSE",
          "Injected invalid model response",
          { retryable: false },
        );
      default:
        continue;
    }
  }
  return undefined;
}

export function createFaultInjectingModel(
  base: ModelPort,
  faults: readonly EvalFault[],
): ModelPort {
  const modelFaults = faults.filter(
    (fault): fault is ModelEvalFault => fault.kind.startsWith("model_"),
  );
  let callIndex = 0;

  return {
    provider: base.provider,
    modelId: base.modelId,
    async *stream(
      request: ModelRequest,
      options: ModelCallOptions,
    ): AsyncIterable<ModelEvent> {
      const currentIndex = callIndex;
      callIndex += 1;
      const immediateFault = preStreamFault(modelFaults, currentIndex);
      if (immediateFault) {
        throw immediateFault;
      }

      const interruptAfterText = modelFaults.some(
        (fault) =>
          fault.kind === "model_interrupt_after_text" &&
          faultMatches(fault.callIndexes, currentIndex),
      );
      const interruptAfterEvents = modelFaults.find(
        (fault) =>
          fault.kind === "model_interrupt_after_events" &&
          faultMatches(fault.callIndexes, currentIndex),
      );
      let yieldedEvents = 0;
      let interrupted = false;

      for await (const event of base.stream(request, options)) {
        yield event;
        yieldedEvents += 1;
        if (
          interruptAfterText &&
          event.type === "text-delta"
        ) {
          interrupted = true;
          throw new ModelError(
            "MODEL_STREAM_INTERRUPTED",
            "Injected model interruption after text",
            { retryable: true },
          );
        }
        if (
          interruptAfterEvents?.kind === "model_interrupt_after_events" &&
          yieldedEvents >= (interruptAfterEvents.eventCount ?? 1)
        ) {
          interrupted = true;
          throw new ModelError(
            "MODEL_STREAM_INTERRUPTED",
            "Injected model interruption after stream events",
            { retryable: true },
          );
        }
      }

      if ((interruptAfterText || interruptAfterEvents) && !interrupted) {
        throw new ModelError(
          "MODEL_STREAM_INTERRUPTED",
          "Injected model interruption",
          { retryable: true },
        );
      }
    },
  };
}
