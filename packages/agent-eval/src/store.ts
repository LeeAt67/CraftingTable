import type {
  AgentRunStore,
  AgentTerminalRunStatus,
  CreateAgentRunRecord,
  FinishAgentRunRecord,
  FinishAgentStepRecord,
  FinishAgentToolInvocationRecord,
  StartAgentStepRecord,
  StartAgentToolInvocationRecord,
} from "@craftingtable/agent-core";
import type { AgentError } from "@craftingtable/agent-protocol";
import type { EvalStepRecord, EvalToolRecord } from "./types";

export type EvalRunSnapshot = {
  status?: AgentTerminalRunStatus;
  lastSequence?: number;
  assistantText?: string;
  reasoningText?: string;
  finishReason?: string;
  error?: AgentError;
  finishedAt?: string;
  steps: EvalStepRecord[];
  toolInvocations: EvalToolRecord[];
};

export class EvalRunStore implements AgentRunStore {
  readonly #steps = new Map<string, EvalStepRecord>();
  readonly #tools = new Map<string, EvalToolRecord>();
  #snapshot: Omit<EvalRunSnapshot, "steps" | "toolInvocations"> = {};

  async createRun(_input: CreateAgentRunRecord): Promise<void> {}

  async startStep(input: StartAgentStepRecord): Promise<void> {
    this.#steps.set(input.stepId, {
      stepId: input.stepId,
      index: input.index,
      status: "running",
      startedAt: input.createdAt,
    });
  }

  async finishStep(input: FinishAgentStepRecord): Promise<void> {
    const current = this.#steps.get(input.stepId);
    this.#steps.set(input.stepId, {
      ...(current ?? {
        stepId: input.stepId,
        index: input.index,
        startedAt: input.finishedAt,
      }),
      status: input.status,
      finishedAt: input.finishedAt,
      ...(input.finishReason === undefined
        ? {}
        : { finishReason: input.finishReason }),
      ...(input.assistantText === undefined
        ? {}
        : { assistantText: input.assistantText }),
      ...(input.error === undefined ? {} : { errorCode: input.error.code }),
    });
  }

  async startToolInvocation(
    input: StartAgentToolInvocationRecord,
  ): Promise<void> {
    this.#tools.set(input.invocationId, {
      invocationId: input.invocationId,
      providerCallId: input.providerCallId,
      stepId: input.stepId,
      toolName: input.toolName,
      toolVersion: input.toolVersion,
      arguments: input.arguments,
      status: "running",
      isError: false,
    });
  }

  async finishToolInvocation(
    input: FinishAgentToolInvocationRecord,
  ): Promise<void> {
    const current = this.#tools.get(input.invocationId);
    this.#tools.set(input.invocationId, {
      ...(current ?? {
        invocationId: input.invocationId,
        providerCallId: input.providerCallId,
        stepId: input.stepId,
        toolName: input.toolName,
        toolVersion: "unknown",
        arguments: undefined,
        status: "running",
        isError: false,
      }),
      status: input.status,
      isError: input.isError,
      ...(input.result === undefined ? {} : { result: input.result }),
      ...(input.error === undefined
        ? {}
        : {
            errorCode: input.error.code,
            errorMessage: input.error.message,
          }),
      durationMs: input.durationMs,
      finishedAt: input.finishedAt,
    });
  }

  async finishRun(input: FinishAgentRunRecord): Promise<void> {
    this.#snapshot = {
      status: input.status,
      lastSequence: input.lastSequence,
      ...(input.assistantText === undefined
        ? {}
        : { assistantText: input.assistantText }),
      ...(input.reasoningText === undefined
        ? {}
        : { reasoningText: input.reasoningText }),
      ...(input.finishReason === undefined
        ? {}
        : { finishReason: input.finishReason }),
      ...(input.error === undefined ? {} : { error: input.error }),
      finishedAt: input.finishedAt,
    };
  }

  snapshot(): EvalRunSnapshot {
    return {
      ...this.#snapshot,
      steps: [...this.#steps.values()].map((item) => ({ ...item })),
      toolInvocations: [...this.#tools.values()].map((item) => ({
        ...item,
      })),
    };
  }
}
