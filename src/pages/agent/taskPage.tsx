import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AgentErrorBanner } from "@/components/agent/agentErrorBanner";
import { AgentTaskDetailView } from "@/components/agent/agentTaskDetail";
import { AgentTaskInitialRunPanel } from "@/components/agent/agentTaskInitialRun";
import { Button } from "@/components/ui/button";
import {
  readAgentTaskLaunchHandoff,
  type AgentTaskLaunchHandoff,
} from "@/controllers/agentTaskLaunchHandoff";
import { useAgentTaskEffect } from "@/controllers/effects/useAgentTaskEffect";
import { useAgentTaskStore } from "@/controllers/stores/agentTaskStore";
import type {
  AgentActionDecision,
  AgentTaskUpdateInput,
} from "@/models/agentTaskContracts";

export default function AgentTaskPage() {
  const { taskId = "" } = useParams();
  const navigate = useNavigate();
  const effect = useAgentTaskEffect();
  const detail = useAgentTaskStore((state) =>
    taskId ? state.detailsById[taskId] : undefined,
  );
  const phase = useAgentTaskStore(
    (state) => state.detailPhasesById[taskId] ?? "idle",
  );
  const error = useAgentTaskStore((state) => state.error);
  const actionBusyById = useAgentTaskStore(
    (state) => state.actionBusyById,
  );
  const actionErrorsById = useAgentTaskStore(
    (state) => state.actionErrorsById,
  );
  const [busy, setBusy] = useState(false);
  const [handoff, setHandoff] = useState<AgentTaskLaunchHandoff | null>(
    () => readAgentTaskLaunchHandoff(taskId),
  );

  useEffect(() => {
    if (taskId) {
      setHandoff(readAgentTaskLaunchHandoff(taskId));
      void effect.loadTask(taskId, { force: true });
    }
  }, [effect, taskId]);

  const update = async (input: AgentTaskUpdateInput) => {
    if (!taskId || busy) {
      return;
    }
    setBusy(true);
    try {
      await effect.updateTask(taskId, input);
    } finally {
      setBusy(false);
    }
  };

  const continueConversation = async () => {
    if (!taskId || !detail || busy) {
      return;
    }
    const existing =
      detail.sessions.find(
        (session) => session.id === detail.task.primarySessionId,
      ) ?? detail.sessions[0];
    if (existing) {
      navigate(`/agent/${existing.id}`);
      return;
    }
    setBusy(true);
    try {
      const [created, createError] = await effect.createTaskSession(taskId);
      if (!createError && created) {
        navigate(`/agent/${created.session.id}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const decideAction = (
    actionId: string,
    decision: AgentActionDecision,
  ) => effect.decideAction(actionId, decision).then(() => undefined);

  const undoAction = (actionId: string) =>
    effect.undoAction(actionId).then(() => undefined);
  const hasInlineActionError = Object.values(actionErrorsById).some(Boolean);

  return (
    <section className="h-full min-h-0 overflow-y-auto bg-background">
      <div className="mx-auto min-w-0 max-w-[1040px] px-4 py-4 min-[768px]:px-6">
        <div className="mb-3 flex min-w-0 items-center gap-2">
          <Button type="button" size="sm" variant="ghost" asChild>
            <Link to="/agent">
              <ArrowLeft aria-hidden="true" size={15} />
              返回任务
            </Link>
          </Button>
        </div>

        {!detail && phase === "loading" && (
          <p className="py-10 text-sm text-textSecondary">正在加载任务详情…</p>
        )}
        {!detail && error && (
          <AgentErrorBanner
            error={error}
            onRetry={() => void effect.loadTask(taskId, { force: true })}
          />
        )}
        {!detail && phase === "error" && !error && (
          <p className="py-10 text-sm text-textSecondary">任务不存在或已被删除。</p>
        )}
        {detail && error && !hasInlineActionError && (
          <div className="mb-3">
            <AgentErrorBanner
              error={error}
              onRetry={() => void effect.loadTask(taskId, { force: true })}
            />
          </div>
        )}
        {detail && handoff && (
          <div className="mb-3">
            <AgentTaskInitialRunPanel
              key={handoff.clientRequestId}
              handoff={handoff}
              onSettled={() => {
                setHandoff(null);
                return effect
                  .loadTask(taskId, { force: true })
                  .then(() => undefined);
              }}
            />
          </div>
        )}
        {detail && (
          <AgentTaskDetailView
            detail={detail}
            busy={busy}
            onUpdate={update}
            onContinue={continueConversation}
            onDecideAction={decideAction}
            onUndoAction={undoAction}
            actionBusyById={actionBusyById}
            actionErrorsById={actionErrorsById}
          />
        )}
      </div>
    </section>
  );
}
