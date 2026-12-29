import { randomUUID } from "node:crypto";
import { createAgentCore } from "@craftingtable/agent-core";
import {
  QuestionBroker,
  QuestionBrokerError,
  UiBroker,
  UiBrokerError,
  type AskQuestionInput,
  type AnswerQuestionRequest,
} from "@craftingtable/agent-interaction";
import type { ModelPort } from "@craftingtable/agent-model";
import {
  normalizeGenerativeUiSubmission,
  type GenerativeUiInput,
  type GenerativeUiSubmissionRequest,
} from "@craftingtable/agent-protocol";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import { BASE_INSTRUCTIONS } from "./cases";
import { measureHarnessBudget } from "./budget";
import {
  createEvalSkillRegistry,
  createEvalToolRegistry,
} from "./fixtures";
import {
  createFaultInjectingModel,
  createRecordingModel,
} from "./model";
import { EvalRunStore } from "./store";
import type {
  EvalCase,
  EvalInteractionRecord,
  EvalModelCallTrace,
  EvalRunResult,
  EvalUsageTotals,
} from "./types";

export type RunEvalCaseOptions = {
  evalCase: EvalCase;
  model: ModelPort;
  now?: () => Date;
  idFactory?: (prefix: string) => string;
  timeoutMs?: number;
};

type PendingStaleSubmission =
  | {
      kind: "question";
      request: AnswerQuestionRequest;
    }
  | {
      kind: "ui";
      request: GenerativeUiSubmissionRequest;
    };

type ToolStartData = {
  invocationId: string;
  providerCallId: string;
  toolName: string;
  arguments: unknown;
};

const primaryInteractionActions = new Set([
  "display",
  "answer_question",
  "skip_question",
  "submit_ui",
  "skip_ui",
]);

function defaultIdFactory(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

function autoFillForm(input: GenerativeUiInput): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of input.fields ?? []) {
    switch (field.type) {
      case "text":
      case "textarea": {
        const max = field.maxLength ?? (field.type === "textarea" ? 4_000 : 500);
        const targetLength = Math.min(
          max,
          Math.max(field.minLength ?? 1, 4),
        );
        let value = "自动填写".slice(0, targetLength);
        while (value.length < targetLength) {
          value += "x";
        }
        values[field.id] = value;
        break;
      }
      case "number":
        values[field.id] =
          field.min ??
          (field.max !== undefined && field.max < 1 ? field.max : 1);
        break;
      case "date":
        values[field.id] = "2026-12-23";
        break;
      case "select":
        values[field.id] = field.options?.[0]?.id;
        break;
      case "multiselect": {
        const options = field.options ?? [];
        const minimum = Math.max(
          field.minSelections ?? 0,
          field.required ? 1 : 0,
        );
        const maximum = Math.min(
          field.maxSelections ?? options.length,
          options.length,
        );
        values[field.id] = options
          .slice(0, Math.min(minimum, maximum))
          .map((option) => option.id);
        break;
      }
      case "toggle":
        values[field.id] = field.required === true;
        break;
    }
  }
  return values;
}

function buildQuestionAnswer(
  input: AskQuestionInput,
  action: Extract<
    NonNullable<EvalCase["environment"]["userActions"]>[number],
    { type: "answer_question" }
  >,
): Pick<AnswerQuestionRequest, "action" | "answer"> {
  const options = input.options ?? [];
  let selectedOptionIds: string[] = [];
  if (action.optionIds) {
    selectedOptionIds = [...action.optionIds];
  } else if (input.type === "text") {
    selectedOptionIds = [];
  } else if (action.select === "last") {
    const lastOption = options[options.length - 1];
    selectedOptionIds = lastOption ? [lastOption.id] : [];
  } else {
    const count =
      input.type === "multi_select"
        ? action.selectCount ?? input.minSelections ?? 1
        : 1;
    selectedOptionIds = options.slice(0, count).map((option) => option.id);
  }
  return {
    action: "answer",
    answer: {
      selectedOptionIds,
      ...(action.text !== undefined ? { text: action.text } : {}),
    },
  };
}

class InteractionController {
  readonly #questionBroker: QuestionBroker;
  readonly #uiBroker: UiBroker;
  readonly #actions: NonNullable<EvalCase["environment"]["userActions"]>;
  readonly #abort: AbortController;
  readonly #interactions: EvalInteractionRecord[] = [];
  readonly #pendingTasks: Promise<void>[] = [];
  readonly #staleSubmissions: PendingStaleSubmission[] = [];
  #actionIndex = 0;
  #activeQuestion:
    | {
        context: AnswerQuestionRequest;
        input: AskQuestionInput;
        request: AnswerQuestionRequest;
      }
    | undefined;
  #activeUi:
    | {
        context: GenerativeUiSubmissionRequest;
        input: GenerativeUiInput;
        request: GenerativeUiSubmissionRequest;
      }
    | undefined;

