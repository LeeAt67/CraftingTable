import { MessageSquare } from "lucide-react";
import { NavLink } from "react-router-dom";
import type { AgentSession } from "@/models/agentContracts";

const recentSessionLimit = 4;

function formatSessionTime(value: string) {
  const date = new Date(value);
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

export function RecentAgentSessions({
  sessions,
  onNavigate,
}: {
  sessions: AgentSession[];
  onNavigate?: () => void;
}) {
  if (sessions.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="最近会话"
      className="flex min-h-0 flex-1 flex-col px-2"
    >
      <div className="mb-2 flex items-center justify-between px-2.5">
        <p className="text-[10px] font-medium text-textSecondary">最近会话</p>
        <NavLink
          to="/agent"
          aria-label="查看全部会话"
          onClick={onNavigate}
          className="text-[10px] text-textSecondary transition-colors hover:text-textPrimary"
        >
          全部
        </NavLink>
      </div>
      <nav
        aria-label="最近会话列表"
        className="min-h-0 flex-1 space-y-0.5 overflow-y-auto"
      >
        {sessions.slice(0, recentSessionLimit).map((session) => {
          const title = session.title || "未命名会话";
          return (
            <NavLink
              key={session.id}
              to={`/agent/${session.id}`}
              aria-label={title}
              onClick={onNavigate}
              className="flex h-8 min-w-0 items-center gap-2 rounded-lg px-2.5 text-textSecondary transition-colors hover:bg-surfaceSubtle hover:text-textPrimary"
            >
              <MessageSquare
                aria-hidden="true"
                size={14}
                className="shrink-0 opacity-70"
              />
              <span className="min-w-0 flex-1 truncate text-xs">{title}</span>
              <span className="shrink-0 text-[9px] tabular-nums text-textSecondary">
                {formatSessionTime(session.updatedAt)}
              </span>
            </NavLink>
          );
        })}
      </nav>
    </section>
  );
}
