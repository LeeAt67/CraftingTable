import {
  useAgent,
  type CraftingTableUIMessage,
} from "@craftingtable/agent-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  useAgentEffect,
  type AnswerQuestionActionInput,
  type SubmitGenerativeUiActionInput,
} from "@/controllers/effects/useAgentEffect";
import { useAgentTaskEffect } from "@/controllers/effects/useAgentTaskEffect";
import { useAgentStore } from "@/controllers/stores/agentStore";
import { useAgentTaskStore } from "@/controllers/stores/agentTaskStore";
import type { AgentError } from "@/models/agentContracts";
import { projectAgentUiMessages } from "@/models/agentSdkAdapter";
import {
  AgentActionSchema,
  AgentTaskSchema,
  type AgentEvent,
} from "@craftingtable/agent-protocol";

type AgentRunContextValue = {
  sendMessage: (text: string) => void;
  stop: () => void;
  retry: () => void;
  answerQuestion: (input: AnswerQuestionActionInput) => void;
  submitGenerativeUi: (input: SubmitGenerativeUiActionInput) => void;
  sendPromptAction: (prompt: string) => void;
};

const AgentRunContext = createContext<AgentRunContextValue | null>(null);

function sdkError(cause: Error): AgentError {
  return {
    code: "AGENT_PROVIDER_FAILED",
    kind: "server",
    message: cause.message || "Agent 服务暂时不可用",
    retryable: true,
    cause,
  };
}

export function AgentRunProvider({
  sessionId,
  initialMessages = [],
  resumeOnMount = false,
  children,
}: {
  sessionId: string;
  initialMessages?: CraftingTableUIMessage[];
  resumeOnMount?: boolean;
  children: ReactNode;
}) {
  const effect = useAgentEffect();
  const taskEffect = useAgentTaskEffect();
  const handleAgentEvent = useCallback(
    (event: AgentEvent) => {
      if (event.type === "task-update") {
        const parsed = AgentTaskSchema.safeParse(event.data);
        if (parsed.success) {
          useAgentTaskStore.getState().upsertTask(parsed.data);
        }
        return;
      }
      if (event.type === "action-update") {
        const parsed = AgentActionSchema.safeParse(event.data);
        if (parsed.success) {
          const action = parsed.data;
          const session = useAgentStore
            .getState()
            .sessions.find(
              (candidate) =>
                candidate.id === action.sessionId ||
                candidate.id === sessionId,
            );
          const taskId = action.taskId ?? session?.taskId;
          if (taskId) {
            useAgentTaskStore.getState().upsertAction(action, taskId);
          }
        }
        return;
      }
      if (event.type === "plan-update") {
        const taskId = useAgentStore
          .getState()
          .sessions.find((session) => session.id === sessionId)?.taskId;
        if (taskId) {
          void taskEffect.loadTask(taskId, { force: true });
        }
      }
    },
    [sessionId, taskEffect],
  );
  const run = useAgent({
    sessionId,
    apiBase: import.meta.env.VITE_AGENT_GATEWAY_BASE ?? "/api/agent",
    initialMessages,
    onEvent: handleAgentEvent,
  });
  const resumed = useRef(false);
  const syncedRunId = useRef<string | null>(null);
  const stopping = useRef(false);

  useEffect(() => {
    if (!resumeOnMount || resumed.current) {
      return;
    }
    resumed.current = true;
    void run.resumeStream();
  }, [resumeOnMount, run]);

  useEffect(() => {
    if (run.messages.length === 0 && initialMessages.length === 0) {
      return;
    }
    const projected = projectAgentUiMessages(sessionId, run.messages);
    const state = useAgentStore.getState();
    state.replaceSessionMessages(
      sessionId,
      projected.messages,
      projected.parts,
    );

    const assistantWithRun = [...run.messages]
      .reverse()
      .find(
        (message) =>
          message.role === "assistant" &&
          typeof message.metadata?.runId === "string",
      );
    const runId =
      typeof assistantWithRun?.metadata?.runId === "string"
        ? assistantWithRun.metadata.runId
        : null;

    if (run.status === "submitted" || run.status === "streaming") {
      state.setSendPhase(
        run.status === "submitted" ? "submitting" : "streaming",
      );
      if (runId) {
        state.setLiveRun({ sessionId, runId });
      }
    } else if (run.status === "ready") {
      if (state.liveRun?.sessionId === sessionId) {
        state.setLiveRun(null);
      }
      state.setSendPhase("idle");
      if (runId && syncedRunId.current !== runId && !stopping.current) {
        syncedRunId.current = runId;
        void effect.loadSession(sessionId);
      }
    } else if (run.status === "error") {
      if (state.liveRun?.sessionId === sessionId) {
        state.setLiveRun(null);
      }
      state.setSendPhase("error");
    }

    if (run.error) {
      const hasInlineError = run.messages.some(
        (message) =>
          message.role === "assistant" && Boolean(message.metadata?.error),
      );
      if (!hasInlineError) {
        state.setError(sdkError(run.error));
      } else if (state.error) {
        state.setError(null);
      }
    }
  }, [effect, initialMessages.length, run, sessionId]);

  const sendMessage = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) {
        return;
      }
      const state = useAgentStore.getState();
      state.setError(null);
      state.setSendPhase("submitting");
      void run.sendMessage({ text });
    },
    [run],
  );

  const stop = useCallback(() => {
    if (stopping.current) {
      return;
    }
    stopping.current = true;
    void (async () => {
      try {
        await Promise.allSettled([run.stop(), effect.cancelRun(sessionId)]);
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const [detail] = await effect.loadSession(sessionId, { force: true });
          if (detail?.activeRun?.status !== "running") {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } finally {
        stopping.current = false;
      }
    })();
  }, [effect, run, sessionId]);

  const retry = useCallback(() => {
    const state = useAgentStore.getState();
    state.setError(null);
    state.setSendPhase("submitting");
    void run.regenerate();
  }, [run]);

  const answerQuestion = useCallback(
    (input: AnswerQuestionActionInput) => {
      void effect.answerQuestion(input);
    },
    [effect],
  );

  const submitGenerativeUi = useCallback(
    (input: SubmitGenerativeUiActionInput) => {
      void effect.submitGenerativeUi(input);
    },
    [effect],
  );

  const sendPromptAction = useCallback(
    (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt) {
        return;
      }
      const state = useAgentStore.getState();
      if (state.sendPhase !== "idle" || state.liveRun !== null) {
        return;
      }
      state.setError(null);
      state.setSendPhase("submitting");
      void run.sendMessage({ text: prompt });
    },
    [run],
  );

  const value = useMemo(
    () => ({
      sendMessage,
      stop,
      retry,
      answerQuestion,
      submitGenerativeUi,
      sendPromptAction,
    }),
    [
      answerQuestion,
      retry,
      sendMessage,
      sendPromptAction,
      stop,
      submitGenerativeUi,
    ],
  );

  return (
    <AgentRunContext.Provider value={value}>
      {children}
    </AgentRunContext.Provider>
  );
}

export function useAgentRunActions() {
  const context = useContext(AgentRunContext);
  if (!context) {
    throw new Error("useAgentRunActions must be used inside AgentRunProvider");
  }
  return context;
}
