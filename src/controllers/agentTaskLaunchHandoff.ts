export type AgentTaskLaunchStatus = "pending" | "failed";

export type AgentTaskLaunchHandoff = {
  taskId: string;
  sessionId: string;
  prompt: string;
  clientRequestId: string;
  status: AgentTaskLaunchStatus;
  createdAt: string;
};

const STORAGE_KEY = "craftingtable.agent-task-launch";

function launchStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) {
      return null;
    }
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isHandoff(value: unknown): value is AgentTaskLaunchHandoff {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.taskId === "string" &&
    typeof record.sessionId === "string" &&
    typeof record.prompt === "string" &&
    typeof record.clientRequestId === "string" &&
    (record.status === "pending" || record.status === "failed") &&
    typeof record.createdAt === "string"
  );
}

export function saveAgentTaskLaunchHandoff(
  handoff: AgentTaskLaunchHandoff,
): void {
  const storage = launchStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(handoff));
  } catch {
    // sessionStorage 不可写时仍可继续导航，首轮指令可在任务详情重新发送。
  }
}

export function readAgentTaskLaunchHandoff(
  taskId: string,
): AgentTaskLaunchHandoff | null {
  const storage = launchStorage();
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!isHandoff(parsed) || parsed.taskId !== taskId) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function updateAgentTaskLaunchHandoff(
  handoff: AgentTaskLaunchHandoff,
): void {
  saveAgentTaskLaunchHandoff(handoff);
}

export function clearAgentTaskLaunchHandoff(taskId?: string): void {
  const storage = launchStorage();
  if (!storage) {
    return;
  }
  try {
    if (taskId) {
      const existing = readAgentTaskLaunchHandoff(taskId);
      if (!existing) {
        return;
      }
    }
    storage.removeItem(STORAGE_KEY);
  } catch {
    // 清理失败不影响当前页面。
  }
}
