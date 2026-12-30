import { useEffect, useState } from "react";
import {
  Archive,
  CalendarDays,
  CheckCircle2,
  FileText,
  MessageSquarePlus,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { Link } from "react-router-dom";
import { AgentActionCard } from "@/components/agent/agentActionCard";
import { AgentPlanCard } from "@/components/agent/agentPlanCard";
import { AgentTaskTimeline } from "@/components/agent/agentTaskTimeline";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import type {
  AgentError,
  AgentPlanPart,
} from "@/models/agentContracts";
import {
  agentTaskStatusLabels,
  taskSourceSnapshot,
  type AgentAction,
  type AgentActionDecision,
  type AgentTaskDetail,
  type AgentTaskStatus,
  type AgentTaskUpdateInput,
} from "@/models/agentTaskContracts";

const statusTone: Record<AgentTaskStatus, string> = {
  open: "border-border bg-surfaceSubtle text-textSecondary",
  in_progress: "border-brand/30 bg-brandSoft text-brand",
  waiting_for_approval: "border-destructive/30 bg-destructive/10 text-destructive",
  completed: "border-success/30 bg-success/10 text-success",
  cancelled: "border-border bg-surfaceSubtle text-textSecondary",
  archived: "border-border bg-surfaceSubtle text-textSecondary",
};

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function taskPlanPart(detail: AgentTaskDetail): AgentPlanPart | null {
  if (!detail.task.plan) {
    return null;
  }
  return {
    id: `task-plan-${detail.task.id}`,
    messageId: detail.task.id,
    index: 0,
    type: "plan",
    status: "complete",
    content: { type: "plan", plan: detail.task.plan },
    createdAt: detail.task.createdAt,
    updatedAt: detail.task.updatedAt,
  };
}

function sourceLink(detail: AgentTaskDetail) {
  const { source } = detail.task;
  const snapshot = taskSourceSnapshot(source);
  const snapshotTitle =
    typeof snapshot?.title === "string" && snapshot.title.trim()
      ? snapshot.title
      : null;
  if (source.type === "doc" && source.id) {
    return {
      href:
        source.available === false ? null : `/docs/${source.id}`,
      label:
        snapshotTitle || source.label || "打开文档",
    };
  }
  if (source.type === "today_item") {
    const snapshotDate = snapshot?.date;
    const date =
      typeof snapshotDate === "string" && snapshotDate
        ? snapshotDate
        : source.version?.slice(0, 10);
    return {
      href:
        source.available === false
          ? null
          : date
            ? `/?date=${encodeURIComponent(date)}`
            : "/",
      label:
        snapshotTitle || source.label || "打开 Today",
    };
  }
  return null;
}

export function AgentTaskDetailView({
  detail,
  busy = false,
  onUpdate,
  onContinue,
  onDecideAction,
  onUndoAction,
  actionBusyById = {},
  actionErrorsById = {},
}: {
  detail: AgentTaskDetail;
  busy?: boolean;
  onUpdate: (input: AgentTaskUpdateInput) => void | Promise<void>;
  onContinue: () => void | Promise<void>;
  onDecideAction?: (
    actionId: string,
    decision: AgentActionDecision,
  ) => void | Promise<void>;
  onUndoAction?: (actionId: string) => void | Promise<void>;
  actionBusyById?: Record<string, boolean>;
  actionErrorsById?: Record<string, AgentError | null>;
}) {
  const { task, sessions, events, actions } = detail;
  const [title, setTitle] = useState(task.title);
  const [progressSummary, setProgressSummary] = useState(
    task.progressSummary,
  );

  useEffect(() => {
    setTitle(task.title);
  }, [task.id, task.title]);

  useEffect(() => {
    setProgressSummary(task.progressSummary);
  }, [task.id, task.progressSummary]);

  const planPart = taskPlanPart(detail);
  const source = sourceLink(detail);
  const canReopen =
    task.status === "completed" ||
    task.status === "cancelled" ||
    task.status === "archived";
  const canComplete =
    task.status === "open" ||
    task.status === "in_progress" ||
    task.status === "waiting_for_approval";
  const canCancel = task.status !== "cancelled" && task.status !== "archived";
  const canArchive = task.status !== "archived";
  const pendingActions = actions
    .filter((action) => action.status === "pending")
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  const historyActions = actions
    .filter((action) => action.status !== "pending")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  const renderActionCard = (action: AgentAction) => (
    <AgentActionCard
      key={action.id}
      action={action}
      busy={actionBusyById[action.id] ?? false}
      error={actionErrorsById[action.id] ?? null}
      onDecide={(decision) =>
        onDecideAction?.(action.id, decision)
      }
      onUndo={() => onUndoAction?.(action.id)}
    />
  );

  return (
    <article aria-label="任务详情" className="mx-auto min-w-0 max-w-[980px] space-y-4 pb-10">
      <header className="min-w-0 rounded-2xl border border-border bg-surface p-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-textSecondary">任务</p>
            <form
              aria-label="编辑任务标题"
              className="mt-1 flex min-w-0 flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const next = title.trim();
                if (next && next !== task.title) {
                  void onUpdate({ title: next });
                }
              }}
            >
              <input
                aria-label="任务标题"
                value={title}
                maxLength={200}
                onChange={(event) => setTitle(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-lg font-semibold text-textPrimary outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
              {title.trim() !== task.title && (
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                >
                  保存标题
                </Button>
              )}
            </form>
            <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-6 text-textSecondary">
              {task.goal}
            </p>
          </div>
          <span
            className={cn(
              "shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium",
              statusTone[task.status],
            )}
          >
            {agentTaskStatusLabels[task.status]}
          </span>
        </div>

        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-textSecondary">
          {task.source.type === "doc" ? (
            <FileText aria-hidden="true" size={14} />
          ) : (
            <CalendarDays aria-hidden="true" size={14} />
          )}
          {source ? (
            source.href ? (
              <Link
                to={source.href}
                className="min-w-0 break-words [overflow-wrap:anywhere] text-brand hover:underline"
              >
                来源：{source.label}
              </Link>
            ) : (
              <span className="min-w-0 break-words [overflow-wrap:anywhere] text-textSecondary">
                来源已删除：{source.label}
              </span>
            )
          ) : (
            <span>来源：手动创建</span>
          )}
          <span>更新于 {formatTime(task.updatedAt)}</span>
        </div>

        <div className="mt-4 flex min-w-0 flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => void onContinue()}
            disabled={busy}
          >
            <MessageSquarePlus aria-hidden="true" size={15} />
            继续对话
          </Button>
          {canComplete && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void onUpdate({ status: "completed" })}
              disabled={busy}
            >
              <CheckCircle2 aria-hidden="true" size={15} />
              标记完成
            </Button>
          )}
          {canReopen && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void onUpdate({ status: "open" })}
              disabled={busy}
            >
              <RotateCcw aria-hidden="true" size={15} />
              重新打开
            </Button>
          )}
          {canCancel && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void onUpdate({ status: "cancelled" })}
              disabled={busy}
            >
              <XCircle aria-hidden="true" size={15} />
              取消任务
            </Button>
          )}
          {canArchive && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void onUpdate({ status: "archived" })}
              disabled={busy}
            >
              <Archive aria-hidden="true" size={15} />
              归档任务
            </Button>
          )}
        </div>
      </header>

      {pendingActions.length > 0 && (
        <section
          aria-label="待确认动作"
          className="min-w-0 rounded-2xl border border-brand/30 bg-surface p-4"
        >
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-textPrimary">
              待确认动作
            </h2>
            <span className="rounded-full bg-brandSoft px-2 py-0.5 text-[10px] font-medium text-brand">
              {pendingActions.length} 项待批准
            </span>
          </div>
          <div className="mt-3 min-w-0 space-y-3">
            {pendingActions.map(renderActionCard)}
          </div>
        </section>
      )}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(260px,0.85fr)]">
        <div className="min-w-0 space-y-4">
          <section
            aria-label="当前计划与进度"
            className="min-w-0 rounded-2xl border border-border bg-surface p-4"
          >
            <h2 className="text-sm font-semibold text-textPrimary">
              当前计划与进度
            </h2>
            {planPart ? (
              <div className="mt-3">
                <AgentPlanCard part={planPart} />
              </div>
            ) : (
              <p className="mt-2 text-xs text-textSecondary">
                还没有执行计划，继续对话后计划会保留在这里。
              </p>
            )}
            <form
              aria-label="编辑任务进度"
              className="mt-4 space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                const next = progressSummary.trim();
                if (next !== task.progressSummary) {
                  void onUpdate({ progressSummary: next });
                }
              }}
            >
              <label
                htmlFor={`task-progress-${task.id}`}
                className="block text-xs font-medium text-textSecondary"
              >
                进度摘要
              </label>
              <textarea
                id={`task-progress-${task.id}`}
                value={progressSummary}
                maxLength={2000}
                rows={3}
                onChange={(event) => setProgressSummary(event.target.value)}
                className="w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-2 text-sm leading-6 text-textPrimary outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={busy || progressSummary.trim() === task.progressSummary}
              >
                保存进度
              </Button>
            </form>
          </section>

          {task.result !== undefined && task.result !== null && (
            <section
              aria-label="任务结果"
              className="min-w-0 rounded-2xl border border-border bg-surface p-4"
            >
              <h2 className="text-sm font-semibold text-textPrimary">结果</h2>
              <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surfaceSubtle p-3 text-xs leading-5 text-textBody">
                {typeof task.result === "string"
                  ? task.result
                  : JSON.stringify(task.result, null, 2)}
              </pre>
            </section>
          )}

          {historyActions.length > 0 && (
            <section
              aria-label="动作执行记录"
              className="min-w-0 rounded-2xl border border-border bg-surface p-4"
            >
              <details className="min-w-0">
                <summary className="cursor-pointer select-none text-sm font-semibold text-textPrimary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                  执行记录（{historyActions.length}）
                </summary>
                <div className="mt-3 min-w-0 space-y-3">
                  {historyActions.map(renderActionCard)}
                </div>
              </details>
            </section>
          )}
        </div>

        <aside className="min-w-0 space-y-4">
          <section
            aria-label="关联对话"
            className="min-w-0 rounded-2xl border border-border bg-surface p-4"
          >
            <h2 className="text-sm font-semibold text-textPrimary">对话</h2>
            {sessions.length === 0 ? (
              <p className="mt-2 text-xs text-textSecondary">
                暂无对话，点击“继续对话”开始。
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {sessions.map((session) => (
                  <li key={session.id}>
                    <Link
                      to={`/agent/${session.id}`}
                      className="block min-w-0 rounded-lg border border-border/70 px-2.5 py-2 text-sm text-textPrimary hover:bg-surfaceSubtle"
                    >
                      <span className="block truncate">{session.title}</span>
                      <span className="mt-0.5 block text-[10px] text-textSecondary">
                        {formatTime(session.updatedAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="min-w-0 rounded-2xl border border-border bg-surface p-4">
            <AgentTaskTimeline events={events} />
          </div>
        </aside>
      </div>
    </article>
  );
}
