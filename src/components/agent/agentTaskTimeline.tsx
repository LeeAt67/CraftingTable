import { Link } from "react-router-dom";
import type { AgentTaskEvent } from "@/models/agentTaskContracts";

const eventLabels: Record<string, string> = {
  task_created: "创建任务",
  task_updated: "修改任务",
  task_reopened: "重新打开任务",
  task_completed: "标记任务完成",
  task_cancelled: "取消任务",
  task_archived: "归档任务",
  run_started: "开始执行",
  run_finished: "执行结束",
  plan_updated: "更新执行计划",
  progress_updated: "更新进度",
  action_proposed: "提出待确认动作",
  action_executed: "执行动作",
  action_rejected: "拒绝动作",
  action_conflict: "动作冲突",
  action_failed: "动作失败",
  action_undone: "撤销动作",
  action_undo_failed: "撤销失败",
};

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function eventDetail(event: AgentTaskEvent) {
  if (event.type === "progress_updated") {
    const summary = event.payload.progressSummary;
    return typeof summary === "string" ? summary : undefined;
  }
  if (event.type === "plan_updated") {
    const revision = event.payload.revision;
    return typeof revision === "number" ? `第 ${revision} 版` : undefined;
  }
  if (event.type === "run_finished") {
    const runStatus = event.payload.runStatus;
    return typeof runStatus === "string" ? `运行状态：${runStatus}` : undefined;
  }
  return undefined;
}

export function AgentTaskTimeline({
  events,
}: {
  events: AgentTaskEvent[];
}) {
  return (
    <section aria-label="任务时间线" className="min-w-0">
      <h2 className="text-sm font-semibold text-textPrimary">执行记录</h2>
      {events.length === 0 ? (
        <p className="mt-2 text-xs text-textSecondary">暂无执行记录</p>
      ) : (
        <ol className="mt-2 space-y-2">
          {[...events].reverse().map((event) => {
            const detail = eventDetail(event);
            return (
              <li
                key={event.id}
                className="min-w-0 rounded-lg border border-border/70 bg-surface/55 px-3 py-2"
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <p className="text-xs font-medium text-textPrimary">
                    {eventLabels[event.type] ?? event.type}
                  </p>
                  <time
                    dateTime={event.createdAt}
                    className="text-[10px] tabular-nums text-textSecondary"
                  >
                    {formatTime(event.createdAt)}
                  </time>
                </div>
                {detail && (
                  <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-5 text-textSecondary">
                    {detail}
                  </p>
                )}
                {event.sessionId && (
                  <Link
                    to={`/agent/${event.sessionId}`}
                    className="mt-1 inline-block text-[11px] text-brand hover:underline"
                  >
                    查看对应对话
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
