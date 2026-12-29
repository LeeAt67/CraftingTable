import { z } from "zod";
import {
  agentErrorSchema,
  type AgentError,
  type AgentSession,
} from "@/models/agentContracts";
import { agentRequestError, type AgentFetch } from "@/models/agentTransport";
import type {
  AgentTask,
  AgentTaskCreateFromSourceInput,
  AgentTaskDetail,
  AgentTaskFilter,
  AgentTaskUpdateInput,
} from "@/models/agentTaskContracts";

type Envelope<T> = { data: T } | { error: AgentError };

const errorResponseSchema = z.object({
  error: agentErrorSchema,
});

const fallbackError: AgentError = {
  code: "AGENT_TASK_INVALID",
  kind: "server",
  message: "任务服务请求失败",
  retryable: true,
};

async function responseError(response: Response): Promise<AgentError> {
  try {
    const parsed = errorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      return parsed.data.error;
    }
  } catch {
    // 非 JSON 错误响应使用稳定的兜底文案。
  }
  return fallbackError;
}

async function readEnvelope<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw agentRequestError(await responseError(response));
  }
  const body = (await response.json()) as Envelope<T>;
  if ("error" in body) {
    throw agentRequestError(body.error);
  }
  return body.data;
}

function statusQuery(filter: AgentTaskFilter): string | undefined {
  switch (filter) {
    case "active":
    case "closed":
    case "all":
      return undefined;
    case "waiting_for_approval":
      return "waiting_for_approval";
    case "completed":
      return "completed";
  }
}

export async function listAgentTasks(
  gatewayBaseUrl: string,
  filter: AgentTaskFilter,
  fetchImpl: AgentFetch,
) {
  const status = statusQuery(filter);
  const search = new URLSearchParams();
  if (status) {
    search.set("status", status);
  }
  const suffix = search.size > 0 ? `?${search.toString()}` : "";
  const response = await fetchImpl(`${gatewayBaseUrl}/tasks${suffix}`);
  const data = await readEnvelope<{ items: AgentTask[] }>(response);
  return data.items;
}

export async function createAgentTask(
  gatewayBaseUrl: string,
  input: { title: string; goal: string },
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(`${gatewayBaseUrl}/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return readEnvelope<{ task: AgentTask }>(response);
}

export async function createAgentTaskFromSource(
  gatewayBaseUrl: string,
  input: AgentTaskCreateFromSourceInput,
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(`${gatewayBaseUrl}/tasks/from-source`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return readEnvelope<{ task: AgentTask; session: AgentSession }>(response);
}

export async function getAgentTask(
  gatewayBaseUrl: string,
  taskId: string,
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(
    `${gatewayBaseUrl}/tasks/${encodeURIComponent(taskId)}`,
  );
  return readEnvelope<AgentTaskDetail>(response);
}

export async function updateAgentTask(
  gatewayBaseUrl: string,
  taskId: string,
  input: AgentTaskUpdateInput,
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(
    `${gatewayBaseUrl}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return readEnvelope<AgentTaskDetail>(response);
}

export async function createAgentTaskSession(
  gatewayBaseUrl: string,
  taskId: string,
  input: { clientRequestId: string },
  fetchImpl: AgentFetch,
) {
  const response = await fetchImpl(
    `${gatewayBaseUrl}/tasks/${encodeURIComponent(taskId)}/sessions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return readEnvelope<{ task: AgentTask; session: AgentSession }>(response);
}
