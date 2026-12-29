import {
  AgentSessionSchema,
  AgentTaskDetailSchema,
  AgentTaskSchema,
  type AgentSession,
  type AgentTask,
  type AgentTaskDetail,
} from "@craftingtable/agent-protocol";
import { z } from "zod";

const taskResponseSchema = z.object({
  data: z.object({ task: AgentTaskSchema }),
});

const taskListResponseSchema = z.object({
  data: z.object({ items: z.array(AgentTaskSchema) }),
});

const taskDetailResponseSchema = z.object({
  data: AgentTaskDetailSchema,
});

const taskSessionResponseSchema = z.object({
  data: z.object({
    task: AgentTaskSchema,
    session: AgentSessionSchema,
  }),
});

type ErrorPayload = {
  code?: unknown;
  message?: unknown;
};

export class TaskClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "TaskClientError";
    this.status = status;
    this.code = code;
  }
}

export type TaskClientOptions = {
  baseURL: string;
  token: string;
  fetchImpl?: typeof fetch;
};

export type TaskListInput = {
  status?: AgentTask["status"];
  limit?: number;
};

export type TaskUpdateInput = {
  title?: string;
  progressSummary?: string;
  status?: "open" | "completed" | "cancelled" | "archived";
};

export type TaskSourceSelection = {
  text: string;
};

export type TaskSourceInput =
  | {
      type: "today_item";
      id: string;
      date?: string;
      timezone?: string;
    }
  | {
      type: "doc";
      id: string;
      selection?: TaskSourceSelection;
    };

export type TaskCreateFromSourceInput = {
  clientRequestId: string;
  source: TaskSourceInput;
  instruction?: string;
};

export class TaskClient {
  private readonly baseURL: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: TaskClientOptions) {
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async list(input: TaskListInput = {}): Promise<AgentTask[]> {
    const search = new URLSearchParams();
    if (input.status) {
      search.set("status", input.status);
    }
    if (input.limit !== undefined) {
      search.set("limit", String(input.limit));
    }
    const suffix = search.size > 0 ? `?${search.toString()}` : "";
    const payload = await this.request<unknown>(
      "GET",
      `/internal/agent/task/list${suffix}`,
    );
    return taskListResponseSchema.parse(payload).data.items;
  }

  async create(input: { title: string; goal: string }): Promise<AgentTask> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/task/create",
      input,
    );
    return taskResponseSchema.parse(payload).data.task;
  }

  async createFromSource(
    input: TaskCreateFromSourceInput,
  ): Promise<{ task: AgentTask; session: AgentSession }> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/task/create-from-source",
      input,
    );
    return taskSessionResponseSchema.parse(payload).data;
  }

  async get(taskId: string): Promise<AgentTaskDetail> {
    const payload = await this.request<unknown>(
      "GET",
      `/internal/agent/task/get?taskId=${encodeURIComponent(taskId)}`,
    );
    return taskDetailResponseSchema.parse(payload).data;
  }

  async update(
    taskId: string,
    input: TaskUpdateInput,
  ): Promise<AgentTask> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/task/update",
      { taskId, ...input },
    );
    return taskResponseSchema.parse(payload).data.task;
  }

  async createSession(
    taskId: string,
    input: { clientRequestId: string },
  ): Promise<{ task: AgentTask; session: AgentSession }> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/task/session/create",
      { taskId, clientRequestId: input.clientRequestId },
    );
    return taskSessionResponseSchema.parse(payload).data;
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
      throw new TaskClientError(
        response.status,
        "AGENT_TASK_INVALID_RESPONSE",
        "Task service returned invalid JSON",
      );
    }
    if (!response.ok) {
      const error =
        payload && typeof payload === "object"
          ? (payload as { error?: ErrorPayload }).error
          : undefined;
      throw new TaskClientError(
        response.status,
        typeof error?.code === "string"
          ? error.code
          : "AGENT_TASK_REQUEST_FAILED",
        typeof error?.message === "string"
          ? error.message
          : "Task service request failed",
      );
    }
    return payload as T;
  }
}
