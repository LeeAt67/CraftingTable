import { z } from "zod";
import {
  agentErrorSchema,
  type AgentError,
  type AgentRunStatus,
  type AgentSession,
  type AgentSessionDetail,
} from "@/models/agentContracts";
import type { AnswerAgentQuestionRequest } from "@/models/agentQuestion";
import type { GenerativeUiSubmissionRequest } from "@craftingtable/agent-protocol";

export type AgentFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

type Envelope<T> = { data: T } | { error: AgentError };

const errorResponseSchema = z.object({
  error: agentErrorSchema,
});

const fallbackRequestError: AgentError = {
  code: "AGENT_INTERNAL_FAILED",
  kind: "server",
  message: "Agent 服务请求失败",
  retryable: true,
};

export function agentRequestError(agentError: AgentError) {
  const error = new Error(agentError.message) as Error & {
    agentError: AgentError;
  };
  error.agentError = agentError;
  return error;
}

async function responseError(
  response: Response,
  fallback: AgentError = fallbackRequestError,
) {
  try {
    const parsed = errorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      return parsed.data.error;
    }
  } catch {
    // 非 JSON 错误响应继续使用稳定的兜底文案。
  }
  return fallback;
}

async function readAgentEnvelope<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw agentRequestError(await responseError(response));
  }
  const body = (await response.json()) as Envelope<T>;
  if ("error" in body) {
    throw agentRequestError(body.error);
  }
  return body.data;
}

async function postJSON<T>(
  url: string,
  body: unknown,
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return readAgentEnvelope<T>(response);
}

export async function createAgentSession(
  gatewayBaseUrl: string,
  clientRequestId: string,
  fetchImpl: AgentFetch,
  taskId?: string,
) {
  return postJSON<{ session: AgentSession }>(
    `${gatewayBaseUrl}/session/create`,
    { clientRequestId, ...(taskId ? { taskId } : {}) },
    fetchImpl,
  );
}

export async function listAgentSessions(
  gatewayBaseUrl: string,
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(`${gatewayBaseUrl}/session/list`);
  return readAgentEnvelope<AgentSession[]>(response);
}

export async function getAgentSession(
  gatewayBaseUrl: string,
  sessionId: string,
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(
    `${gatewayBaseUrl}/session/get?sessionId=${encodeURIComponent(sessionId)}`,
  );
  return readAgentEnvelope<AgentSessionDetail>(response);
}

export async function cancelAgentRun(input: {
  gatewayBaseUrl: string;
  sessionId: string;
  runId?: string;
  fetchImpl: AgentFetch;
}) {
  return postJSON<{ runId: string; status: AgentRunStatus }>(
    `${input.gatewayBaseUrl}/run/cancel`,
    {
      sessionId: input.sessionId,
      ...(input.runId ? { runId: input.runId } : {}),
    },
    input.fetchImpl,
  );
}

export async function answerAgentQuestion(input: {
  gatewayBaseUrl: string;
  request: AnswerAgentQuestionRequest;
  fetchImpl: AgentFetch;
}) {
  return postJSON<{ invocationId: string; status: "accepted" }>(
    `${input.gatewayBaseUrl}/question/answer`,
    input.request,
    input.fetchImpl,
  );
}

export async function submitAgentGenerativeUi(input: {
  gatewayBaseUrl: string;
  request: GenerativeUiSubmissionRequest;
  fetchImpl: AgentFetch;
}) {
  return postJSON<{ invocationId: string; status: "accepted" }>(
    `${input.gatewayBaseUrl}/ui/submit`,
    input.request,
    input.fetchImpl,
  );
}