  constructor(options: {
    questionBroker: QuestionBroker;
    uiBroker: UiBroker;
    actions: NonNullable<EvalCase["environment"]["userActions"]>;
    abort: AbortController;
  }) {
    this.#questionBroker = options.questionBroker;
    this.#uiBroker = options.uiBroker;
    this.#actions = [...options.actions];
    this.#abort = options.abort;
  }

  get interactions(): EvalInteractionRecord[] {
    return this.#interactions;
  }

  observe(event: AgentEvent): void {
    if (event.type === "tool-result" || event.type === "tool-error") {
      const invocationId = (event.data as { invocationId?: string })
        .invocationId;
      if (!invocationId) {
        return;
      }
      const record = this.#interactions.find(
        (item) =>
          item.invocationId === invocationId &&
          primaryInteractionActions.has(item.action),
      );
      if (record) {
        if (event.type === "tool-result") {
          record.result = (event.data as { result?: unknown }).result;
        } else {
          const error = (
            event.data as { error?: { code?: string; message?: string } }
          ).error;
          record.accepted = false;
          delete record.status;
          record.errorCode = error?.code ?? "TOOL_ERROR";
          record.errorMessage = error?.message;
        }
      }
      return;
    }
    if (event.type !== "tool-start") {
      return;
    }
    const data = event.data as ToolStartData;
    if (data.toolName === "render_ui") {
      const input = data.arguments as GenerativeUiInput;
      if (input.mode === "display") {
        this.#interactions.push({
          kind: "ui",
          action: "display",
          invocationId: data.invocationId,
          clientRequestId: `display-${data.invocationId}`,
          accepted: true,
          status: "displayed",
        });
        return;
      }
    }
    if (
      data.toolName !== "ask_question" &&
      data.toolName !== "render_ui"
    ) {
      return;
    }

    const task = new Promise<void>((resolve) => {
      setTimeout(() => {
        try {
          if (data.toolName === "ask_question") {
            this.#respondToQuestion(
              { sessionId: event.sessionId, runId: event.runId },
              data,
            );
          } else {
            this.#respondToUi(
              { sessionId: event.sessionId, runId: event.runId },
              data,
            );
          }
        } finally {
          resolve();
        }
      }, 0);
    });
    this.#pendingTasks.push(task);
  }

  async complete(runId: string): Promise<void> {
    await Promise.allSettled(this.#pendingTasks);
    this.#questionBroker.clearRun(runId);
    this.#uiBroker.clearRun(runId);

    for (const stale of this.#staleSubmissions) {
      if (stale.kind === "question") {
        this.#submitQuestion(stale.request, "stale_submit");
      } else {
        this.#submitUi(stale.request, "stale_submit");
      }
    }
  }

  #nextAction() {
    const action = this.#actions[this.#actionIndex];
    if (!action) {
      return undefined;
    }
    this.#actionIndex += 1;
    return action;
  }

  #respondToQuestion(
    event: { sessionId: string; runId: string },
    data: ToolStartData,
  ): void {
    const action = this.#nextAction();
    if (!action) {
      return;
    }
    if (action.type === "cancel") {
      this.#abort.abort(new DOMException("cancelled by eval action", "AbortError"));
      return;
    }
    const input = data.arguments as AskQuestionInput;
    const baseContext: AnswerQuestionRequest = {
      sessionId: event.sessionId,
      runId: event.runId,
      invocationId: data.invocationId,
      clientRequestId: `eval-${data.invocationId}-answer`,
      action: action.type === "skip_question" ? "skip" : "answer",
    };
    const request: AnswerQuestionRequest =
      action.type === "answer_question"
        ? {
            ...baseContext,
            ...buildQuestionAnswer(input, action),
          }
        : baseContext;

    this.#activeQuestion = {
      context: { ...baseContext },
      input,
      request: { ...request },
    };
    const accepted = this.#submitQuestion(
      request,
      action.type === "skip_question" ? "skip_question" : "answer_question",
      action.type === "skip_question" ? "skipped" : "answered",
    );
    if (!accepted) {
      return;
    }
    this.#drainQuestionFollowUps();
  }

  #respondToUi(
    event: { sessionId: string; runId: string },
    data: ToolStartData,
  ): void {
    const action = this.#nextAction();
    if (!action) {
      return;
    }
    if (action.type === "cancel") {
      this.#abort.abort(new DOMException("cancelled by eval action", "AbortError"));
      return;
    }
    const input = data.arguments as GenerativeUiInput;
    const baseContext: GenerativeUiSubmissionRequest = {
      sessionId: event.sessionId,
      runId: event.runId,
      invocationId: data.invocationId,
      clientRequestId: `eval-${data.invocationId}-submit`,
      action: action.type === "skip_ui" ? "skip" : "submit",
    };
    const request: GenerativeUiSubmissionRequest =
      action.type === "submit_ui"
        ? {
            ...baseContext,
            values:
              action.values && action.values !== "auto"
                ? action.values
                : autoFillForm(input),
          }
        : baseContext;

    normalizeGenerativeUiSubmission(input, request);
    this.#activeUi = {
      context: { ...baseContext },
      input,
      request: { ...request },
    };
    const accepted = this.#submitUi(
      request,
      action.type === "skip_ui" ? "skip_ui" : "submit_ui",
      action.type === "skip_ui" ? "skipped" : "submitted",
    );
    if (!accepted) {
      return;
    }
    this.#drainUiFollowUps();
  }

  #drainQuestionFollowUps(): void {
    while (this.#actionIndex < this.#actions.length) {
      const next = this.#actions[this.#actionIndex];
      if (
        !next ||
        (next.type !== "duplicate_submit" &&
          next.type !== "conflict_submit" &&
          next.type !== "stale_submit")
      ) {
        return;
      }
      this.#actionIndex += 1;
      if (!this.#activeQuestion) {
        return;
      }
      if (next.type === "duplicate_submit") {
        this.#submitQuestion(
          this.#activeQuestion.request,
          "duplicate_submit",
        );
      } else if (next.type === "conflict_submit") {
        this.#submitQuestion(
          {
            ...this.#activeQuestion.context,
            clientRequestId: `${this.#activeQuestion.context.clientRequestId}-conflict`,
            action: "skip",
          },
          "conflict_submit",
        );
      } else {
        this.#staleSubmissions.push({
          kind: "question",
          request: { ...this.#activeQuestion.request },
        });
      }
    }
  }

  #drainUiFollowUps(): void {
    while (this.#actionIndex < this.#actions.length) {
      const next = this.#actions[this.#actionIndex];
      if (
        !next ||
        (next.type !== "duplicate_submit" &&
          next.type !== "conflict_submit" &&
          next.type !== "stale_submit")
      ) {
        return;
      }
      this.#actionIndex += 1;
      if (!this.#activeUi) {
        return;
      }
      if (next.type === "duplicate_submit") {
        this.#submitUi(this.#activeUi.request, "duplicate_submit");
      } else if (next.type === "conflict_submit") {
        this.#submitUi(
          {
            ...this.#activeUi.context,
            clientRequestId: `${this.#activeUi.context.clientRequestId}-conflict`,
            values: autoFillForm(this.#activeUi.input),
          },
          "conflict_submit",
        );
      } else {
        this.#staleSubmissions.push({
          kind: "ui",
          request: { ...this.#activeUi.request },
        });
      }
    }
  }

  #submitQuestion(
    request: AnswerQuestionRequest,
    action: string,
    status?: string,
  ): boolean {
    try {
      const result = this.#questionBroker.submit(request);
      this.#interactions.push({
        kind: "question",
        action,
        invocationId: request.invocationId,
        clientRequestId: request.clientRequestId,
        accepted: result.status === "accepted",
        ...(status ? { status } : {}),
      });
      return true;
    } catch (error) {
      this.#interactions.push({
        kind: "question",
        action,
        invocationId: request.invocationId,
        clientRequestId: request.clientRequestId,
        accepted: false,
        ...(error instanceof QuestionBrokerError
          ? {
              errorCode: error.code,
              errorMessage: error.message,
            }
          : {
              errorCode: "UNKNOWN_ERROR",
              errorMessage:
                error instanceof Error ? error.message : String(error),
            }),
      });
      return false;
    }
  }

  #submitUi(
    request: GenerativeUiSubmissionRequest,
    action: string,
    status?: string,
  ): boolean {
    try {
      const result = this.#uiBroker.submit(request);
      this.#interactions.push({
        kind: "ui",
        action,
        invocationId: request.invocationId,
        clientRequestId: request.clientRequestId,
        accepted: result.status === "accepted",
        ...(status ? { status } : {}),
      });
      return true;
    } catch (error) {
      this.#interactions.push({
        kind: "ui",
        action,
        invocationId: request.invocationId,
        clientRequestId: request.clientRequestId,
        accepted: false,
        ...(error instanceof UiBrokerError
          ? {
              errorCode: error.code,
              errorMessage: error.message,
            }
          : {
              errorCode: "UNKNOWN_ERROR",
              errorMessage:
                error instanceof Error ? error.message : String(error),
            }),
      });
      return false;
    }
  }
}

