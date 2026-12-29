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
