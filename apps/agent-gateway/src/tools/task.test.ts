import { describe, expect, it, vi } from "vitest";
import { toModelToolDefinition } from "@craftingtable/agent-core";
import { createTaskTools, UPDATE_TASK_PROGRESS_TOOL_NAME } from "./task";

describe("task tools", () => {
  it("exposes a flat summary schema without ownership fields", () => {
    const tools = createTaskTools(
      { update: vi.fn() },
      { getSession: vi.fn() },
    );
    const tool = tools.find((item) => item.name === UPDATE_TASK_PROGRESS_TOOL_NAME)!;
    const schema = JSON.stringify(toModelToolDefinition(tool).inputSchema);
    expect(schema).not.toContain("anyOf");
    expect(schema).not.toContain("oneOf");
    expect(schema).not.toContain("sessionId");
    expect(schema).not.toContain("runId");
    expect(tool.inputSchema.safeParse({ summary: "x".repeat(501) }).success).toBe(
      false,
    );
  });

  it("updates only the bound Task progress through the controller", async () => {
    const controller = {
      update: vi.fn(async () => ({
        task: {
          id: "task-1",
          title: "准备评审",
          goal: "整理材料",
          status: "in_progress" as const,
          source: { type: "manual" as const },
          planRevision: 0,
          progressSummary: "已确认范围",
          createdAt: "2026-12-30T00:00:00.000Z",
          updatedAt: "2026-12-30T00:00:01.000Z",
        },
        sessions: [],
        events: [],
        actions: [],
      })),
    };
    const store = {
      getSession: vi.fn(async () => ({
        session: {
          id: "session-1",
          title: "任务会话",
          taskId: "task-1",
          createdAt: "2026-12-30T00:00:00.000Z",
          updatedAt: "2026-12-30T00:00:01.000Z",
        },
        messages: [],
        messageParts: [],
        toolInvocations: [],
        activeRun: null,
        nextMessageCursor: null,
      })),
    };
    const tool = createTaskTools(controller, store)[0];
    const result = await tool.execute(
      { summary: "已确认范围" },
      { sessionId: "session-1", runId: "run-1", permissions: [] },
      new AbortController().signal,
    );
    expect(controller.update).toHaveBeenCalledWith("task-1", {
      progressSummary: "已确认范围",
    });
    expect(result).toMatchObject({
      task: { id: "task-1", progressSummary: "已确认范围" },
    });
  });

  it("rejects normal chat sessions", async () => {
    const tool = createTaskTools(
      { update: vi.fn() },
      {
        getSession: vi.fn(async () => ({
          session: {
            id: "session-1",
            title: "普通对话",
            createdAt: "2026-12-30T00:00:00.000Z",
            updatedAt: "2026-12-30T00:00:00.000Z",
          },
          messages: [],
          messageParts: [],
          toolInvocations: [],
          activeRun: null,
          nextMessageCursor: null,
        })),
      },
    )[0];
    await expect(
      tool.execute(
        { summary: "进度" },
        { sessionId: "session-1", runId: "run-1", permissions: [] },
        new AbortController().signal,
      ),
    ).rejects.toThrow("only available in a Task session");
  });
});
