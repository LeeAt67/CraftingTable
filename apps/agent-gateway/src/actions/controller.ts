import type {
  AgentAction,
  AgentActionDecision,
} from "@craftingtable/agent-protocol";
import type { RunManager } from "../runs/manager";
import type { TaskController } from "../tasks/controller";
import type { ActionBroker } from "./broker";
import type {
  ActionClient,
  ActionListInput,
  ProposeActionInput,
} from "./client";

type ActionClientPort = Pick<
  ActionClient,
  "propose" | "list" | "get" | "decide" | "undo"
>;

type TaskControllerPort = Pick<TaskController, "get" | "broadcastTaskUpdate">;

export class ActionController {
  private manager?: RunManager;
  private broker?: ActionBroker;
  private taskController?: TaskControllerPort;

  constructor(private readonly client: ActionClientPort) {}

  setManager(manager: RunManager): void {
    this.manager = manager;
  }

  setBroker(broker: ActionBroker): void {
    this.broker = broker;
  }

  setTaskController(controller: TaskControllerPort): void {
    this.taskController = controller;
  }

  list(input: ActionListInput = {}): Promise<AgentAction[]> {
    return this.client.list(input);
  }

  get(actionId: string): Promise<AgentAction> {
    return this.client.get(actionId);
  }

  async propose(input: ProposeActionInput): Promise<AgentAction> {
    const action = await this.client.propose(input);
    await this.announce(action);
    return action;
  }

  async decide(
    actionId: string,
    decision: AgentActionDecision,
  ): Promise<AgentAction> {
    const action = await this.client.decide(actionId, decision);
    try {
      await this.announce(action);
    } finally {
      this.wake(action);
    }
    return action;
  }

  async undo(actionId: string): Promise<AgentAction> {
    const action = await this.client.undo(actionId);
    await this.announce(action);
    return action;
  }

  private wake(action: AgentAction): void {
    if (!this.broker) {
      return;
    }
    if (action.runId && this.manager) {
      const run = this.manager.get(action.runId);
      if (!run || run.journal.isClosed) {
        return;
      }
    }
    this.broker.resolve(action);
  }

  private async announce(action: AgentAction): Promise<void> {
    if (!this.manager) {
      return;
    }
    const sessionIds = new Set<string>([action.sessionId]);
    if (action.taskId && this.taskController) {
      try {
        const detail = await this.taskController.get(action.taskId);
        for (const session of detail.sessions) {
          sessionIds.add(session.id);
        }
        this.taskController.broadcastTaskUpdate(detail);
      } catch {
        // A late task projection must not fail the action response.
      }
    }
    for (const sessionId of sessionIds) {
      const run = this.manager.activeForSession(sessionId);
      if (!run || run.journal.isClosed) {
        continue;
      }
      this.manager.publishEvent(run.runId, {
        version: 1 as const,
        id: globalThis.crypto.randomUUID(),
        sessionId,
        runId: run.runId,
        timestamp: new Date().toISOString(),
        type: "action-update" as const,
        data: action,
      });
    }
  }
}
