import type { GenerateTextStepEndEvent, GenerateTextStepStartEvent, ToolSet } from "ai";
import type { AgentContext } from "./types";
import type { AgentStore } from "../store/types";

export type ModelStepLifecycle<TOOLS extends ToolSet, CONTEXT extends AgentContext> = {
  start(event: GenerateTextStepStartEvent<TOOLS, CONTEXT>): Promise<void>;
  complete(event: GenerateTextStepEndEvent<TOOLS, CONTEXT>): Promise<void>;
  currentStepId(): string;
};

export function createModelStepLifecycle<
  TOOLS extends ToolSet,
  CONTEXT extends AgentContext,
>(options: {
  store?: AgentStore;
  runId: string;
  initialModelStepId: string;
}): ModelStepLifecycle<TOOLS, CONTEXT> {
  let stepId = options.initialModelStepId;

  return {
    async start(event) {
      if (event.stepNumber === 0 || !options.store) {
        return;
      }

      const step = await options.store.startModelStep({
        runId: options.runId,
        stepNumber: event.stepNumber,
        provider: event.provider,
        modelId: event.modelId,
      });
      stepId = step.id;
    },

    async complete(event) {
      if (!options.store) {
        return;
      }

      await options.store.completeModelStep({
        runId: options.runId,
        stepId,
        stepNumber: event.stepNumber,
        text: event.text,
        reasoningText: event.reasoningText,
        finishReason: event.finishReason,
      });
    },

    currentStepId() {
      return stepId;
    },
  };
}
