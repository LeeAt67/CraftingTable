import { z } from "zod";

export const MEMORY_KINDS = [
  "preference",
  "fact",
  "profile",
  "behavior",
  "experience",
] as const;

export type MemoryKind = (typeof MEMORY_KINDS)[number];

const agentMemorySchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  kind: z.enum(MEMORY_KINDS),
  key: z.string().optional(),
  content: z.string(),
  contentHash: z.string().min(1),
  sourceRunId: z.string().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type AgentMemory = z.infer<typeof agentMemorySchema>;

const memoryWriteResponseSchema = z.object({
  data: agentMemorySchema,
});

const memoryListResponseSchema = z.object({
  data: z.object({
    items: z.array(agentMemorySchema),
  }),
});

type ErrorPayload = {
  code?: unknown;
  message?: unknown;
};

export class MemoryClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "MemoryClientError";
    this.status = status;
    this.code = code;
  }
}

export type MemoryClientOptions = {
  baseURL: string;
  token: string;
  fetchImpl?: typeof fetch;
};

export class MemoryClient {
  private readonly baseURL: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: MemoryClientOptions) {
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async write(input: {
    sessionId: string;
    runId: string;
    kind: MemoryKind;
    content: string;
    key?: string;
  }): Promise<AgentMemory> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/memory/write",
      {
        sessionId: input.sessionId,
        runId: input.runId,
        kind: input.kind,
        content: input.content,
        ...(input.key === undefined ? {} : { key: input.key }),
      },
    );
    return memoryWriteResponseSchema.parse(payload).data;
  }

  async search(input: {
    sessionId: string;
    query: string;
    kind?: MemoryKind;
    limit?: number;
  }): Promise<AgentMemory[]> {
    const payload = await this.request<unknown>(
      "POST",
      "/internal/agent/memory/search",
      {
        sessionId: input.sessionId,
        query: input.query,
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      },
    );
    return memoryListResponseSchema.parse(payload).data.items;
  }

  async delete(input: {
    sessionId: string;
    id: string;
  }): Promise<void> {
    await this.request<void>(
      "POST",
      "/internal/agent/memory/delete",
      input,
    );
  }

  async list(input: {
    sessionId: string;
    limit?: number;
  }): Promise<AgentMemory[]> {
    const search = new URLSearchParams({ sessionId: input.sessionId });
    if (input.limit !== undefined) {
      search.set("limit", String(input.limit));
    }
    const payload = await this.request<unknown>(
      "GET",
      `/internal/agent/memory/list?${search.toString()}`,
    );
    return memoryListResponseSchema.parse(payload).data.items;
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
      throw new MemoryClientError(
        response.status,
        "AGENT_MEMORY_INVALID_RESPONSE",
        "Memory service returned invalid JSON",
      );
    }
    if (!response.ok) {
      const error =
        payload && typeof payload === "object"
          ? (payload as { error?: ErrorPayload }).error
          : undefined;
      const code =
        typeof error?.code === "string"
          ? error.code
          : "AGENT_MEMORY_REQUEST_FAILED";
      const message =
        typeof error?.message === "string"
          ? error.message
          : "Memory service request failed";
      throw new MemoryClientError(response.status, code, message);
    }
    return payload as T;
  }
}
