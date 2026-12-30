import { z } from "zod";
import { AgentErrorSchema } from "./errors";
import {
  AgentActionSchema,
  AgentPlanSnapshotSchema,
  AgentTaskSchema,
  agentTerminalRunStatuses,
} from "./records";

export const agentEventTypes = [
  "run-start",
  "run-finish",
  "step-start",
  "step-finish",
  "step-error",
  "text-start",
  "text-delta",
  "text-end",
  "reasoning-start",
  "reasoning-delta",
  "reasoning-end",
  "skill-load-start",
  "skill-loaded",
  "skill-load-error",
  "plan-update",
  "task-update",
  "action-update",
  "tool-start",
  "tool-result",
  "tool-error",
  "usage",
  "error",
] as const;

export type AgentEventType = (typeof agentEventTypes)[number];

const knownAgentEventTypes = new Set<string>(agentEventTypes);

const agentEventEnvelopeShape = {
  version: z.literal(1),
  id: z.string().min(1),
  seq: z.number().int().positive(),
  sessionId: z.string().min(1),
  runId: z.string().min(1),
  traceId: z.string().min(1).optional(),
  stepId: z.string().min(1).optional(),
  timestamp: z.string().datetime({ offset: true }),
};

function defineAgentEventSchema<TType extends AgentEventType, TData>(
  type: TType,
  data: z.ZodType<TData>,
) {
  return z.object({
    ...agentEventEnvelopeShape,
    type: z.literal(type),
    data,
  });
}

const emptyDataSchema = z.object({});

const runStartDataSchema = z.object({
  userMessageId: z.string().min(1).optional(),
  assistantMessageId: z.string().min(1).optional(),
});

const runFinishDataSchema = z.object({
  status: z.enum(agentTerminalRunStatuses),
  finishReason: z.string().min(1).optional(),
  error: AgentErrorSchema.optional(),
});

const stepStartDataSchema = z.object({
  kind: z.enum(["model", "tool"]),
  index: z.number().int().nonnegative(),
});

const stepFinishDataSchema = z.object({
  kind: z.enum(["model", "tool"]),
  finishReason: z.string().min(1).optional(),
});

const stepErrorDataSchema = z.object({
  error: AgentErrorSchema,
});

const textDeltaDataSchema = z.object({
  text: z.string(),
});

const skillLoadStartDataSchema = z.object({
  skillName: z.string().min(1),
  skillVersion: z.string().min(1).optional(),
});

const skillLoadedDataSchema = z.object({
  activationId: z.string().min(1),
  skillName: z.string().min(1),
  skillVersion: z.string().min(1),
  allowedTools: z.array(z.string().min(1)),
});

const skillLoadErrorDataSchema = z.object({
  skillName: z.string().min(1),
  error: AgentErrorSchema,
});

const toolStartDataSchema = z.object({
  invocationId: z.string().min(1),
  providerCallId: z.string().min(1),
  toolName: z.string().min(1),
  toolVersion: z.string().min(1),
  skillName: z.string().min(1).optional(),
  skillVersion: z.string().min(1).optional(),
  arguments: z.unknown(),
});

const toolResultDataSchema = z.object({
  invocationId: z.string().min(1),
  result: z.unknown(),
  truncated: z.boolean(),
  encodedBytes: z.number().int().nonnegative(),
});

const toolErrorDataSchema = z.object({
  invocationId: z.string().min(1),
  error: AgentErrorSchema,
  truncated: z.boolean(),
  encodedBytes: z.number().int().nonnegative(),
});

const usageDataSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative().optional(),
  reasoningTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
});

const errorDataSchema = z.object({
  error: AgentErrorSchema,
});

const knownAgentEventSchemas = [
  defineAgentEventSchema("run-start", runStartDataSchema),
  defineAgentEventSchema("run-finish", runFinishDataSchema),
  defineAgentEventSchema("step-start", stepStartDataSchema),
  defineAgentEventSchema("step-finish", stepFinishDataSchema),
  defineAgentEventSchema("step-error", stepErrorDataSchema),
  defineAgentEventSchema("text-start", emptyDataSchema),
  defineAgentEventSchema("text-delta", textDeltaDataSchema),
  defineAgentEventSchema("text-end", emptyDataSchema),
  defineAgentEventSchema("reasoning-start", emptyDataSchema),
  defineAgentEventSchema("reasoning-delta", textDeltaDataSchema),
  defineAgentEventSchema("reasoning-end", emptyDataSchema),
  defineAgentEventSchema("skill-load-start", skillLoadStartDataSchema),
  defineAgentEventSchema("skill-loaded", skillLoadedDataSchema),
  defineAgentEventSchema("skill-load-error", skillLoadErrorDataSchema),
  defineAgentEventSchema("plan-update", AgentPlanSnapshotSchema),
  defineAgentEventSchema("task-update", AgentTaskSchema),
  defineAgentEventSchema("action-update", AgentActionSchema),
  defineAgentEventSchema("tool-start", toolStartDataSchema),
  defineAgentEventSchema("tool-result", toolResultDataSchema),
  defineAgentEventSchema("tool-error", toolErrorDataSchema),
  defineAgentEventSchema("usage", usageDataSchema),
  defineAgentEventSchema("error", errorDataSchema),
] as const;

export const KnownAgentEventSchema = z.discriminatedUnion(
  "type",
  knownAgentEventSchemas,
);

export type KnownAgentEvent = z.infer<typeof KnownAgentEventSchema>;

const unknownAgentEventSchema = z
  .object({
    ...agentEventEnvelopeShape,
    type: z.string().min(1),
    data: z.unknown(),
  })
  .refine((event) => !knownAgentEventTypes.has(event.type), {
    path: ["type"],
    message: "Known event types must use their declared data schema",
  });

export type UnknownAgentEvent = z.infer<typeof unknownAgentEventSchema>;
export type AgentEvent = KnownAgentEvent | UnknownAgentEvent;

export const AgentEventSchema = z.union([
  KnownAgentEventSchema,
  unknownAgentEventSchema,
]);

export function isKnownAgentEvent(
  event: AgentEvent,
): event is KnownAgentEvent {
  return knownAgentEventTypes.has(event.type);
}

export function parseAgentEvent(input: unknown): AgentEvent {
  return AgentEventSchema.parse(input);
}

export const invalidAgentEvent = (
  message: string,
  details?: Record<string, unknown>,
) => ({
  code: "PROTOCOL_INVALID_EVENT" as const,
  kind: "protocol" as const,
  message,
  retryable: false as const,
  ...(details ? { details } : {}),
});
