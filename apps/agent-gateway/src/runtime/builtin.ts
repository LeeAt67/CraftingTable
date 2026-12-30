import type {
  AgentStore,
  CreateRunResult,
} from "@craftingtable/agent";
import type {
  AgentCore,
  AgentRunStore,
  AgentTerminalRunStatus,
  FinishAgentRunRecord,
  FinishAgentStepRecord,
  FinishAgentToolInvocationRecord,
  StartAgentStepRecord,
  StartAgentToolInvocationRecord,
} from "@craftingtable/agent-core";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import type { ActionBroker } from "../actions/broker";
import type { QuestionBroker } from "../questions/broker";
import {
  isAgentPlanStore,
  type SaveAgentPlanInput,
} from "../store/planStore";
import type { UiBroker } from "../ui/broker";

export type BuiltinCoreContext = {
  run: CreateRunResult;
  runStore: AgentRunStore;
  signal: AbortSignal;
  questionBroker: QuestionBroker;
  uiBroker: UiBroker;
  actionBroker: ActionBroker;
};

export type BuiltinCoreFactory = (context: BuiltinCoreContext) => AgentCore;

export class AgentStoreRunAdapter implements AgentRunStore {
  readonly #store: AgentStore;
  readonly #run: CreateRunResult;
  readonly #stepIds = new Map<string, string>();
  readonly #stepAssistantText = new Map<string, string>();
  readonly #stepReasoningText = new Map<string, string>();
  #assistantText = "";
  #reasoningText = "";
  #finished = false;
  #observedTerminal:
    | {
        status: AgentTerminalRunStatus;
        finishReason?: string;
        error?: import("@craftingtable/agent-protocol").AgentError;
      }
    | undefined;

  constructor(input: { store: AgentStore; run: CreateRunResult }) {
    this.#store = input.store;
    this.#run = input.run;
  }

  get finished(): boolean {
    return this.#finished;
  }

  observe(event: AgentEvent): void {
    if (event.type === "text-delta") {
      const data = event.data as { text?: unknown };
      if (typeof data.text === "string") {
        this.#assistantText += data.text;
        if (event.stepId) {
          this.#stepAssistantText.set(
            event.stepId,
            (this.#stepAssistantText.get(event.stepId) ?? "") + data.text,
          );
        }
      }
    } else if (event.type === "reasoning-delta") {
      const data = event.data as { text?: unknown };
      if (typeof data.text === "string") {
        this.#reasoningText += data.text;
        if (event.stepId) {
          this.#stepReasoningText.set(
            event.stepId,
            (this.#stepReasoningText.get(event.stepId) ?? "") + data.text,
          );
        }
      }
    } else if (event.type === "run-finish") {
      const data = event.data as {
        status?: AgentTerminalRunStatus;
        finishReason?: string;
        error?: import("@craftingtable/agent-protocol").AgentError;
      };
      if (data.status) {
        this.#observedTerminal = {
          status: data.status,
          ...(data.finishReason === undefined
            ? {}
            : { finishReason: data.finishReason }),
          ...(data.error === undefined ? {} : { error: data.error }),
        };
      }
    }
  }

  async createRun(): Promise<void> {
    // Run 已由 Gateway 提前创建，以便 HTTP 响应立即返回 runId。
  }

  async startStep(input: StartAgentStepRecord): Promise<void> {
    if (input.index === 0) {
      this.#stepIds.set(input.stepId, this.#run.initialModelStepId);
      return;
    }
    const record = await this.#store.startModelStep({
      runId: input.runId,
      stepNumber: input.index,
      provider: "craftingtable",
    });
    this.#stepIds.set(input.stepId, record.id);
  }

  async finishStep(input: FinishAgentStepRecord): Promise<void> {
    const persistedStepId =
      this.#stepIds.get(input.stepId) ?? this.#run.initialModelStepId;
    await this.#store.completeModelStep({
      runId: input.runId,
      stepId: persistedStepId,
      stepNumber: input.index,
      status: input.status,
      text: input.assistantText ?? this.#stepAssistantText.get(input.stepId) ?? "",
      reasoningText:
        input.reasoningText ?? this.#stepReasoningText.get(input.stepId) ?? "",
      ...(input.finishReason === undefined
        ? {}
        : { finishReason: input.finishReason }),
      ...(input.error === undefined
        ? {}
        : { errorCode: input.error.code }),
      ...(input.contextSnapshot === undefined
        ? {}
        : { contextSnapshot: input.contextSnapshot }),
    });
  }

  async startToolInvocation(
    input: StartAgentToolInvocationRecord,
  ): Promise<void> {
    await this.#store.startToolInvocation({
      invocationId: input.invocationId,
      runId: input.runId,
      stepId:
        this.#stepIds.get(input.stepId) ?? this.#run.initialModelStepId,
      providerCallId: input.providerCallId,
      toolName: input.toolName,
      toolVersion: input.toolVersion,
      skillName: input.skillName,
      skillVersion: input.skillVersion,
      arguments: input.arguments,
    });
  }

  async finishToolInvocation(
    input: FinishAgentToolInvocationRecord,
  ): Promise<void> {
    await this.#store.completeToolInvocation({
      runId: input.runId,
      stepId:
        this.#stepIds.get(input.stepId) ?? this.#run.initialModelStepId,
      providerCallId: input.providerCallId,
      toolName: input.toolName,
      status: input.status,
      result: input.error
        ? {
            type: "error",
            error: {
              code: input.error.code,
              message: input.error.message,
            },
          }
        : { type: "result", output: input.result ?? null },
      encodedBytes: input.encodedBytes,
      durationMs: input.durationMs,
    });
  }

  async savePlan(input: SaveAgentPlanInput): Promise<void> {
    if (!isAgentPlanStore(this.#store)) {
      throw new Error("Agent store does not support plan persistence");
    }
    await this.#store.savePlan(input);
  }

  async finishRun(input: FinishAgentRunRecord): Promise<void> {
    if (this.#finished) {
      return;
    }
    this.#assistantText = input.assistantText ?? this.#assistantText;
    this.#reasoningText = input.reasoningText ?? this.#reasoningText;
    await this.#store.completeRun({
      runId: input.runId,
      status: input.status,
      assistantText: this.#assistantText,
      reasoningText: this.#reasoningText,
      ...(input.error === undefined
        ? {}
        : {
            errorCode: input.error.code,
            errorMessage: input.error.message,
          }),
    });
    this.#finished = true;
  }

  async finalizeObserved(signalAborted: boolean): Promise<void> {
    if (this.#finished) {
      return;
    }
    const terminal =
      this.#observedTerminal ??
      (signalAborted
        ? {
            status: "cancelled" as const,
            error: {
              code: "AGENT_GATEWAY_STREAM_CANCELLED",
              kind: "runtime" as const,
              message: "Agent stream was cancelled",
              retryable: false,
            },
          }
        : {
            status: "failed" as const,
            error: {
              code: "AGENT_GATEWAY_STREAM_FAILED",
              kind: "runtime" as const,
              message: "Agent stream ended without a terminal event",
              retryable: true,
            },
          });
    await this.finishRun({
      runId: this.#run.runId,
      status: terminal.status,
      lastSequence: 0,
      assistantText: this.#assistantText,
      reasoningText: this.#reasoningText,
      ...(terminal.finishReason === undefined
        ? {}
        : { finishReason: terminal.finishReason }),
      ...(terminal.error === undefined ? {} : { error: terminal.error }),
      finishedAt: new Date().toISOString(),
    });
  }
}

