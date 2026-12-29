import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AgentComposer } from "@/components/agent/agentComposer";
import { AgentEmptyState } from "@/components/agent/agentEmptyState";
import { AgentErrorBanner } from "@/components/agent/agentErrorBanner";
import { AgentMessageList } from "@/components/agent/agentMessageList";
import {
  AgentRunProvider,
  useAgentRunActions,
} from "@/controllers/AgentRunProvider";
import {
  useAgentEffect,
  type AnswerQuestionActionInput,
  type SubmitGenerativeUiActionInput,
} from "@/controllers/effects/useAgentEffect";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type { AgentSessionDetail } from "@/models/agentContracts";
import { agentSessionDetailToUiMessages } from "@/models/agentSdkAdapter";
import AgentTaskListPage from "./taskListPage";

type RunActions = {
  sendMessage: (text: string) => void;
  stop: () => void;
  retry: () => void;
  answerQuestion: (input: AnswerQuestionActionInput) => void;
  submitGenerativeUi: (input: SubmitGenerativeUiActionInput) => void;
  sendPromptAction: (prompt: string) => void;
};

function AgentPageView({
  sessionId,
  taskId,
  actions,
  createSession,
}: {
  sessionId: string | null;
  taskId?: string;
  actions: RunActions | null;
  createSession: () => void;
}) {
  const activeSessionId = useAgentStore((state) => state.activeSessionId);
  const displaySessionId = sessionId ?? activeSessionId;
  const liveRun = useAgentStore((state) => state.liveRun);
  const sendPhase = useAgentStore((state) => state.sendPhase);
  const error = useAgentStore((state) => state.error);

  const messages = useAgentStore(
    (state) =>
      (displaySessionId &&
        state.messagesBySessionId[displaySessionId]?.length) ||
      0,
  );
  const hasInlineFailure = useAgentStore((state) => {
    if (!displaySessionId) {
      return false;
    }
    const lastMessage = state.messagesBySessionId[
      displaySessionId
    ]?.at(-1);
    return Boolean(
      lastMessage?.role === "assistant" &&
        lastMessage.status === "failed" &&
        state.partsByMessageId[lastMessage.id]?.some(
          (part) =>
            part.type === "error" &&
            (!lastMessage.activeRunId ||
              !part.runId ||
              part.runId === lastMessage.activeRunId),
        ),
    );
  });
  const isCurrentSessionStreaming =
    displaySessionId === sessionId &&
    (sendPhase === "submitting" ||
      (Boolean(liveRun) &&
        liveRun?.sessionId === displaySessionId &&
        sendPhase === "streaming"));
  const hasBlockingRun = Boolean(liveRun);

  const retry = () => {
    if (!activeSessionId) {
      createSession();
      return;
    }
    actions?.retry();
  };

  return (
    <section className="flex h-full min-w-0 flex-col bg-background">
      <h1 className="sr-only">Agent</h1>
      {taskId && (
        <nav
          aria-label="任务导航"
          className="flex shrink-0 items-center gap-2 border-b border-border bg-surface px-4 py-2 text-xs text-textSecondary"
        >
          <span>任务会话</span>
          <Link
            to={`/agent/tasks/${taskId}`}
            className="text-brand hover:underline"
          >
            查看任务详情
          </Link>
        </nav>
      )}
      {error && !hasInlineFailure && (
        <AgentErrorBanner error={error} onRetry={retry} />
      )}

      <div className="min-h-0 flex-1">
        {!displaySessionId ? (
          <AgentEmptyState hasSession={false} />
        ) : messages === 0 ? (
          <AgentEmptyState hasSession />
        ) : (
          <AgentMessageList
            sessionId={displaySessionId}
            onRetry={retry}
            onAnswerQuestion={actions?.answerQuestion}
            onSubmitGenerativeUi={actions?.submitGenerativeUi}
            onSendPrompt={actions?.sendPromptAction}
          />
        )}
      </div>

      {displaySessionId && sessionId && (
        <AgentComposer
          disabled={hasBlockingRun && !isCurrentSessionStreaming}
          isStreaming={isCurrentSessionStreaming}
          onSend={(text) => actions?.sendMessage(text)}
          onStop={() => actions?.stop()}
        />
      )}
    </section>
  );
}

function AgentPageWithRun({
  sessionId,
  taskId,
  createSession,
}: {
  sessionId: string;
  taskId?: string;
  createSession: () => void;
}) {
  const actions = useAgentRunActions();
  return (
    <AgentPageView
      sessionId={sessionId}
      taskId={taskId}
      actions={actions}
      createSession={createSession}
    />
  );
}

function AgentChatPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const effect = useAgentEffect();
  const activeSessionId = useAgentStore((state) => state.activeSessionId);
  const storedTaskId = useAgentStore((state) =>
    state.sessions.find((session) => session.id === sessionId)?.taskId,
  );
  const [detail, setDetail] = useState<AgentSessionDetail | null>(null);

  useEffect(() => {
    let active = true;
    if (!sessionId) {
      setDetail(null);
      useAgentStore.getState().setActiveSession(null);
      return () => {
        active = false;
      };
    }

    setDetail(null);
    void effect
      .loadSession(sessionId)
      .then(([loaded]) => {
        if (active && loaded) {
          setDetail(loaded);
        }
      });
    return () => {
      active = false;
    };
  }, [effect, sessionId]);

  const createSession = useCallback(async () => {
    const [created, createError] = await effect.createSession();
    if (!createError && created) {
      navigate(`/agent/${created.session.id}`);
    }
  }, [effect, navigate]);

  const initialMessages = useMemo(
    () => (detail ? agentSessionDetailToUiMessages(detail) : []),
    [detail],
  );
  const runSessionId = sessionId ?? activeSessionId;
  const taskId = detail?.session.taskId ?? storedTaskId;

  if (runSessionId) {
    return (
      <AgentRunProvider
        key={runSessionId}
        sessionId={runSessionId}
        initialMessages={initialMessages}
        resumeOnMount={detail?.activeRun?.status === "running"}
      >
        <AgentPageWithRun
          sessionId={runSessionId}
          taskId={taskId}
          createSession={() => void createSession()}
        />
      </AgentRunProvider>
    );
  }

  return (
    <AgentPageView
      sessionId={null}
      actions={null}
      createSession={() => void createSession()}
    />
  );
}

export default function AgentPage() {
  const { sessionId } = useParams();
  return sessionId ? <AgentChatPage /> : <AgentTaskListPage />;
}