function sumUsage(traces: readonly EvalModelCallTrace[]): EvalUsageTotals {
  const totals: EvalUsageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    costUsd: 0,
  };
  for (const trace of traces) {
    for (const event of trace.events) {
      if (event.type !== "usage") {
        continue;
      }
      totals.inputTokens += event.inputTokens;
      totals.outputTokens += event.outputTokens;
      totals.totalTokens =
        (totals.totalTokens ?? 0) +
        (event.totalTokens ?? event.inputTokens + event.outputTokens);
      totals.reasoningTokens =
        (totals.reasoningTokens ?? 0) + (event.reasoningTokens ?? 0);
      totals.costUsd = (totals.costUsd ?? 0) + (event.costUsd ?? 0);
    }
  }
  return totals;
}

function runTerminalResult(events: readonly AgentEvent[]) {
  const finish = [...events]
    .reverse()
    .find((event) => event.type === "run-finish");
  if (!finish || finish.type !== "run-finish") {
    return {};
  }
  const data = finish.data as {
    status?: EvalRunResult["terminalStatus"];
    finishReason?: string;
    error?: EvalRunResult["error"];
  };
  return {
    ...(data.status ? { terminalStatus: data.status } : {}),
    ...(data.finishReason ? { finishReason: data.finishReason } : {}),
    ...(data.error ? { error: data.error } : {}),
  };
}

