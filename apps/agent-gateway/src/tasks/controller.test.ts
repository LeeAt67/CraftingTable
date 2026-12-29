import { describe, expect, it, vi } from "vitest";
import type { AgentTaskDetail } from "@craftingtable/agent-protocol";
import { RunManager } from "../runs/manager";
import { TaskController } from "./controller";

const detail: AgentTaskDetail = {
  task: {
    id: "task-1",
    title: "准备评审",
    goal: "整理材料",
    status: "in_progress",
    source: { type: "manual" },
    planRevision: 0,
    progressSummary: "已开始",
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
  actions: [],
};

describe("TaskController", () => {
  it("publishes task-update into the active Run journal with the next sequence", async () => {
    const manager = new RunManager();
    manager.begin({ runId: "run-1", sessionId: "session-1" });
    manager.publishEvent("run-1", {
      version: 1,
      id: "event-1",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-30T00:00:00.000Z",
      type: "run-start",
      data: {},
    });
    const client = {
      list: vi.fn(),
      create: vi.fn(),
      createFromSource: vi.fn(),
      get: vi.fn(async () => detail),
      update: vi.fn(async () => detail.task),
      createSession: vi.fn(),
    };
    const controller = new TaskController(client, manager);

    const updated = await controller.update("task-1", {
      progressSummary: "已开始",
    });

    expect(updated).toEqual(detail);
    expect(client.update).toHaveBeenCalledWith("task-1", {
      progressSummary: "已开始",
    });
    const run = manager.get("run-1")!;
    const entries = run.journal.replay();
    expect(entries).toHaveLength(2);
    const taskFrame = entries[1];
    expect(taskFrame.sequence).toBe(2);
    expect(taskFrame.sse).toContain("event: task-update");
    const data = JSON.parse(
      taskFrame.sse
        .split("\n")
        .find((line) => line.startsWith("data: "))!
        .slice(6),
    );
    expect(data).toMatchObject({
      seq: 2,
      type: "task-update",
      runId: "run-1",
      sessionId: "session-1",
      data: { id: "task-1" },
    });
  });

  it("does not fail an active Run when refresh metadata fails", async () => {
    const manager = new RunManager();
    manager.begin({ runId: "run-1", sessionId: "session-1" });
    const controller = new TaskController(
      {
        list: vi.fn(),
        create: vi.fn(),
        createFromSource: vi.fn(),
        get: vi.fn(async () => {
          throw new Error("offline");
        }),
        update: vi.fn(),
        createSession: vi.fn(),
      },
      manager,
    );

    await expect(
      controller.broadcastTaskUpdateById("task-1"),
    ).resolves.toBeUndefined();
  });
});
