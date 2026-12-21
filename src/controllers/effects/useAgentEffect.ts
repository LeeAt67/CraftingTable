import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type {
  AgentError,
  AgentSession,
  Result,
} from "@/models/agentContracts";
import { agentModel as defaultAgentModel } from "@/models/agentModel";
import type { AgentSessionClient } from "@/models/agentModel";
import type { AnswerAgentQuestionRequest } from "@/models/agentQuestion";
import type { GenerativeUiSubmissionRequest } from "@craftingtable/agent-protocol";

export type AnswerQuestionActionInput = Omit<
  AnswerAgentQuestionRequest,
  "clientRequestId"
>;

export type SubmitGenerativeUiActionInput = Omit<
  GenerativeUiSubmissionRequest,
  "clientRequestId"
>;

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

export function createAgentEffect(
  model: AgentSessionClient,
  notifier: Notifier = defaultNotifier,
) {
  let sessionsLoaded = false;
  let sessionsPromise: Promise<Result<AgentSession[]>> | null = null;
  let loadGeneration = 0;

  const reportFailure = (error: AgentError) => {
    useAgentStore.getState().setError(error);
    useAgentStore.getState().setSendPhase("error");
  };

  const loadSessions = async () => {
    if (sessionsLoaded) {
      return [useAgentStore.getState().sessions, null] as const;
    }
    if (sessionsPromise) {
      return sessionsPromise;
    }

    sessionsPromise = model.listSessions();
    try {
      const [sessions, error] = await sessionsPromise;
      if (error) {
        reportFailure(error);
        return [null, error] as const;
      }
      useAgentStore.getState().setSessions(sessions);
      sessionsLoaded = true;
      return [sessions, null] as const;
    } catch (cause) {
      const error = internalError("加载会话失败", cause);
      reportFailure(error);
      return [null, error] as const;
    } finally {
      sessionsPromise = null;
    }
  };

  const createSession = async () => {
    try {
      const result = await model.createSession({
        clientRequestId: createId(),
      });
      const [created, error] = result;
      if (error) {
        reportFailure(error);
        return result;
      }
      useAgentStore.getState().upsertSession(created.session);
      useAgentStore.getState().setActiveSession(created.session.id);
      useAgentStore.getState().setSendPhase("idle");
      useAgentStore.getState().setError(null);
      notifier.success("已创建会话");
      return result;
    } catch (cause) {
      const error = internalError("创建会话失败", cause);
      reportFailure(error);
      return [null, error] as const;
    }
  };

  const loadSession = async (
    sessionId: string,
    options: { force?: boolean } = {},
  ) => {
    const stateAtStart = useAgentStore.getState();
    const startedDuringLocalRun =
      options.force !== true &&
      (stateAtStart.liveRun?.sessionId === sessionId ||
        (stateAtStart.activeSessionId === sessionId &&
          stateAtStart.sendPhase === "submitting"));
    const generation = ++loadGeneration;

    try {
      const result = await model.getSession(sessionId);
      if (generation !== loadGeneration) {
        return result;
      }
      const [detail, error] = result;
      if (error) {
        if (!startedDuringLocalRun) {
          reportFailure(error);
        }
        return result;
      }

      const state = useAgentStore.getState();
      state.upsertSession(detail.session);
      state.setActiveSession(detail.session.id);
      state.setError(null);
      if (startedDuringLocalRun) {
        return result;
      }

      state.setSessionMessages(
        detail.session.id,
        detail.messages,
        detail.messageParts,
        detail.toolInvocations ?? [],
      );
      if (detail.activeRun?.status === "running") {
        state.setLiveRun({
          sessionId: detail.session.id,
          runId: detail.activeRun.runId,
        });
        state.setSendPhase("streaming");
      } else {
        if (state.liveRun?.sessionId === detail.session.id) {
          state.setLiveRun(null);
        }
        state.setSendPhase("idle");
      }
      return result;
    } catch (cause) {
      if (generation !== loadGeneration) {
        return [null, internalError("加载会话详情已过期", cause)] as const;
      }
      const error = internalError("加载会话详情失败", cause);
      reportFailure(error);
      return [null, error] as const;
    }
  };

  const cancelRun = async (requestedSessionId?: string) => {
    const liveRun = useAgentStore.getState().liveRun;
    const sessionId = requestedSessionId ?? liveRun?.sessionId;
    if (!sessionId) {
      return [{ runId: "", status: "cancelled" as const }, null] as const;
    }
    try {
      const result = await model.cancelRun({
        sessionId,
        ...(liveRun?.sessionId === sessionId ? { runId: liveRun.runId } : {}),
      });
      const [, error] = result;
      if (error) {
        useAgentStore.getState().setError(error);
      }
      return result;
    } catch (cause) {
      const error = internalError("停止生成失败", cause);
      useAgentStore.getState().setError(error);
      return [null, error] as const;
    }
  };

  const answerQuestion = async (input: AnswerQuestionActionInput) => {
    const store = useAgentStore.getState();
    const current =
      store.questionSubmissionsByInvocationId[input.invocationId];
    const clientRequestId = current?.clientRequestId ?? createId();
    store.setQuestionSubmission(input.invocationId, {
      phase: "submitting",
      clientRequestId,
    });
    const result = await model.answerQuestion({
      ...input,
      clientRequestId,
    });
    const [, error] = result;
    if (error) {
      store.setQuestionSubmission(input.invocationId, {
        phase: "error",
        clientRequestId,
        error,
      });
      return result;
    }
    store.setQuestionSubmission(input.invocationId, {
      phase: "accepted",
      clientRequestId,
    });
    return result;
  };

  const submitGenerativeUi = async (
    input: SubmitGenerativeUiActionInput,
  ) => {
    const store = useAgentStore.getState();
    const current = store.uiSubmissionsByInvocationId[input.invocationId];
    const clientRequestId = current?.clientRequestId ?? createId();
    store.setUiSubmission(input.invocationId, {
      phase: "submitting",
      clientRequestId,
    });
    const result = await model.submitGenerativeUi({
      ...input,
      clientRequestId,
    });
    const [, error] = result;
    if (error?.code === "AGENT_UI_ALREADY_SUBMITTED") {
      store.setUiSubmission(input.invocationId, {
        phase: "accepted",
        clientRequestId,
        error,
      });
      return result;
    }
    if (error) {
      store.setUiSubmission(input.invocationId, {
        phase: "error",
        clientRequestId,
        error,
      });
      return result;
    }
    store.setUiSubmission(input.invocationId, {
      phase: "accepted",
      clientRequestId,
    });
    return result;
  };

  return {
    loadSessions,
    createSession,
    loadSession,
    cancelRun,
    answerQuestion,
    submitGenerativeUi,
  };
}

const effectsByModel = new WeakMap<
  AgentSessionClient,
  ReturnType<typeof createAgentEffect>
>();

function getAgentEffect(model: AgentSessionClient) {
  const existing = effectsByModel.get(model);
  if (existing) {
    return existing;
  }
  const effect = createAgentEffect(model);
  effectsByModel.set(model, effect);
  return effect;
}

export function useAgentEffect(model: AgentSessionClient = defaultAgentModel) {
  const effect = useMemo(() => getAgentEffect(model), [model]);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (loadedRef.current) {
      return;
    }
    loadedRef.current = true;
    void effect.loadSessions();
  }, [effect]);

  return effect;
}
