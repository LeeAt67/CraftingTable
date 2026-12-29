import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  clearAgentTaskLaunchHandoff,
  updateAgentTaskLaunchHandoff,
  type AgentTaskLaunchHandoff,
} from "@/controllers/agentTaskLaunchHandoff";
import {
  sendAgentTaskInitialPrompt,
  type AgentTaskInitialPromptSender,
} from "@/models/agentTaskPromptTransport";

type Phase = "sending" | "error" | "done";

export function AgentTaskInitialRunPanel({
  handoff,
  onSettled,
  send = sendAgentTaskInitialPrompt,
}: {
  handoff: AgentTaskLaunchHandoff;
  onSettled: () => void | Promise<void>;
  send?: AgentTaskInitialPromptSender;
}) {
  const [phase, setPhase] = useState<Phase>(
    handoff.status === "pending" ? "sending" : "error",
  );
  const [error, setError] = useState<string | null>(
    handoff.status === "failed" ? "首轮指令未能发送" : null,
  );
  const running = useRef(false);
  const mounted = useRef(true);
  const autoStarted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async () => {
    if (running.current) {
      return;
    }
    running.current = true;
    if (mounted.current) {
      setPhase("sending");
      setError(null);
    }
    updateAgentTaskLaunchHandoff({ ...handoff, status: "pending" });
    try {
      await send({
        sessionId: handoff.sessionId,
        prompt: handoff.prompt,
        clientRequestId: handoff.clientRequestId,
      });
      clearAgentTaskLaunchHandoff(handoff.taskId);
      if (mounted.current) {
        setPhase("done");
      }
      await onSettled();
    } catch (cause) {
      updateAgentTaskLaunchHandoff({ ...handoff, status: "failed" });
      if (mounted.current) {
        setPhase("error");
        setError(
          cause instanceof Error && cause.message.trim()
            ? cause.message
            : "无法发送首轮指令",
        );
      }
    } finally {
      running.current = false;
    }
  }, [handoff, onSettled, send]);

  useEffect(() => {
    if (handoff.status === "pending" && !autoStarted.current) {
      autoStarted.current = true;
      void run();
    }
  }, [handoff.status, run]);

  if (phase === "sending") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-w-0 items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-textSecondary"
      >
        <Loader2
          aria-hidden="true"
          size={15}
          className="shrink-0 animate-spin text-brand"
        />
        <span className="min-w-0 break-words [overflow-wrap:anywhere]">
          正在执行首轮指令…
        </span>
      </div>
    );
  }

  if (phase === "done") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-textSecondary"
      >
        首轮指令已发送，正在刷新任务…
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      <p className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
        首轮指令发送失败：{error}。任务和来源已保存，可以重新发送。
      </p>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void run()}
        >
          <RefreshCw aria-hidden="true" size={14} />
          重新发送
        </Button>
        <Link
          to={`/agent/${handoff.sessionId}`}
          className="text-xs font-medium text-brand hover:underline"
        >
          打开对话
        </Link>
      </div>
    </div>
  );
}
