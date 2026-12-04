import { z } from "zod";
import {
  agentRunStatuses,
  toolInvocationStatuses,
} from "./records";

export const runProductPartSchema = z.object({
  type: z.literal("data-craftingtable-run"),
  data: z.object({
    runId: z.string().min(1),
    status: z.enum(agentRunStatuses),
  }),
});

export const toolProductPartSchema = z.object({
  type: z.literal("data-craftingtable-tool"),
  data: z.object({
    invocationId: z.string().min(1),
    runId: z.string().min(1),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    skillName: z.string().optional(),
    skillVersion: z.string().optional(),
    status: z.enum(toolInvocationStatuses),
    errorCode: z.string().min(1).optional(),
    truncated: z.boolean().optional(),
    encodedBytes: z.number().int().nonnegative().optional(),
  }),
});

export const errorProductPartSchema = z.object({
  type: z.literal("data-craftingtable-error"),
  data: z.object({
    runId: z.string().min(1),
    code: z.string().min(1),
    message: z.string(),
    retryable: z.boolean(),
  }),
});

export const ProductPartSchema = z.discriminatedUnion("type", [
  runProductPartSchema,
  toolProductPartSchema,
  errorProductPartSchema,
]);

export type ProductPart = z.infer<typeof ProductPartSchema>;
export type ProductPartType = ProductPart["type"];

export const productPartTypes = [
  "data-craftingtable-run",
  "data-craftingtable-tool",
  "data-craftingtable-error",
] as const satisfies readonly ProductPartType[];
