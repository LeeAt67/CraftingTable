import {
  embeddedAgentError,
  type AgentError,
  type AgentSession,
  type Result,
} from "@/models/agentContracts";
import type { AgentFetch } from "@/models/agentTransport";
import type {
  AgentAction,
  AgentActionDecision,
  AgentActionStatus,
  AgentTask,
  AgentTaskCreateFromSourceInput,
  AgentTaskDetail,
  AgentTaskFilter,
  AgentTaskUpdateInput,
} from "@/models/agentTaskContracts";
import {
  decideAgentAction,
  createAgentTask,
  createAgentTaskFromSource,
  createAgentTaskSession,
  getAgentTask,
  listAgentActions,
  listAgentTasks,
  undoAgentAction,
  updateAgentTask,
} from "@/models/agentTaskTransport";

export type AgentTaskClient = {
  listTasks: (filter: AgentTaskFilter) => Promise<Result<AgentTask[]>>;
  getTask: (taskId: string) => Promise<Result<AgentTaskDetail>>;
  createTask: (input: {
    title: string;
    goal: string;
  }) => Promise<Result<AgentTask>>;
  createTaskFromSource: (
    input: AgentTaskCreateFromSourceInput,
  ) => Promise<Result<{ task: AgentTask; session: AgentSession }>>;
  updateTask: (
    taskId: string,
    input: AgentTaskUpdateInput,
  ) => Promise<Result<AgentTaskDetail>>;
  createTaskSession: (
    taskId: string,
    input: { clientRequestId: string },
  ) => Promise<Result<{ task: AgentTask; session: AgentSession }>>;
  listActions: (filter?: {
    taskId?: string;
    sessionId?: string;
    status?: AgentActionStatus;
    limit?: number;
  }) => Promise<Result<AgentAction[]>>;
  decideAction: (
    actionId: string,
    decision: AgentActionDecision,
  ) => Promise<Result<AgentAction>>;
  undoAction: (actionId: string) => Promise<Result<AgentAction>>;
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
    async createTaskFromSource(input) {
      try {
        return [
          await createAgentTaskFromSource(
            gatewayBaseUrl,
            input,
            fetchImpl,
          ),
          null,
        ];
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
    async listActions(filter = {}) {
      try {
        return [await listAgentActions(gatewayBaseUrl, filter, fetchImpl), null];
      } catch (cause) {
        return [null, modelError(cause, "加载动作列表失败")];
      }
    },
    async decideAction(actionId, decision) {
      try {
        return [
          await decideAgentAction(
            gatewayBaseUrl,
            actionId,
            decision,
            fetchImpl,
          ),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "提交动作审批失败")];
      }
    },
    async undoAction(actionId) {
      try {
        return [
          await undoAgentAction(gatewayBaseUrl, actionId, fetchImpl),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "撤销动作失败")];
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
  const sourceRequests = new Map<
    string,
    {
      inputKey: string;
      taskId: string;
      sessionId: string;
    }
  >();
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
    async createTaskFromSource(input) {
      const instruction = input.instruction?.trim() ?? "";
      const requestKey = input.clientRequestId?.trim();
      const inputKey = JSON.stringify(input);
      const existing = requestKey ? sourceRequests.get(requestKey) : undefined;
      if (existing) {
        if (existing.inputKey !== inputKey) {
          return [
            null,
            {
              code: "AGENT_REQUEST_ID_CONFLICT",
              kind: "conflict",
              message: "相同请求标识对应了不同请求内容",
              retryable: false,
            },
          ];
        }
        const detail = details.get(existing.taskId);
        const session = detail?.sessions.find(
          (candidate) => candidate.id === existing.sessionId,
        );
        if (detail && session) {
          return [
            { task: { ...detail.task }, session: { ...session } },
            null,
          ];
        }
      }

      const timestamp = now();
      const taskId = fakeId();
      const session: AgentSession = {
        id: fakeId(),
        title: "新会话",
        taskId,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const fallbackTitle =
        input.source.type === "today_item" ? "今日事项" : "文档任务";
      const goal = instruction || `处理：${fallbackTitle}`;
      const task: AgentTask = {
        id: taskId,
        title: fallbackTitle,
        goal,
        status: "open",
        source:
          input.source.type === "today_item"
            ? {
                type: "today_item",
                id: input.source.id,
                version: timestamp,
                label: fallbackTitle,
                excerpt: "",
                snapshot: {
                  type: "today_item",
                  id: input.source.id,
                  title: fallbackTitle,
                  status: "planned",
                  date: input.source.date,
                  timezone: input.source.timezone,
                  description: "",
                  descriptionTruncated: false,
                  updatedAt: timestamp,
                },
              }
            : {
                type: "doc",
                id: input.source.id,
                version: timestamp,
                label: fallbackTitle,
                excerpt: input.source.selection?.text ?? "",
                snapshot: {
                  type: "doc",
                  id: input.source.id,
                  title: fallbackTitle,
                  updatedAt: timestamp,
                  hasSelection: Boolean(input.source.selection?.text.trim()),
                  selectedText: input.source.selection?.text ?? "",
                  excerpt: input.source.selection?.text ?? "",
                  truncated: false,
                },
              },
        primarySessionId: session.id,
        planRevision: 0,
        progressSummary: "",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      setDetail({
        task,
        sessions: [session],
        events: [
          {
            id: fakeId(),
            taskId: task.id,
            type: "task_created",
            payload: {
              title: task.title,
              goal: task.goal,
              sourceType: task.source.type,
              sourceId: task.source.id,
            },
            createdAt: timestamp,
          },
        ],
        actions: [],
      });
      if (requestKey) {
        sourceRequests.set(requestKey, {
          inputKey,
          taskId: task.id,
          sessionId: session.id,
        });
      }
      return [{ task: { ...task }, session: { ...session } }, null];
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
    async listActions(filter = {}) {
      const items = [...details.values()]
        .flatMap((detail) => detail.actions)
        .filter((action) => {
          if (filter.taskId && action.taskId !== filter.taskId) {
            return false;
          }
          if (filter.sessionId && action.sessionId !== filter.sessionId) {
            return false;
          }
          if (filter.status && action.status !== filter.status) {
            return false;
          }
          return true;
        })
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      return [structuredClone(items.slice(0, filter.limit ?? 100)), null];
    },
    async decideAction(actionId, decision) {
      const entry = [...details.values()]
        .map((detail) => ({
          detail,
          action: detail.actions.find((action) => action.id === actionId),
        }))
        .find((candidate) => candidate.action !== undefined);
      if (!entry?.action) {
        return [
          null,
          {
            code: "AGENT_ACTION_NOT_FOUND",
            kind: "not_found",
            message: "动作不存在",
            retryable: false,
          },
        ];
      }
      if (entry.action.status !== "pending") {
        return [structuredClone(entry.action), null];
      }
      const timestamp = now();
      const nextStatus = decision === "approve" ? "executed" : "rejected";
      const updated: AgentAction = {
        ...entry.action,
        status: nextStatus,
        decidedAt: timestamp,
        updatedAt: timestamp,
        ...(nextStatus === "executed"
          ? {
              executedAt: timestamp,
              result: {
                targetType: entry.action.targetType ?? "today_item",
                targetId: entry.action.targetId ?? "fake-target",
                version: timestamp,
                summary:
                  decision === "approve" ? "已完成动作（模拟）" : "",
              },
              undo: entry.action.targetId
                ? {
                    undoable: true,
                    targetType: entry.action.targetType ?? "today_item",
                    targetId: entry.action.targetId,
                    version: timestamp,
                  }
                : undefined,
            }
          : {}),
      };
      const actions = entry.detail.actions.map((action) =>
        action.id === actionId ? updated : action,
      );
      setDetail({ ...entry.detail, actions });
      return [structuredClone(updated), null];
    },
    async undoAction(actionId) {
      const entry = [...details.values()]
        .map((detail) => ({
          detail,
          action: detail.actions.find((action) => action.id === actionId),
        }))
        .find((candidate) => candidate.action !== undefined);
      if (!entry?.action) {
        return [
          null,
          {
            code: "AGENT_ACTION_NOT_FOUND",
            kind: "not_found",
            message: "动作不存在",
            retryable: false,
          },
        ];
      }
      if (entry.action.status === "undone") {
        return [structuredClone(entry.action), null];
      }
      if (entry.action.status !== "executed") {
        return [
          null,
          {
            code: "AGENT_ACTION_NOT_UNDOABLE",
            kind: "conflict",
            message: "动作无法撤销",
            retryable: false,
          },
        ];
      }
      const timestamp = now();
      const updated: AgentAction = {
        ...entry.action,
        status: "undone",
        undoneAt: timestamp,
        updatedAt: timestamp,
        undoResult: {
          targetType:
            entry.action.undo?.targetType ??
            entry.action.targetType ??
            "today_item",
          targetId:
            entry.action.undo?.targetId ??
            entry.action.targetId ??
            "fake-target",
          version: timestamp,
          summary: "已撤销动作（模拟）",
        },
      };
      const actions = entry.detail.actions.map((action) =>
        action.id === actionId ? updated : action,
      );
      setDetail({ ...entry.detail, actions });
      return [structuredClone(updated), null];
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
