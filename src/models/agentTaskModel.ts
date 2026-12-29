import {
  embeddedAgentError,
  type AgentError,
  type AgentSession,
  type Result,
} from "@/models/agentContracts";
import type { AgentFetch } from "@/models/agentTransport";
import type {
  AgentTask,
  AgentTaskDetail,
  AgentTaskFilter,
  AgentTaskUpdateInput,
} from "@/models/agentTaskContracts";
import {
  createAgentTask,
  createAgentTaskSession,
  getAgentTask,
  listAgentTasks,
  updateAgentTask,
} from "@/models/agentTaskTransport";

export type AgentTaskClient = {
  listTasks: (filter: AgentTaskFilter) => Promise<Result<AgentTask[]>>;
  getTask: (taskId: string) => Promise<Result<AgentTaskDetail>>;
  createTask: (input: {
    title: string;
    goal: string;
  }) => Promise<Result<AgentTask>>;
  updateTask: (
    taskId: string,
    input: AgentTaskUpdateInput,
  ) => Promise<Result<AgentTaskDetail>>;
  createTaskSession: (
    taskId: string,
    input: { clientRequestId: string },
  ) => Promise<Result<{ task: AgentTask; session: AgentSession }>>;
};

type ApiAgentTaskClientOptions = {
  gatewayBaseUrl?: string;
  fetchImpl?: AgentFetch;
};

function modelError(
  cause: unknown,
  message: string,
): AgentError {
  return (
    embeddedAgentError(cause) ?? {
      code: "NETWORK_ERROR",
      kind: "network",
      message,
      retryable: true,
      cause,
    }
  );
}

export function createApiAgentTaskClient(
  options: ApiAgentTaskClientOptions = {},
): AgentTaskClient {
  const gatewayBaseUrl = options.gatewayBaseUrl ?? "/api/agent";
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async listTasks(filter) {
      try {
        return [
          await listAgentTasks(gatewayBaseUrl, filter, fetchImpl),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "加载任务失败")];
      }
    },
    async getTask(taskId) {
      try {
        return [await getAgentTask(gatewayBaseUrl, taskId, fetchImpl), null];
      } catch (cause) {
        return [null, modelError(cause, "加载任务详情失败")];
      }
    },
    async createTask(input) {
      try {
        const created = await createAgentTask(
          gatewayBaseUrl,
          input,
          fetchImpl,
        );
        return [created.task, null];
      } catch (cause) {
        return [null, modelError(cause, "创建任务失败")];
      }
    },
    async updateTask(taskId, input) {
      try {
        return [
          await updateAgentTask(gatewayBaseUrl, taskId, input, fetchImpl),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "更新任务失败")];
      }
    },
    async createTaskSession(taskId, input) {
      try {
        return [
          await createAgentTaskSession(
            gatewayBaseUrl,
            taskId,
            input,
            fetchImpl,
          ),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "创建任务对话失败")];
      }
    },
  };
}

function now() {
  return new Date().toISOString();
}

function fakeId() {
  return globalThis.crypto.randomUUID();
}

export function createFakeAgentTaskModel(): AgentTaskClient {
  const details = new Map<string, AgentTaskDetail>();
  const sessionsByRequestId = new Map<string, string>();
  const nowValue = now();

  const setDetail = (detail: AgentTaskDetail) => {
    details.set(detail.task.id, detail);
    return detail;
  };

  return {
    async listTasks(filter) {
      const tasks = [...details.values()]
        .map((detail) => detail.task)
        .filter((task) => {
          if (filter === "all") return true;
          if (filter === "active") {
            return (
              task.status === "open" ||
              task.status === "in_progress" ||
              task.status === "waiting_for_approval"
            );
          }
          if (filter === "closed") {
            return task.status === "cancelled" || task.status === "archived";
          }
          return task.status === filter;
        })
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      return [tasks, null];
    },
    async getTask(taskId) {
      const detail = details.get(taskId);
      if (!detail) {
        return [
          null,
          {
            code: "AGENT_TASK_NOT_FOUND",
            kind: "not_found",
            message: "任务不存在或已被删除",
            retryable: false,
          },
        ];
      }
      return [structuredClone(detail), null];
    },
    async createTask(input) {
      const timestamp = now();
      const task: AgentTask = {
        id: fakeId(),
        title: input.title.trim(),
        goal: input.goal.trim(),
        status: "open",
        source: { type: "manual" },
        planRevision: 0,
        progressSummary: "",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      setDetail({
        task,
        sessions: [],
        events: [
          {
            id: fakeId(),
            taskId: task.id,
            type: "task_created",
            payload: { title: task.title, goal: task.goal },
            createdAt: timestamp,
          },
        ],
        actions: [],
      });
      return [{ ...task }, null];
    },
    async updateTask(taskId, input) {
      const detail = details.get(taskId);
      if (!detail) {
        return [
          null,
          {
            code: "AGENT_TASK_NOT_FOUND",
            kind: "not_found",
            message: "任务不存在或已被删除",
            retryable: false,
          },
        ];
      }
      const timestamp = now();
      const task: AgentTask = {
        ...detail.task,
        ...(input.title === undefined
          ? {}
          : { title: input.title.trim() }),
        ...(input.progressSummary === undefined
          ? {}
          : { progressSummary: input.progressSummary.trim() }),
        ...(input.status === undefined ? {} : { status: input.status }),
        updatedAt: timestamp,
      };
      const updated = setDetail({ ...detail, task });
      return [structuredClone(updated), null];
    },
    async createTaskSession(taskId, input) {
      const detail = details.get(taskId);
      if (!detail) {
        return [
          null,
          {
            code: "AGENT_TASK_NOT_FOUND",
            kind: "not_found",
            message: "任务不存在或已被删除",
            retryable: false,
          },
        ];
      }
      const timestamp = now();
      const requestKey = `${taskId}:${input.clientRequestId}`;
      const existingId = sessionsByRequestId.get(requestKey);
      const existing = existingId
        ? detail.sessions.find((session) => session.id === existingId)
        : undefined;
      if (existing) {
        return [{ task: detail.task, session: existing }, null];
      }
      const session: AgentSession = {
        id: fakeId(),
        title: "新会话",
        taskId,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const task: AgentTask = {
        ...detail.task,
        primarySessionId: detail.task.primarySessionId ?? session.id,
        updatedAt: timestamp,
      };
      setDetail({
        ...detail,
        task,
        sessions: [session, ...detail.sessions],
      });
      sessionsByRequestId.set(requestKey, session.id);
      return [{ task, session }, null];
    },
  };
}

function fakeModelOptions() {
  if (
    import.meta.env.MODE === "test" ||
    import.meta.env.VITE_AGENT_SOURCE === "fake"
  ) {
    return createFakeAgentTaskModel();
  }
  return null;
}

export const agentTaskModel: AgentTaskClient =
  fakeModelOptions() ??
  createApiAgentTaskClient({
    gatewayBaseUrl: import.meta.env.VITE_AGENT_GATEWAY_BASE ?? "/api/agent",
  });
