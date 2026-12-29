import { defineTool, type ToolDefinition } from "@craftingtable/agent-tools";
import { z } from "zod";
import {
  MEMORY_KINDS,
  type MemoryClient,
  type MemoryKind,
} from "../memory/client";

export const MEMORY_WRITE_TOOL_NAME = "memory_write";
export const MEMORY_SEARCH_TOOL_NAME = "memory_search";
export const MEMORY_DELETE_TOOL_NAME = "memory_delete";

type MemoryToolClient = Pick<MemoryClient, "write" | "search" | "delete">;

const memoryKindSchema = z.enum(MEMORY_KINDS);

export function createMemoryTools(
  client: MemoryToolClient,
): ToolDefinition[] {
  return [
    defineTool({
      name: MEMORY_WRITE_TOOL_NAME,
      version: "1.0.0",
      description:
        "Save one durable memory for the current conversation session. Use only for stable preferences, facts, profile details, behaviors, or experiences explicitly useful in later runs.",
      inputSchema: z.object({
        kind: memoryKindSchema,
        content: z.string().min(1).max(2_000),
        key: z.string().min(1).max(64).optional(),
      }),
      sideEffect: true,
      idempotent: true,
      execute: async ({ kind, content, key }, context) => {
        const sessionId = requiredSessionId(context);
        return client.write({
          sessionId,
          runId: context.runId,
          kind,
          content,
          ...(key === undefined ? {} : { key }),
        });
      },
    }),
    defineTool({
      name: MEMORY_SEARCH_TOOL_NAME,
      version: "1.0.0",
      description:
        "Search durable memories saved for the current conversation session. Use when earlier session preferences, facts, or experiences could affect the answer.",
      inputSchema: z.object({
        query: z.string().min(1).max(500),
        kind: memoryKindSchema.optional(),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      sideEffect: false,
      idempotent: true,
      execute: async ({ query, kind, limit }, context) => {
        const sessionId = requiredSessionId(context);
        return {
          memories: await client.search({
            sessionId,
            query,
            ...(kind === undefined ? {} : { kind: kind as MemoryKind }),
            limit: limit ?? 5,
          }),
        };
      },
    }),
    defineTool({
      name: MEMORY_DELETE_TOOL_NAME,
      version: "1.0.0",
      description:
        "Permanently delete one remembered item from the current conversation session when the user corrects or withdraws it.",
      inputSchema: z.object({
        id: z.string().min(1),
      }),
      sideEffect: true,
      idempotent: true,
      execute: async ({ id }, context) => {
        const sessionId = requiredSessionId(context);
        await client.delete({ sessionId, id });
        return { deleted: true, id };
      },
    }),
  ];
}

function requiredSessionId(context: {
  sessionId?: string;
}): string {
  if (!context.sessionId) {
    throw new Error("Memory tools require an active session context");
  }
  return context.sessionId;
}
