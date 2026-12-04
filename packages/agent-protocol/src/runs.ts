import { z } from "zod";
import { AgentErrorSchema } from "./errors";
import { agentRunStatuses } from "./records";

export const agentStepKinds = ["model", "tool"] as const;

export const AgentRunSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  userMessageId: z.string().min(1),
  assistantMessageId: z.string().min(1),
  status: z.enum(agentRunStatuses),
  lastSequence: z.number().int().nonnegative(),
  finishReason: z.string().min(1).optional(),
  error: AgentErrorSchema.optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type AgentRun = z.infer<typeof AgentRunSchema>;

export const AgentStepSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  kind: z.enum(agentStepKinds),
  parentStepId: z.string().min(1).optional(),
  index: z.number().int().nonnegative(),
  status: z.enum(agentRunStatuses),
  errorCode: z.string().min(1).optional(),
  createdAt: z.string().min(1),
  finishedAt: z.string().min(1).optional(),
});

export type AgentStep = z.infer<typeof AgentStepSchema>;
