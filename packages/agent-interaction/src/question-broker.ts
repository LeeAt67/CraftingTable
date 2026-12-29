import type {
  AnswerQuestionRequest,
  AskQuestionInput,
  AskQuestionResult,
} from "./question-schema";
import {
  QuestionAnswerValidationError,
  normalizeQuestionAnswer,
} from "./question-schema";

type RegisterQuestionInput = {
  sessionId: string;
  runId: string;
  invocationId: string;
  providerCallId: string;
  question: AskQuestionInput;
};

type ResolvedRequest = {
  clientRequestId: string;
  fingerprint: string;
};

type Entry = RegisterQuestionInput & {
  state: "pending" | "resolved";
  resolve: (result: AskQuestionResult) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  onAbort: () => void;
  resolvedRequest?: ResolvedRequest;
};

export class QuestionBrokerError extends Error {
  constructor(
    readonly code:
      | "AGENT_QUESTION_NOT_FOUND"
      | "AGENT_QUESTION_ALREADY_ANSWERED"
      | "AGENT_QUESTION_INVALID_ANSWER",
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "QuestionBrokerError";
  }
}

function requestFingerprint(request: AnswerQuestionRequest): string {
  return JSON.stringify({
    action: request.action,
    selectedOptionIds: request.answer?.selectedOptionIds ?? [],
    text: request.answer?.text?.trim() || undefined,
  });
}

export class QuestionBroker {
  readonly #entries = new Map<string, Entry>();

  wait(
    input: RegisterQuestionInput,
    signal: AbortSignal,
  ): Promise<AskQuestionResult> {
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }
    if (this.#entries.has(input.invocationId)) {
      return Promise.reject(
        new Error(`Question ${input.invocationId} is already registered`),
      );
    }

    return new Promise<AskQuestionResult>((resolve, reject) => {
      const entry = {} as Entry;
      const onAbort = () => {
        if (entry.state !== "pending") {
          return;
        }
        this.#entries.delete(input.invocationId);
        reject(signal.reason ?? new DOMException("stopped", "AbortError"));
      };
      Object.assign(entry, input, {
        state: "pending" as const,
        resolve,
        reject,
        signal,
        onAbort,
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.#entries.set(input.invocationId, entry);
    });
  }

  submit(request: AnswerQuestionRequest): {
    invocationId: string;
    status: "accepted";
  } {
    const entry = this.#entries.get(request.invocationId);
    if (
      !entry ||
      entry.sessionId !== request.sessionId ||
      entry.runId !== request.runId
    ) {
      throw new QuestionBrokerError(
        "AGENT_QUESTION_NOT_FOUND",
        404,
        "问题不存在或已失效",
      );
    }

    const fingerprint = requestFingerprint(request);
    if (entry.state === "resolved") {
      if (
        entry.resolvedRequest?.clientRequestId === request.clientRequestId &&
        entry.resolvedRequest.fingerprint === fingerprint
      ) {
        return { invocationId: entry.invocationId, status: "accepted" };
      }
      throw new QuestionBrokerError(
        "AGENT_QUESTION_ALREADY_ANSWERED",
        409,
        "问题已经回答或跳过",
      );
    }

    let result: AskQuestionResult;
    try {
      result = normalizeQuestionAnswer(entry.question, request);
    } catch (error) {
      if (error instanceof QuestionAnswerValidationError) {
        throw new QuestionBrokerError(
          "AGENT_QUESTION_INVALID_ANSWER",
          400,
          error.message,
        );
      }
      throw error;
    }

    entry.state = "resolved";
    entry.resolvedRequest = {
      clientRequestId: request.clientRequestId,
      fingerprint,
    };
    entry.signal.removeEventListener("abort", entry.onAbort);
    entry.resolve(result);
    return { invocationId: entry.invocationId, status: "accepted" };
  }

  clearRun(runId: string): void {
    for (const [invocationId, entry] of this.#entries) {
      if (entry.runId !== runId) {
        continue;
      }
      if (entry.state === "pending") {
        entry.signal.removeEventListener("abort", entry.onAbort);
        entry.reject(new DOMException("Run ended", "AbortError"));
      }
      this.#entries.delete(invocationId);
    }
  }
}
