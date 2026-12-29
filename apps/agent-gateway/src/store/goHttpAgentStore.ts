import type {
  AgentSession,
  SessionDetail,
} from "@craftingtable/agent-protocol";
import type {
  AgentStore,
  AgentToolResult,
  CompleteModelStepInput,
  CompleteRunInput,
  CompleteToolInvocationInput,
  CreateRunInput,
  CreateRunResult,
  ModelStepRecord,
  StartModelStepInput,
  StartToolInvocationInput,
  UpdateAssistantPartsInput,
} from "@craftingtable/agent";
import type { AgentPlanStore, SaveAgentPlanInput } from "./planStore";

type ErrorPayload = {
  code: string;
  kind: string;
  message: string;
  retryable: boolean;
  requestId?: string;
};

export class GoHttpAgentStoreError extends Error {
  readonly code: string;
  readonly kind: string;
  readonly retryable: boolean;
  readonly requestId?: string;
  readonly status: number;

  constructor(status: number, payload: ErrorPayload) {
    super(payload.message);
    this.name = "GoHttpAgentStoreError";
    this.status = status;
    this.code = payload.code;
    this.kind = payload.kind;
    this.retryable = payload.retryable;
    this.requestId = payload.requestId;
  }
}

export type GoHttpAgentStoreOptions = {
  baseURL: string;
  token: string;
  fetch?: typeof fetch;
};

export class GoHttpAgentStore implements AgentStore, AgentPlanStore {
  private readonly baseURL: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly toolStepIds = new Map<string, string>();

  constructor(options: GoHttpAgentStoreOptions) {
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async createSession(input: { clientRequestId: string; taskId?: string }) {
    return this.command<{ session: AgentSession }>(
      "/internal/agent/session/create",
      input,
    );
  }

  listSessions(): Promise<AgentSession[]> {
    return this.query<AgentSession[]>("/internal/agent/session/list");
  }

  getSession(input: { sessionId: string }): Promise<SessionDetail> {
    return this.query<SessionDetail>(
      `/internal/agent/session/get?sessionId=${encodeURIComponent(input.sessionId)}`,
    );
  }

  createRun(input: CreateRunInput): Promise<CreateRunResult> {
    if (input.retryAssistantMessageId) {
      return this.command<CreateRunResult>("/internal/agent/run/retry", {
        sessionId: input.sessionId,
        clientRequestId: input.clientRequestId,
        assistantMessageId: input.retryAssistantMessageId,
      });
    }
    return this.command<CreateRunResult>(
      "/internal/agent/run/create",
      input,
    );
  }

  startModelStep(input: StartModelStepInput): Promise<ModelStepRecord> {
    return this.command<ModelStepRecord>(
      "/internal/agent/model-step/create",
      input,
    );
  }

  completeModelStep(input: CompleteModelStepInput): Promise<void> {
    return this.command<void>(
      "/internal/agent/model-step/complete",
      input,
    );
  }

  async startToolInvocation(input: StartToolInvocationInput): Promise<void> {
    const { stepId, ...request } = input;
    const created = await this.command<{ stepId?: string }>(
      "/internal/agent/tool-call/create",
      { ...request, parentStepId: stepId },
    );
    if (created?.stepId) {
      this.toolStepIds.set(
        toolInvocationKey(input.runId, input.providerCallId),
        created.stepId,
      );
    }
  }

  async completeToolInvocation(
    input: CompleteToolInvocationInput,
  ): Promise<void> {
    const key = toolInvocationKey(input.runId, input.providerCallId);
    const stepId = this.toolStepIds.get(key) ?? input.stepId;
    try {
      await this.command<void>(
        "/internal/agent/tool-call/complete",
        { ...input, stepId },
      );
    } finally {
      this.toolStepIds.delete(key);
    }
  }

  updateAssistantParts(input: UpdateAssistantPartsInput): Promise<void> {
    return this.command<void>("/internal/agent/run/update-parts", input);
  }

  savePlan(input: SaveAgentPlanInput): Promise<void> {
    return this.command<void>("/internal/agent/plan/save", input);
  }

  completeRun(input: CompleteRunInput): Promise<void> {
    return this.command<void>("/internal/agent/run/complete", input);
  }

  async recoverInterrupted(): Promise<number> {
    const result = await this.command<{ recovered: number }>(
      "/internal/agent/run/recover-interrupted",
      {},
    );
    return result.recovered;
  }

  private query<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  private command<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.fetchImpl(`${this.baseURL}${path}`, {
      method,
      headers: {
        "X-CraftingTable-Internal-Token": this.token,
        ...(body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) {
      return undefined as T;
    }
    const payload = await response.json();
    if (!response.ok) {
      const error = payload?.error;
      throw new GoHttpAgentStoreError(response.status, {
        code:
          typeof error?.code === "string"
            ? error.code
            : "AGENT_STORE_REQUEST_FAILED",
        kind:
          typeof error?.kind === "string"
            ? error.kind
            : "server",
        message:
          typeof error?.message === "string"
            ? error.message
            : "Agent persistence request failed",
        retryable:
          typeof error?.retryable === "boolean" ? error.retryable : false,
        requestId:
          typeof error?.requestId === "string"
            ? error.requestId
            : undefined,
      });
    }
    return payload.data as T;
  }
}

function toolInvocationKey(runId: string, providerCallId: string): string {
  return `${runId}:${providerCallId}`;
}
