import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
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
} from "@/controllers/effects/useAgentEffect";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type { AgentSessionDetail } from "@/models/agentContracts";
import { agentSessionDetailToUiMessages } from "@/models/agentSdkAdapter";

type RunActions = {
  sendMessage: (text: string) => void;
  stop: () => void;
  retry: () => void;
  answerQuestion: (input: AnswerQuestionActionInput) => void;
};

function AgentPageView({
  sessionId,
  actions,
  createSession,
}: {
  sessionId: string | null;
  actions: RunActions | null;
  createSession: () => void;
}) {
  const activeSessionId = useAgentStore((state) => state.activeSessionId);
  const liveRun = useAgentStore((state) => state.liveRun);
  const sendPhase = useAgentStore((state) => state.sendPhase);
  const error = useAgentStore((state) => state.error);

  const messages = useAgentStore(
    (state) =>
      (activeSessionId &&
        state.messagesBySessionId[activeSessionId]?.length) ||
      0,
  );
  const hasInlineFailure = useAgentStore((state) => {
    if (!state.activeSessionId) {
      return false;
    }
    const lastMessage = state.messagesBySessionId[
      state.activeSessionId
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
    activeSessionId === sessionId &&
    (sendPhase === "submitting" ||
      (Boolean(liveRun) &&
        liveRun?.sessionId === activeSessionId &&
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
      {error && !hasInlineFailure && (
        <AgentErrorBanner error={error} onRetry={retry} />
      )}

      <div className="min-h-0 flex-1">
        {!activeSessionId ? (
          <AgentEmptyState hasSession={false} />
        ) : messages === 0 ? (
          <AgentEmptyState hasSession />
        ) : (
          <AgentMessageList
            sessionId={activeSessionId}
            onRetry={retry}
            onAnswerQuestion={actions?.answerQuestion}
          />
        )}
      </div>

      {activeSessionId && sessionId && (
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
  createSession,
}: {
  sessionId: string;
  createSession: () => void;
}) {
  const actions = useAgentRunActions();
  return (
    <AgentPageView
      sessionId={sessionId}
      actions={actions}
      createSession={createSession}
    />
  );
}

export default function AgentPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const effect = useAgentEffect();
  const activeSessionId = useAgentStore((state) => state.activeSessionId);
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
  const runSessionId = activeSessionId ?? sessionId;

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
