import { PROPOSE_LOCAL_ACTION_TOOL_NAME } from "@craftingtable/agent-core";
import { defineTool, type ToolDefinition } from "@craftingtable/agent-tools";
import { z } from "zod";
import type { ActionBroker } from "../actions/broker";
import type { ActionController } from "../actions/controller";

export { PROPOSE_LOCAL_ACTION_TOOL_NAME };

export const proposeLocalActionInputSchema = z.object({
  actionKind: z
    .enum([
      "today.create_item",
      "today.update_item",
      "today.complete_item",
      "today.uncomplete_item",
      "today.delete_item",
      "today.restore_item",
      "docs.create_document",
      "docs.append_content",
    ])
    .describe("The controlled local write action to propose."),
  targetId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Existing Today item or Docs node ID for update/state/append actions."),
  expectedUpdatedAt: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Optional expected updatedAt version read earlier for optimistic concurrency."),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe("Short explanation shown to the user as the Agent suggestion reason."),
  itemKind: z
    .enum(["task", "event"])
    .optional()
    .describe("Today item kind for today.create_item. Defaults to task."),
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Title for a new Today item or document, or a new title for today.update_item."),
  description: z
    .string()
    .max(2000)
    .optional()
    .describe("Optional Today item description."),
  categoryId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Existing Today category ID."),
  startAt: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("ISO-8601 start timestamp for a Today event or planned task."),
  endAt: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("ISO-8601 end timestamp for a Today event."),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Calendar date in YYYY-MM-DD when relevant to the Today item."),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("IANA timezone such as Asia/Shanghai."),
  parentId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Existing folder ID for docs.create_document. Omit for root."),
  content: z
    .string()
    .max(200_000)
    .optional()
    .describe("Initial document content or exact text to append for Docs actions."),
});

export type ProposeLocalActionInput = z.infer<
  typeof proposeLocalActionInputSchema
>;

export function createProposeLocalActionTool(
  controller: Pick<ActionController, "propose">,
  broker: ActionBroker,
): ToolDefinition<ProposeLocalActionInput> {
  return defineTool<ProposeLocalActionInput>({
    name: PROPOSE_LOCAL_ACTION_TOOL_NAME,
    version: "1.0.0",
    description:
      "Propose one controlled local write to Today or Docs and wait for the user's decision. " +
      "Use one flat argument object; provide only fields relevant to actionKind. " +
      "Never invent action IDs, previews, versions, or results: the server builds the preview from real data. " +
      "The tool blocks until the user approves or rejects (or the target conflicts, the task is cancelled, or the run stops). " +
      "Only report success when the returned status is executed; rejected, conflict, failed, and cancelled mean no write succeeded. " +
      "On conflict, do not retry automatically or merge changes; explain that the user should ask you to inspect fresh data.",
    inputSchema: proposeLocalActionInputSchema,
    timeoutMs: null,
    sideEffect: true,
    idempotent: true,
    execute: async (input, context, signal) => {
      if (
        !context.sessionId ||
        !context.runId ||
        !context.invocationId ||
        !context.providerCallId
      ) {
        throw new Error("propose_local_action requires invocation context");
      }
      const action = await controller.propose({
        sessionId: context.sessionId,
        runId: context.runId,
        toolInvocationId: context.invocationId,
        idempotencyKey: `${context.runId}:${context.providerCallId}`,
        input,
      });
      if (action.status !== "pending") {
        return { status: action.status, action };
      }
      const decided = await broker.wait(
        {
          actionId: action.id,
          sessionId: context.sessionId,
          runId: context.runId,
          invocationId: context.invocationId,
        },
        signal,
      );
      return { status: decided.status, action: decided };
    },
  });
}
