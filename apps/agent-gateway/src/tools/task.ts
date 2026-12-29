import type { AgentStore } from "@craftingtable/agent";
import { defineTool, type ToolDefinition } from "@craftingtable/agent-tools";
import { z } from "zod";
import type { TaskController } from "../tasks/controller";

export const UPDATE_TASK_PROGRESS_TOOL_NAME = "update_task_progress";

export function createTaskTools(
  controller: Pick<TaskController, "update">,
  store: Pick<AgentStore, "getSession">,
): ToolDefinition[] {
  return [
    defineTool({
      name: UPDATE_TASK_PROGRESS_TOOL_NAME,
      version: "1.0.0",
      description:
        "Update the user-visible progress summary of the Task bound to the current session. Use only for a brief factual progress update; never mark the Task completed, cancelled, or archived.",
      inputSchema: z.object({
        summary: z.string().trim().min(1).max(500),
      }),
      sideEffect: true,
      idempotent: true,
      execute: async ({ summary }, context) => {
        const sessionId = context.sessionId;
        if (!sessionId) {
          throw new Error("Task tools require an active session context");
        }
        const session = await store.getSession({ sessionId });
        const taskId = session.session.taskId;
        if (!taskId) {
          throw new Error("update_task_progress is only available in a Task session");
        }
        const detail = await controller.update(taskId, {
          progressSummary: summary,
        });
        return { task: detail.task };
      },
    }),
  ];
}
