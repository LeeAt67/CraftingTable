import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import type { AgentError } from "@/models/agentContracts";
import {
  agentActionApproveLabels,
  agentActionRiskLabels,
  agentActionStatusLabels,
  type AgentAction,
  type AgentActionDecision,
  type AgentActionRiskLevel,
  type AgentActionStatus,
} from "@/models/agentTaskContracts";

const riskTone: Record<AgentActionRiskLevel, string> = {
  low: "border-border bg-surfaceSubtle text-textSecondary",
  medium: "border-brand/30 bg-brandSoft text-brand",
  high: "border-destructive/30 bg-destructive/10 text-destructive",
};

const statusTone: Record<AgentActionStatus, string> = {
  pending: "border-brand/30 bg-brandSoft text-brand",
  executed: "border-success/30 bg-success/10 text-success",
  rejected: "border-border bg-surfaceSubtle text-textSecondary",
  conflict: "border-destructive/30 bg-destructive/10 text-destructive",
  failed: "border-destructive/30 bg-destructive/10 text-destructive",
  cancelled: "border-border bg-surfaceSubtle text-textSecondary",
  undone: "border-border bg-surfaceSubtle text-textSecondary",
  undo_failed: "border-destructive/30 bg-destructive/10 text-destructive",
};

const DEFAULT_VISIBLE_DIFF_LINES = 6;

function actionReason(action: AgentAction) {
  const reason = action.input.reason;
  return typeof reason === "string" ? reason.trim() : "";
}

function statusMessage(action: AgentAction) {
  switch (action.status) {
    case "executed":
      return action.result?.summary || "已执行。";
    case "rejected":
      return "已拒绝，未修改本地数据。";
    case "conflict":
      return (
        action.error?.message ||
        "目标已变化，请让 Agent 重新检查后再试。"
      );
    case "failed":
      return action.error?.message || "执行失败，未写入本地数据。";
    case "cancelled":
      return "任务已取消，此动作不会执行。";
    case "undone":
      return action.undoResult?.summary || "已撤销。";
    case "undo_failed":
      return action.error?.message || "目标已变化，无法撤销。";
    case "pending":
      return "等待你的批准后才会写入本地数据。";
  }
}

function statusHint(action: AgentAction) {
  if (action.status === "conflict") {
    return "不会自动重试或合并改动；请让 Agent 重新检查目标。";
  }
  if (action.status === "undo_failed") {
    return "不会自动重试；目标已被后续修改时不会覆盖。";
  }
  if (action.status === "failed") {
    return "未留下部分写入，请检查后重新发起。";
  }
  return null;
}

