import type {
  AgentSession,
  AgentTask,
  AgentTaskDetail,
} from "@craftingtable/agent-protocol";
import type { RunManager } from "../runs/manager";
import type {
  TaskCreateFromSourceInput,
  TaskClient,
  TaskListInput,
  TaskUpdateInput,
} from "./client";

type TaskClientPort = Pick<
  TaskClient,
  "list" | "create" | "createFromSource" | "get" | "update" | "createSession"
>;

export class TaskController {
  private manager?: RunManager;

  constructor(
    private readonly client: TaskClientPort,
    manager?: RunManager,
  ) {
    this.manager = manager;
  }

  setManager(manager: RunManager): void {
    this.manager = manager;
  }

  list(input: TaskListInput = {}): Promise<AgentTask[]> {
    return this.client.list(input);
  }

  create(input: { title: string; goal: string }): Promise<{ task: AgentTask }> {
    return this.client.create(input).then((task) => ({ task }));
  }

  createFromSource(
    input: TaskCreateFromSourceInput,
  ): Promise<{ task: AgentTask; session: AgentSession }> {
    return this.client.createFromSource(input);
  }

  get(taskId: string): Promise<AgentTaskDetail> {
    return this.client.get(taskId);
  }

  async update(
    taskId: string,
    input: TaskUpdateInput,
  ): Promise<AgentTaskDetail> {
    const task = await this.client.update(taskId, input);
    const detail = await this.client.get(taskId);
    this.broadcastTaskUpdate(detail);
    return detail;
  }

  async createSession(
    taskId: string,
    input: { clientRequestId: string },
  ): Promise<{ task: AgentTask; session: AgentTaskDetail["sessions"][number] }> {
    return this.client.createSession(taskId, input);
  }

  async broadcastTaskUpdateById(taskId: string): Promise<void> {
    if (!this.manager) {
      return;
    }
    try {
      const detail = await this.client.get(taskId);
      this.broadcastTaskUpdate(detail);
    } catch {
      // A late task-update projection must not fail the active Run.
    }
  }

  broadcastTaskUpdate(detail: AgentTaskDetail): void {
    if (!this.manager) {
      return;
    }
    for (const session of detail.sessions) {
      const run = this.manager.activeForSession(session.id);
      if (!run || run.journal.isClosed) {
        continue;
      }
      this.manager.publishEvent(run.runId, {
        version: 1 as const,
        id: globalThis.crypto.randomUUID(),
        sessionId: session.id,
        runId: run.runId,
        timestamp: new Date().toISOString(),
        type: "task-update" as const,
        data: detail.task,
      });
    }
  }
}

export type { TaskClientPort };
