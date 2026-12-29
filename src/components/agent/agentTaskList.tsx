import { CalendarDays, FileText, ListTodo } from "lucide-react";
import { NavLink } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import {
  agentTaskStatusLabels,
  type AgentTask,
  type AgentTaskFilter,
  type AgentTaskStatus,
} from "@/models/agentTaskContracts";

const statusTone: Record<AgentTaskStatus, string> = {
  open: "border-border bg-surfaceSubtle text-textSecondary",
  in_progress: "border-brand/30 bg-brandSoft text-brand",
  waiting_for_approval: "border-destructive/30 bg-destructive/10 text-destructive",
  completed: "border-success/30 bg-success/10 text-success",
  cancelled: "border-border bg-surfaceSubtle text-textSecondary",
  archived: "border-border bg-surfaceSubtle text-textSecondary",
};

const filters: Array<{ value: AgentTaskFilter; label: string }> = [
  { value: "active", label: "进行中" },
  { value: "waiting_for_approval", label: "等待确认" },
  { value: "completed", label: "已完成" },
  { value: "closed", label: "已取消 / 已归档" },
  { value: "all", label: "全部" },
];

function formatTaskTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
  }).format(date);
}

function sourceText(task: AgentTask) {
  if (task.source.type === "today_item") {
    return `Today · ${task.source.label || task.source.excerpt || "今日事项"}`;
  }
  if (task.source.type === "doc") {
    return `文档 · ${task.source.label || task.source.excerpt || "文档"}`;
  }
  return "手动创建";
}

function planProgress(task: AgentTask) {
  if (!task.plan || task.plan.steps.length === 0) {
    return undefined;
  }
  const completed = task.plan.steps.filter(
    (step) => step.status === "completed",
  ).length;
  return `${completed}/${task.plan.steps.length} 步`;
}

export function AgentTaskList({
  tasks,
  filter,
  onFilterChange,
  pendingCounts = {},
}: {
  tasks: AgentTask[];
  filter: AgentTaskFilter;
  onFilterChange: (filter: AgentTaskFilter) => void;
  pendingCounts?: Record<string, number>;
}) {
  return (
    <section aria-label="任务列表" className="min-w-0 space-y-3">
      <div
        role="group"
        aria-label="任务筛选"
        className="flex min-w-0 flex-wrap gap-1.5"
      >
        {filters.map((item) => (
          <Button
            key={item.value}
            type="button"
            size="sm"
            variant={filter === item.value ? "default" : "ghost"}
            aria-pressed={filter === item.value}
            onClick={() => onFilterChange(item.value)}
            className="h-7 px-2.5 text-xs"
          >
            {item.label}
          </Button>
        ))}
      </div>

      {tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface/60 px-5 py-9 text-center">
          <div className="mx-auto grid size-10 place-items-center rounded-xl bg-brandSoft text-brand">
            <ListTodo aria-hidden="true" size={18} />
          </div>
          <p className="mt-3 text-sm font-medium text-textPrimary">
            当前筛选下没有任务
          </p>
          <p className="mt-1 text-xs leading-5 text-textSecondary">
            可以新建任务，或从 Today / Docs 把具体对象交给 Agent。
          </p>
        </div>
      ) : (
        <ul className="grid min-w-0 gap-2.5">
          {tasks.map((task) => {
            const progress = planProgress(task);
            const pending = pendingCounts[task.id] ?? 0;
            const sourceIcon =
              task.source.type === "doc" ? (
                <FileText aria-hidden="true" size={13} />
              ) : (
                <CalendarDays aria-hidden="true" size={13} />
              );
            return (
              <li key={task.id} className="min-w-0">
                <NavLink
                  to={`/agent/tasks/${task.id}`}
                  aria-label={task.title}
                  className="block min-w-0 rounded-xl border border-border/80 bg-surface px-3.5 py-3 transition-colors hover:border-brand/35 hover:bg-brandSoft/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words [overflow-wrap:anywhere] text-sm font-semibold leading-5 text-textPrimary">
                        {task.title}
                      </h2>
                      <p className="mt-1 line-clamp-2 break-words [overflow-wrap:anywhere] text-xs leading-5 text-textSecondary">
                        {task.goal}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                        statusTone[task.status],
                      )}
                    >
                      {agentTaskStatusLabels[task.status]}
                    </span>
                  </div>
                  <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-textSecondary">
                    <span className="flex min-w-0 items-center gap-1">
                      {sourceIcon}
                      <span className="truncate">{sourceText(task)}</span>
                    </span>
                    {progress && (
                      <span className="rounded-full bg-surfaceSubtle px-2 py-0.5 tabular-nums">
                        计划 {progress}
                      </span>
                    )}
                    {pending > 0 && (
                      <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive">
                        {pending} 项待确认
                      </span>
                    )}
                    <span className="ml-auto tabular-nums">
                      {formatTaskTime(task.updatedAt)}
                    </span>
                  </div>
                </NavLink>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
