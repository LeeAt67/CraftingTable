import {
  GenerativeUiValidationError,
  normalizeGenerativeUiSubmission,
  type GenerativeUiInput,
  type GenerativeUiSubmissionRequest,
  type GenerativeUiToolResult,
} from "@craftingtable/agent-protocol";

type RegisterUiInput = {
  sessionId: string;
  runId: string;
  invocationId: string;
  providerCallId: string;
  input: GenerativeUiInput;
};

type ResolvedRequest = {
  clientRequestId: string;
  fingerprint: string;
};

type Entry = RegisterUiInput & {
  state: "pending" | "resolved";
  resolve: (result: GenerativeUiToolResult) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  onAbort: () => void;
  resolvedRequest?: ResolvedRequest;
};

export class UiBrokerError extends Error {
  constructor(
    readonly code:
      | "AGENT_UI_NOT_FOUND"
      | "AGENT_UI_ALREADY_SUBMITTED"
      | "AGENT_UI_INVALID_VALUES",
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "UiBrokerError";
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function requestFingerprint(
  request: GenerativeUiSubmissionRequest,
  result: GenerativeUiToolResult,
): string {
  return JSON.stringify(
    canonicalize({
      action: request.action,
      result,
    }),
  );
}

export class UiBroker {
  readonly #entries = new Map<string, Entry>();

  wait(
    input: RegisterUiInput,
    signal: AbortSignal,
  ): Promise<GenerativeUiToolResult> {
    if (input.input.mode !== "form") {
      return Promise.reject(
        new Error("Only form mode can wait for a Generative UI submission"),
      );
    }
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }
    if (this.#entries.has(input.invocationId)) {
      return Promise.reject(
        new Error(`Generative UI ${input.invocationId} is already registered`),
      );
    }

    return new Promise<GenerativeUiToolResult>((resolve, reject) => {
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

  submit(request: GenerativeUiSubmissionRequest): {
    invocationId: string;
    status: "accepted";
  } {
    const entry = this.#entries.get(request.invocationId);
    if (
      !entry ||
      entry.sessionId !== request.sessionId ||
      entry.runId !== request.runId
    ) {
      throw new UiBrokerError(
        "AGENT_UI_NOT_FOUND",
        404,
        "表单不存在或已失效",
      );
    }

    let result: GenerativeUiToolResult;
    try {
      result = normalizeGenerativeUiSubmission(entry.input, request);
    } catch (error) {
      if (error instanceof GenerativeUiValidationError) {
        throw new UiBrokerError(
          "AGENT_UI_INVALID_VALUES",
          400,
          error.message,
        );
      }
      throw error;
    }
    const fingerprint = requestFingerprint(request, result);

    if (entry.state === "resolved") {
      if (
        entry.resolvedRequest?.clientRequestId === request.clientRequestId &&
        entry.resolvedRequest.fingerprint === fingerprint
      ) {
        return { invocationId: entry.invocationId, status: "accepted" };
      }
      throw new UiBrokerError(
        "AGENT_UI_ALREADY_SUBMITTED",
        409,
        "表单已经提交或跳过",
      );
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
