import { describe, expect, it, vi } from "vitest";
import type {
  AgentAction,
  AgentTaskDetail,
} from "@craftingtable/agent-protocol";
import { RunManager } from "../runs/manager";
import { TaskController } from "../tasks/controller";
import { ActionBroker } from "./broker";
import { ActionController } from "./controller";

const pendingAction: AgentAction = {
  id: "action-1",
  taskId: "task-1",
  sessionId: "session-1",
  runId: "run-1",
  kind: "today.complete_item",
  input: { actionKind: "today.complete_item", reason: "完成它" },
  preview: { title: "完成事项：准备评审" },
  riskLevel: "medium",
  status: "pending",
  idempotencyKey: "run-1:call-1",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

const detail: AgentTaskDetail = {
  task: {
    id: "task-1",
    title: "准备评审",
    goal: "整理材料",
    status: "in_progress",
    source: { type: "manual" },
    planRevision: 0,
    progressSummary: "",
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:01.000Z",
  },
  sessions: [
    {
      id: "session-1",
      title: "新会话",
      taskId: "task-1",
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:01.000Z",
    },
  ],
  events: [],
  actions: [pendingAction],
};

function createTaskController(manager: RunManager): TaskController {
  return new TaskController(
    {
      list: vi.fn(),
      create: vi.fn(),
      createFromSource: vi.fn(),
      get: vi.fn(async () => detail),
      update: vi.fn(),
      createSession: vi.fn(),
    } as never,
    manager,
  );
}

describe("ActionController", () => {
  it("decides, broadcasts action and task snapshots, and wakes the waiting Run", async () => {
    const manager = new RunManager();
    manager.begin({ runId: "run-1", sessionId: "session-1" });
    const broker = new ActionBroker();
    const executed = { ...pendingAction, status: "executed" as const };
    const client = {
      propose: vi.fn(),
      list: vi.fn(),
      get: vi.fn(),
      decide: vi.fn(async () => executed),
      undo: vi.fn(),
    };
    const controller = new ActionController(client);
    controller.setManager(manager);
    controller.setBroker(broker);
    controller.setTaskController(createTaskController(manager));
    const waiting = broker.wait(
      {
        actionId: "action-1",
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
      },
      new AbortController().signal,
    );

    const decided = await controller.decide("action-1", "approve");

    expect(decided).toEqual(executed);
    await expect(waiting).resolves.toEqual(executed);
    expect(client.decide).toHaveBeenCalledWith("action-1", "approve");
    const entries = manager.get("run-1")!.journal.replay();
    expect(entries.map((entry) => entry.sse.split("\n")[0])).toEqual([
      "event: task-update",
      "event: action-update",
    ]);
    expect(entries.map((entry) => entry.sequence)).toEqual([1, 2]);
    expect(entries[1].sse).toContain('"status":"executed"');
  });

  it("broadcasts undo without requiring an active Run", async () => {
    const manager = new RunManager();
    manager.begin({ runId: "run-1", sessionId: "session-1" });
    const undone = { ...pendingAction, status: "undone" as const };
    const client = {
      propose: vi.fn(),
      list: vi.fn(),
      get: vi.fn(),
      decide: vi.fn(async () => undone),
      undo: vi.fn(async () => undone),
    };
    const controller = new ActionController(client);
    controller.setManager(manager);
    controller.setBroker(new ActionBroker());
    controller.setTaskController(createTaskController(manager));

    await expect(controller.undo("action-1")).resolves.toEqual(undone);
    expect(
      manager
        .get("run-1")!
        .journal.replay()
        .some((entry) => entry.sse.includes("event: action-update")),
    ).toBe(true);

    manager.complete("run-1");
    await expect(controller.decide("action-1", "reject")).resolves.toEqual(
      undone,
    );
  });

  it("announces a proposed action and handles missing Task projections", async () => {
    const manager = new RunManager();
    manager.begin({ runId: "run-1", sessionId: "session-1" });
    const client = {
      propose: vi.fn(async () => pendingAction),
      list: vi.fn(async () => [pendingAction]),
      get: vi.fn(async () => pendingAction),
      decide: vi.fn(),
      undo: vi.fn(),
    };
    const controller = new ActionController(client);
    controller.setManager(manager);
    controller.setBroker(new ActionBroker());
    controller.setTaskController({
      get: vi.fn(async () => {
        throw new Error("task unavailable");
      }),
      broadcastTaskUpdate: vi.fn(),
    });

    await expect(
      controller.propose({
        sessionId: "session-1",
        runId: "run-1",
        idempotencyKey: "run-1:call-1",
        input: {
          actionKind: "today.complete_item",
          reason: "完成它",
        },
      }),
    ).resolves.toEqual(pendingAction);
    await expect(controller.list()).resolves.toEqual([pendingAction]);
    await expect(controller.get("action-1")).resolves.toEqual(pendingAction);
    expect(manager.get("run-1")!.journal.replay()[0].sse).toContain(
      "event: action-update",
    );
  });
});
