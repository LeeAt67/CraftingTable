import type {
  KnowledgeModel,
  KnowledgeRetrievalMode,
  KnowledgeSearchResult,
  KnowledgeStatus,
} from "./knowledgeContracts";

type Envelope<T> =
  | { data: T }
  | {
      error: {
        code: string;
        message: string;
        retryable?: boolean;
      };
    };

const baseUrl = import.meta.env.VITE_API_BASE ?? "/api/v1";

export class KnowledgeUnavailableError extends Error {
  readonly code = "KNOWLEDGE_UNAVAILABLE";

  constructor() {
    super("知识服务暂时不可用");
    this.name = "KnowledgeUnavailableError";
  }
}

export class KnowledgeRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "KnowledgeRequestError";
    this.code = code;
    this.status = status;
  }
}

async function parseEnvelope<T>(response: Response): Promise<Envelope<T> | null> {
  const text = await response.text();
  if (!text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text) as Envelope<T>;
  } catch {
    return null;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new KnowledgeUnavailableError();
  }
  const body = await parseEnvelope<T>(response);
  if (!body) {
    if (response.status >= 500 || response.ok) {
      throw new KnowledgeUnavailableError();
    }
    throw new KnowledgeRequestError(
      "INVALID_RESPONSE",
      "知识服务返回了无效响应",
      response.status,
    );
  }
  if (!response.ok || "error" in body) {
    const error = "error" in body
      ? body.error
      : { code: "KNOWLEDGE_UNAVAILABLE", message: "知识服务暂时不可用" };
    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status >= 500 ||
      error.code === "KNOWLEDGE_UNAVAILABLE"
    ) {
      throw new KnowledgeUnavailableError();
    }
    throw new KnowledgeRequestError(error.code, error.message, response.status);
  }
  return body.data;
}

export const apiKnowledgeModel: KnowledgeModel = {
  search: ({ query, mode = "hybrid", limit = 20, signal }) =>
    request<KnowledgeSearchResult>("/knowledge/search", {
      method: "POST",
      body: JSON.stringify({ query, mode, limit }),
      signal,
    }),
  status: ({ signal } = {}) =>
    request<KnowledgeStatus>("/knowledge/status", { signal }),
  sync: () =>
    request<{ accepted: number }>("/knowledge/sync", { method: "POST" }),
  retry: (input = {}) =>
    request<{ accepted: number }>("/knowledge/retry", {
      method: "POST",
      body: JSON.stringify(input),
    }),
};

export type { KnowledgeModel, KnowledgeRetrievalMode };