export async function runEvalCase(
  options: RunEvalCaseOptions,
): Promise<EvalRunResult> {
  const { evalCase, model } = options;
  const now = options.now ?? (() => new Date());
  const idFactory = options.idFactory ?? defaultIdFactory;
  const startedAt = now().toISOString();
  const startedMs = Date.now();
  const runId = idFactory(`eval-${evalCase.id}`);
  const sessionId = idFactory(`eval-session-${evalCase.id}`);
  const abort = new AbortController();
  const questionBroker = new QuestionBroker();
  const uiBroker = new UiBroker();
  const tools = createEvalToolRegistry(evalCase.environment, {
    questionBroker,
    uiBroker,
  });
  const skills = createEvalSkillRegistry(evalCase.environment, tools);
  const store = new EvalRunStore();
  const modelCalls: EvalModelCallTrace[] = [];
  const recordingModel = createRecordingModel(
    createFaultInjectingModel(model, evalCase.environment.faults ?? []),
    (trace) => {
      modelCalls.push(trace);
    },
  );
  const interactions = new InteractionController({
    questionBroker,
    uiBroker,
    actions: evalCase.environment.userActions ?? [],
    abort,
  });
  const core = createAgentCore({
    model: recordingModel,
    tools,
    skills,
    store,
    policies: evalCase.environment.policies,
    instructions: evalCase.instructions ?? BASE_INSTRUCTIONS,
    now,
    idFactory,
  });
  const events: AgentEvent[] = [];
  let infraError: string | undefined;
  let timedOut = false;
  const timeoutMs =
    options.timeoutMs ?? evalCase.environment.timeoutMs ?? 180_000;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort(new DOMException("eval case timed out", "TimeoutError"));
  }, timeoutMs);

  try {
    for await (const event of core.run(
      {
        runId,
        sessionId,
        userMessage: evalCase.userMessage,
        ...(evalCase.history === undefined
          ? {}
          : { history: evalCase.history }),
        ...(evalCase.instructions === undefined
          ? {}
          : { instructions: evalCase.instructions }),
      },
      {
        signal: abort.signal,
        permissions: evalCase.environment.permissions ?? [],
      },
    )) {
      events.push(event);
      interactions.observe(event);
    }
  } catch (error) {
    infraError =
      error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
    await interactions.complete(runId);
  }
  if (timedOut) {
    infraError = `Eval case timed out after ${timeoutMs}ms`;
  }

  const snapshot = store.snapshot();
  const terminal = runTerminalResult(events);
  const finalStepText = [...snapshot.steps]
    .reverse()
    .find((step) => step.assistantText?.trim())?.assistantText;
  const finalText =
    finalStepText ??
    snapshot.assistantText ??
    events
      .filter(
        (event): event is Extract<AgentEvent, { type: "text-delta" }> =>
          event.type === "text-delta",
      )
      .map((event) => event.data.text)
      .join("");

  return {
    caseId: evalCase.id,
    runId,
    sessionId,
    startedAt,
    durationMs: Date.now() - startedMs,
    ...terminal,
    events,
    steps: snapshot.steps,
    toolInvocations: snapshot.toolInvocations,
    modelCalls,
    interactions: interactions.interactions,
    usage: sumUsage(modelCalls),
    finalText,
    harnessBudget: measureHarnessBudget(evalCase),
    ...(infraError ? { infraError } : {}),
  };
}
