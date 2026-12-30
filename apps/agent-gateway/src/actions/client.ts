import {
  AgentActionSchema,
  type AgentAction,
  type AgentActionDecision,
  type AgentActionKind,
  type AgentActionStatus,
} from "@craftingtable/agent-protocol";
import { z } from "zod";

const actionResponseSchema = z.object({
  data: z.object({ action: AgentActionSchema }),
});

const actionListResponseSchema = z.object({
  data: z.object({ items: z.array(AgentActionSchema) }),
});

type ErrorPayload = {
  code?: unknown;
  message?: unknown;
};

export class ActionClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ActionClientError";
    this.status = status;
    this.code = code;
  }
}

export type ActionClientOptions = {
  baseURL: string;
  token: string;
  fetchImpl?: typeof fetch;
};

export type ActionInput = {
  actionKind: AgentActionKind;
  targetId?: string;
  expectedUpdatedAt?: string;
  reason: string;
  itemKind?: "task" | "event";
  title?: string;
  description?: string;
  categoryId?: string;
  startAt?: string;
  endAt?: string;
  date?: string;
  timezone?: string;
  parentId?: string;
  content?: string;
};

export type ProposeActionInput = {
  sessionId: string;
  runId?: string;
  taskId?: string;
  toolInvocationId?: string;
  idempotencyKey: string;
  input: ActionInput;
};

export type ActionListInput = {
  taskId?: string;
  sessionId?: string;
  status?: AgentActionStatus;
  limit?: number;
};

export class ActionClient {
  private readonly baseURL: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ActionClientOptions) {
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async propose(input: ProposeActionInput): Promise<AgentAction> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/action/propose",
      input,
    );
    return actionResponseSchema.parse(payload).data.action;
  }

  async list(input: ActionListInput = {}): Promise<AgentAction[]> {
    const search = new URLSearchParams();
    if (input.taskId) {
      search.set("taskId", input.taskId);
    }
    if (input.sessionId) {
      search.set("sessionId", input.sessionId);
    }
    if (input.status) {
      search.set("status", input.status);
    }
    if (input.limit !== undefined) {
      search.set("limit", String(input.limit));
    }
    const suffix = search.size > 0 ? `?${search.toString()}` : "";
    const payload = await this.request<unknown>(
      "GET",
      `/internal/agent/action/list${suffix}`,
    );
    return actionListResponseSchema.parse(payload).data.items;
  }

  async get(actionId: string): Promise<AgentAction> {
    const payload = await this.request<unknown>(
      "GET",
      `/internal/agent/action/get?actionId=${encodeURIComponent(actionId)}`,
    );
    return actionResponseSchema.parse(payload).data.action;
  }

  async decide(
    actionId: string,
    decision: AgentActionDecision,
  ): Promise<AgentAction> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/action/decide",
      { actionId, decision },
    );
    return actionResponseSchema.parse(payload).data.action;
  }

  async undo(actionId: string): Promise<AgentAction> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/action/undo",
      { actionId },
    );
    return actionResponseSchema.parse(payload).data.action;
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
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ActionClientError(
        response.status,
        "AGENT_ACTION_INVALID_RESPONSE",
        "Action service returned invalid JSON",
      );
    }
    if (!response.ok) {
      const error =
        payload && typeof payload === "object"
          ? (payload as { error?: ErrorPayload }).error
          : undefined;
      throw new ActionClientError(
        response.status,
        typeof error?.code === "string"
          ? error.code
          : "AGENT_ACTION_REQUEST_FAILED",
        typeof error?.message === "string"
          ? error.message
          : "Action service request failed",
      );
    }
    return payload as T;
  }
}