export function AgentActionCard({
  action,
  busy = false,
  error = null,
  onDecide,
  onUndo,
}: {
  action: AgentAction;
  busy?: boolean;
  error?: AgentError | null;
  onDecide: (decision: AgentActionDecision) => void | Promise<void>;
  onUndo: () => void | Promise<void>;
}) {
  const titleId = useId();
  const previewId = useId();
  const [expanded, setExpanded] = useState(false);
  const reason = actionReason(action);
  const changes = action.preview.changes ?? [];
  const diff = action.preview.diff ?? [];
  const visibleDiff = expanded
    ? diff
    : diff.slice(0, DEFAULT_VISIBLE_DIFF_LINES);
  const hiddenDiffCount = diff.length - visibleDiff.length;
  const approveLabel =
    agentActionApproveLabels[action.kind] ?? "批准";
  const isHighRisk = action.riskLevel === "high";
  const undoable = action.undo?.undoable === true;
  const message = statusMessage(action);
  const hint = statusHint(action);

  return (
    <article
      aria-labelledby={titleId}
      aria-describedby={previewId}
      data-action-id={action.id}
      data-action-status={action.status}
      data-risk-level={action.riskLevel}
      className={cn(
        "min-w-0 max-w-full overflow-hidden rounded-xl border bg-surface p-3.5",
        action.status === "pending"
          ? "border-brand/30"
          : "border-border",
      )}
    >
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3
            id={titleId}
            className="break-words [overflow-wrap:anywhere] text-sm font-semibold leading-5 text-textPrimary"
          >
            {action.preview.title}
          </h3>
          {action.preview.targetLabel && (
            <p className="mt-1 break-words [overflow-wrap:anywhere] text-xs text-textSecondary">
              目标：{action.preview.targetLabel}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[10px] font-medium",
              riskTone[action.riskLevel],
            )}
          >
            {agentActionRiskLabels[action.riskLevel]}
          </span>
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[10px] font-medium",
              statusTone[action.status],
            )}
          >
            {agentActionStatusLabels[action.status]}
          </span>
        </div>
      </header>

      <div
        id={previewId}
        className="mt-3 min-w-0 space-y-2.5 rounded-lg border border-border/70 bg-surfaceSubtle/60 p-2.5"
      >
        {changes.length > 0 && (
          <ul className="min-w-0 space-y-2">
            {changes.map((change, index) => (
              <li key={`${change.field}-${index}`} className="min-w-0">
                <p className="text-[11px] font-medium text-textSecondary">
                  {change.label}
                </p>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-textPrimary">
                  <span className="min-w-0 break-words [overflow-wrap:anywhere] rounded bg-destructive/10 px-1.5 py-0.5">
                    旧值：{change.before || "（空）"}
                  </span>
                  <span aria-hidden="true" className="text-textSecondary">
                    →
                  </span>
                  <span className="min-w-0 break-words [overflow-wrap:anywhere] rounded bg-success/10 px-1.5 py-0.5">
                    新值：{change.after || "（空）"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {diff.length > 0 && (
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-textSecondary">
              正文变更
            </p>
            <ul className="mt-1 min-w-0 space-y-1">
              {visibleDiff.map((line, index) => {
                const added = line.kind === "added";
                return (
                  <li
                    key={`${line.kind}-${index}`}
                    className={cn(
                      "flex min-w-0 items-start gap-1.5 rounded px-1.5 py-0.5 text-xs leading-5",
                      added
                        ? "border-l-2 border-success bg-success/10 text-textPrimary"
                        : "border-l-2 border-destructive bg-destructive/10 text-textPrimary",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "shrink-0 font-mono font-semibold",
                        added ? "text-success" : "text-destructive",
                      )}
                    >
                      {added ? "+" : "-"}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded px-1 text-[10px]",
                        added
                          ? "bg-success/15 text-success"
                          : "bg-destructive/15 text-destructive",
                      )}
                    >
                      {added ? "新增" : "删除"}
                    </span>
                    <span className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                      {line.text || "（空行）"}
                    </span>
                  </li>
                );
              })}
            </ul>
            {diff.length > DEFAULT_VISIBLE_DIFF_LINES && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="mt-1 h-7 px-2 text-xs"
                onClick={() => setExpanded((current) => !current)}
              >
                {expanded
                  ? "收起预览"
                  : `展开完整预览（剩余 ${hiddenDiffCount} 行）`}
              </Button>
            )}
          </div>
        )}

        {action.preview.impact && (
          <p className="break-words [overflow-wrap:anywhere] text-xs leading-5 text-textSecondary">
            {action.preview.impact}
          </p>
        )}

        {reason && (
          <p className="min-w-0 break-words [overflow-wrap:anywhere] text-xs leading-5 text-textBody">
            <span className="mr-1.5 rounded bg-brandSoft px-1.5 py-0.5 text-[10px] font-medium text-brand">
              Agent 建议
            </span>
            {reason}
          </p>
        )}
      </div>

      <div
        role="status"
        aria-live="polite"
        className="mt-3 min-w-0 space-y-1 text-xs leading-5"
      >
        <p
          className={cn(
            "break-words [overflow-wrap:anywhere]",
            action.status === "conflict" ||
              action.status === "failed" ||
              action.status === "undo_failed"
              ? "text-destructive"
              : "text-textBody",
          )}
        >
          {busy ? "正在处理…" : message}
        </p>
        {hint && !busy && (
          <p className="break-words [overflow-wrap:anywhere] text-textSecondary">
            {hint}
          </p>
        )}
        {action.status === "executed" &&
          action.result &&
          action.result.targetType === "doc_node" && (
            <Link
              to={`/docs/${encodeURIComponent(action.result.targetId)}`}
              className="inline-block break-words [overflow-wrap:anywhere] text-brand hover:underline"
            >
              打开文档
            </Link>
          )}
        {action.status === "executed" &&
          action.result &&
          action.result.targetType === "today_item" && (
            <Link
              to="/"
              className="inline-block text-brand hover:underline"
            >
              打开 Today
            </Link>
          )}
      </div>

      {error && (
        <p
          role="alert"
          className="mt-2 break-words [overflow-wrap:anywhere] text-xs text-destructive"
        >
          {error.message}
        </p>
      )}

      <footer className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
        {action.status === "pending" && (
          <>
            <Button
              type="button"
              size="sm"
              variant={isHighRisk ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void onDecide("approve")}
            >
              {approveLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void onDecide("reject")}
            >
              拒绝
            </Button>
          </>
        )}
        {action.status === "executed" && (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !undoable}
              onClick={() => void onUndo()}
            >
              撤销
            </Button>
            {!undoable && (
              <span className="text-[11px] text-textSecondary">
                该动作当前不可撤销。
              </span>
            )}
          </>
        )}
      </footer>
    </article>
  );
}
