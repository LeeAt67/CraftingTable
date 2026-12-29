import type {
  AgentTask,
  AgentTaskDetail,
  AgentTaskEvent,
  AgentTaskSource,
} from "@craftingtable/agent-protocol";

export type {
  AgentTask,
  AgentTaskDetail,
  AgentTaskEvent,
  AgentTaskSource,
};

export type AgentTaskStatus = AgentTask["status"];

export type AgentTaskFilter =
  | "active"
  | "waiting_for_approval"
  | "completed"
  | "closed"
  | "all";

export type AgentTaskUpdateInput = {
  title?: string;
  progressSummary?: string;
  status?: "open" | "completed" | "cancelled" | "archived";
};

export type AgentTaskSourceInput =
  | {
      type: "today_item";
      id: string;
      date?: string;
      timezone?: string;
    }
  | {
      type: "doc";
      id: string;
      selection?: { text: string };
    };

export type AgentTaskCreateFromSourceInput = {
  source: AgentTaskSourceInput;
  instruction?: string;
  clientRequestId?: string;
};

export type TodayItemSourceSnapshot = {
  type?: string;
  id?: string;
  title?: string;
  kind?: string;
  status?: string;
  date?: string;
  timezone?: string;
  description?: string;
  descriptionTruncated?: boolean;
  startAt?: string;
  endAt?: string;
  updatedAt?: string;
};

export type DocSourceSnapshot = {
  type?: string;
  id?: string;
  title?: string;
  updatedAt?: string;
  hasSelection?: boolean;
  selectedText?: string;
  excerpt?: string;
  truncated?: boolean;
};

export function taskSourceSnapshot(
  source: AgentTaskSource,
): Record<string, unknown> | null {
  if (
    source.snapshot === null ||
    typeof source.snapshot !== "object" ||
    Array.isArray(source.snapshot)
  ) {
    return null;
  }
  return source.snapshot as Record<string, unknown>;
}

export const agentTaskStatusLabels: Record<AgentTaskStatus, string> = {
  open: "待处理",
  in_progress: "进行中",
  waiting_for_approval: "等待确认",
  completed: "已完成",
  cancelled: "已取消",
  archived: "已归档",
};

export function taskMatchesFilter(
  task: AgentTask,
  filter: AgentTaskFilter,
): boolean {
  switch (filter) {
    case "active":
      return (
        task.status === "open" ||
        task.status === "in_progress" ||
        task.status === "waiting_for_approval"
      );
    case "waiting_for_approval":
      return task.status === "waiting_for_approval";
    case "completed":
      return task.status === "completed";
    case "closed":
      return task.status === "cancelled" || task.status === "archived";
    case "all":
      return true;
  }
}
