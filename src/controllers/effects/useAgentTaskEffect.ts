import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { useAgentStore } from "@/controllers/stores/agentStore";
import { useAgentTaskStore } from "@/controllers/stores/agentTaskStore";
import type { AgentError, Result } from "@/models/agentContracts";
import type {
  AgentTask,
  AgentTaskCreateFromSourceInput,
  AgentTaskDetail,
  AgentTaskFilter,
  AgentTaskUpdateInput,
} from "@/models/agentTaskContracts";
import { agentTaskModel as defaultAgentTaskModel } from "@/models/agentTaskModel";
import type { AgentTaskClient } from "@/models/agentTaskModel";

type Notifier = {
  success: (message: string) => void;
};

const defaultNotifier: Notifier = {
  success: (message) => toast.success(message),
};

function createId() {
  return globalThis.crypto.randomUUID();
}

function internalError(message: string, cause?: unknown): AgentError {
  return {
    code: "INTERNAL_ERROR",
    kind: "unknown",
    message,
    retryable: true,
    cause,
  };
}

export function createAgentTaskEffect(
  model: AgentTaskClient,
  notifier: Notifier = defaultNotifier,
) {
  let tasksLoaded = false;
  let tasksPromise: Promise<Result<AgentTask[]>> | null = null;
  let listGeneration = 0;

  const reportFailure = (error: AgentError) => {
    useAgentTaskStore.getState().setError(error);
  };

  const loadTasks = async (
    _filter: AgentTaskFilter = useAgentTaskStore.getState().filter,
    options: { force?: boolean } = {},
  ) => {
    if (tasksLoaded && !options.force) {
      return [useAgentTaskStore.getState().tasks, null] as const;
    }
    if (tasksPromise && !options.force) {
      return tasksPromise;
    }
    const generation = ++listGeneration;
    useAgentTaskStore.getState().setListPhase("loading");
    const request = model.listTasks("all");
    tasksPromise = request;
    try {
      const [tasks, error] = await request;
      if (generation !== listGeneration) {
        return [tasks, error] as const;
      }
      if (error) {
        reportFailure(error);
        useAgentTaskStore.getState().setListPhase("error");
        return [null, error] as const;
      }
      useAgentTaskStore.getState().setTasks(tasks);
      useAgentTaskStore.getState().setListPhase("ready");
      useAgentTaskStore.getState().setError(null);
      tasksLoaded = true;
      return [tasks, null] as const;
    } catch (cause) {
      const error = internalError("加载任务失败", cause);
      reportFailure(error);
      useAgentTaskStore.getState().setListPhase("error");
      return [null, error] as const;
    } finally {
      if (tasksPromise === request) {
        tasksPromise = null;
      }
    }
  };

  const loadTask = async (
    taskId: string,
    options: { force?: boolean } = {},
  ) => {
    const existing = useAgentTaskStore.getState().detailsById[taskId];
    if (existing && !options.force) {
      return [existing, null] as const;
    }
    useAgentTaskStore.getState().setDetailPhase(taskId, "loading");
    try {
      const [detail, error] = await model.getTask(taskId);
      if (error) {
        reportFailure(error);
        useAgentTaskStore.getState().setDetailPhase(taskId, "error");
        return [null, error] as const;
      }
      useAgentTaskStore.getState().upsertDetail(detail);
      useAgentTaskStore.getState().setDetailPhase(taskId, "ready");
      useAgentTaskStore.getState().setError(null);
      return [detail, null] as const;
    } catch (cause) {
      const error = internalError("加载任务详情失败", cause);
      reportFailure(error);
      useAgentTaskStore.getState().setDetailPhase(taskId, "error");
      return [null, error] as const;
    }
  };

  const createTask = async (input: { title: string; goal: string }) => {
    try {
      const [task, error] = await model.createTask(input);
      if (error) {
        reportFailure(error);
        return [null, error] as const;
      }
      useAgentTaskStore.getState().upsertTask(task);
      useAgentTaskStore.getState().setError(null);
      notifier.success("已创建任务");
      return [task, null] as const;
    } catch (cause) {
      const error = internalError("创建任务失败", cause);
      reportFailure(error);
      return [null, error] as const;
    }
  };

  const createTaskFromSource = async (
    input: AgentTaskCreateFromSourceInput,
  ) => {
    try {
      const [created, error] = await model.createTaskFromSource(input);
      if (error) {
        reportFailure(error);
        return [null, error] as const;
      }
      useAgentTaskStore.getState().upsertTask(created.task);
      useAgentStore.getState().upsertSession(created.session);
      useAgentTaskStore.getState().setError(null);
      notifier.success("已创建任务");
      return [created, null] as const;
    } catch (cause) {
      const error = internalError("创建任务失败", cause);
      reportFailure(error);
      return [null, error] as const;
    }
  };

  const updateTask = async (
    taskId: string,
    input: AgentTaskUpdateInput,
  ): Promise<readonly [AgentTaskDetail | null, AgentError | null]> => {
    try {
      const [detail, error] = await model.updateTask(taskId, input);
      if (error) {
        reportFailure(error);
        return [null, error] as const;
      }
      useAgentTaskStore.getState().upsertDetail(detail);
      useAgentTaskStore.getState().setError(null);
      return [detail, null] as const;
    } catch (cause) {
      const error = internalError("更新任务失败", cause);
      reportFailure(error);
      return [null, error] as const;
    }
  };

  const createTaskSession = async (taskId: string) => {
    try {
      const [created, error] = await model.createTaskSession(taskId, {
        clientRequestId: createId(),
      });
      if (error) {
        reportFailure(error);
        return [null, error] as const;
      }
      useAgentTaskStore.getState().upsertTask(created.task);
      useAgentStore.getState().upsertSession(created.session);
      useAgentTaskStore.getState().setError(null);
      return [created, null] as const;
    } catch (cause) {
      const error = internalError("创建任务对话失败", cause);
      reportFailure(error);
      return [null, error] as const;
    }
  };

  return {
    loadTasks,
    loadTask,
    createTask,
    createTaskFromSource,
    updateTask,
    createTaskSession,
  };
}

const effectsByModel = new WeakMap<
  AgentTaskClient,
  ReturnType<typeof createAgentTaskEffect>
>();

function getAgentTaskEffect(model: AgentTaskClient) {
  const existing = effectsByModel.get(model);
  if (existing) {
    return existing;
  }
  const effect = createAgentTaskEffect(model);
  effectsByModel.set(model, effect);
  return effect;
}

export function useAgentTaskEffect(
  model: AgentTaskClient = defaultAgentTaskModel,
) {
  const effect = useMemo(() => getAgentTaskEffect(model), [model]);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (loadedRef.current) {
      return;
    }
    loadedRef.current = true;
    void effect.loadTasks();
  }, [effect]);

  return effect;
}
