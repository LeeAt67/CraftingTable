import { z } from "zod";
import { AgentProtocolErrorSchema } from "./errors";

export const agentRunStatuses = [
  "running",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;

export const agentTerminalRunStatuses = [
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;

export const agentMessageStatuses = [
  "streaming",
  "complete",
  "cancelled",
  "failed",
  "interrupted",
] as const;

export const toolInvocationStatuses = [
  "running",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;

export const agentPlanStepStatuses = [
  "pending",
  "in_progress",
  "completed",
  "failed",
  "skipped",
] as const;

export const AgentPlanStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.enum(agentPlanStepStatuses),
});

export type AgentPlanStep = z.infer<typeof AgentPlanStepSchema>;

export const AgentPlanSnapshotSchema = z
  .object({
    planId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    explanation: z.string(),
    steps: z.array(AgentPlanStepSchema).min(1).max(8),
  })
  .superRefine((plan, context) => {
    const seen = new Set<string>();
    plan.steps.forEach((step, index) => {
      if (seen.has(step.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["steps", index, "id"],
          message: "Plan step IDs must be unique",
        });
      }
      seen.add(step.id);
    });
  });

export type AgentPlanSnapshot = z.infer<typeof AgentPlanSnapshotSchema>;

export const AgentSessionSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  taskId: z.string().min(1).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type AgentSession = z.infer<typeof AgentSessionSchema>;

export const agentTaskStatuses = [
  "open",
  "in_progress",
  "waiting_for_approval",
  "completed",
  "cancelled",
  "archived",
] as const;

export const agentTaskSourceTypes = [
  "today_item",
  "doc",
  "manual",
] as const;

export const AgentTaskSourceSchema = z.object({
  type: z.enum(agentTaskSourceTypes),
  id: z.string().min(1).optional(),
  version: z.string().min(1).optional(),
  label: z.string().optional(),
  excerpt: z.string().optional(),
  snapshot: z.unknown().optional(),
  available: z.boolean().optional(),
});

export type AgentTaskSource = z.infer<typeof AgentTaskSourceSchema>;

export const AgentTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  goal: z.string(),
  status: z.enum(agentTaskStatuses),
  source: AgentTaskSourceSchema,
  primarySessionId: z.string().min(1).optional(),
  plan: AgentPlanSnapshotSchema.optional(),
  planRevision: z.number().int().nonnegative(),
  progressSummary: z.string(),
  result: z.unknown().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  completedAt: z.string().min(1).optional(),
  archivedAt: z.string().min(1).optional(),
});

export type AgentTask = z.infer<typeof AgentTaskSchema>;

export const AgentTaskEventSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  actionId: z.string().min(1).optional(),
  type: z.string().min(1),
  payload: z.record(z.unknown()),
  createdAt: z.string().min(1),
});

export type AgentTaskEvent = z.infer<typeof AgentTaskEventSchema>;

export const agentActionKinds = [
  "today.create_item",
  "today.update_item",
  "today.complete_item",
  "today.uncomplete_item",
  "today.delete_item",
  "today.restore_item",
  "docs.create_document",
  "docs.append_content",
] as const;

export type AgentActionKind = (typeof agentActionKinds)[number];

export const agentActionStatuses = [
  "pending",
  "executed",
  "rejected",
  "conflict",
  "failed",
  "cancelled",
  "undone",
  "undo_failed",
] as const;

export type AgentActionStatus = (typeof agentActionStatuses)[number];

export const agentActionRiskLevels = ["low", "medium", "high"] as const;

export type AgentActionRiskLevel = (typeof agentActionRiskLevels)[number];

export const agentActionTargetTypes = [
  "today_item",
  "doc_node",
  "memory",
  "none",
] as const;

export type AgentActionTargetType =
  (typeof agentActionTargetTypes)[number];

export const agentActionDecisions = ["approve", "reject"] as const;

export type AgentActionDecision = (typeof agentActionDecisions)[number];

export const AgentActionChangeSchema = z
  .object({
    field: z.string().min(1),
    label: z.string(),
    before: z.string(),
    after: z.string(),
  })
  .passthrough();

export type AgentActionChange = z.infer<typeof AgentActionChangeSchema>;

export const AgentActionDiffLineSchema = z
  .object({
    kind: z.enum(["added", "removed"]),
    text: z.string(),
  })
  .passthrough();

export type AgentActionDiffLine = z.infer<typeof AgentActionDiffLineSchema>;

export const AgentActionPreviewSchema = z
  .object({
    title: z.string(),
    targetLabel: z.string().optional(),
    changes: z.array(AgentActionChangeSchema).optional(),
    diff: z.array(AgentActionDiffLineSchema).optional(),
    impact: z.string().optional(),
    snapshot: z.unknown().optional(),
  })
  .passthrough();

export type AgentActionPreview = z.infer<typeof AgentActionPreviewSchema>;

export const AgentActionErrorSchema = z
  .object({
    code: z.string().min(1),
    message: z.string(),
  })
  .passthrough();

export type AgentActionError = z.infer<typeof AgentActionErrorSchema>;

export const AgentActionExecutionResultSchema = z
  .object({
    targetType: z.string().min(1),
    targetId: z.string().min(1),
    version: z.string().min(1),
    summary: z.string(),
    item: z.unknown().optional(),
    content: z.string().optional(),
  })
  .passthrough();

export type AgentActionExecutionResult = z.infer<
  typeof AgentActionExecutionResultSchema
>;

export const AgentActionUndoResultSchema = z
  .object({
    targetType: z.string().min(1),
    targetId: z.string().min(1),
    version: z.string().min(1),
    summary: z.string(),
  })
  .passthrough();

export type AgentActionUndoResult = z.infer<
  typeof AgentActionUndoResultSchema
>;

export const AgentActionUndoPayloadSchema = z
  .object({
    undoable: z.boolean(),
    targetType: z.string().min(1),
    targetId: z.string().min(1),
    version: z.string().min(1),
  })
  .passthrough();

export type AgentActionUndoPayload = z.infer<
  typeof AgentActionUndoPayloadSchema
>;

export const AgentActionSchema = z
  .object({
    id: z.string().min(1),
    taskId: z.string().min(1).optional(),
    sessionId: z.string().min(1),
    runId: z.string().min(1).optional(),
    toolInvocationId: z.string().min(1).optional(),
    kind: z.enum(agentActionKinds),
    targetType: z.enum(agentActionTargetTypes).optional(),
    targetId: z.string().min(1).optional(),
    expectedVersion: z.string().min(1).optional(),
    input: z.record(z.unknown()),
    preview: AgentActionPreviewSchema,
    riskLevel: z.enum(agentActionRiskLevels),
    status: z.enum(agentActionStatuses),
    idempotencyKey: z.string().min(1),
    result: AgentActionExecutionResultSchema.optional(),
    undo: AgentActionUndoPayloadSchema.optional(),
    undoResult: AgentActionUndoResultSchema.optional(),
    error: AgentActionErrorSchema.optional(),
    decidedAt: z.string().min(1).optional(),
    executedAt: z.string().min(1).optional(),
    undoneAt: z.string().min(1).optional(),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .passthrough();

export type AgentAction = z.infer<typeof AgentActionSchema>;

export const AgentTaskDetailSchema = z.object({
  task: AgentTaskSchema,
  sessions: z.array(AgentSessionSchema),
  events: z.array(AgentTaskEventSchema),
  actions: z.array(AgentActionSchema),
});

export type AgentTaskDetail = z.infer<typeof AgentTaskDetailSchema>;

export const AgentMessageSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  role: z.enum(["user", "assistant"]),
  status: z.enum(agentMessageStatuses),
  activeRunId: z.string().min(1).optional(),
  userMessageId: z.string().min(1).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type AgentMessage = z.infer<typeof AgentMessageSchema>;

const messagePartBaseShape = {
  id: z.string().min(1),
  messageId: z.string().min(1),
  runId: z.string().min(1).optional(),
  index: z.number().int().nonnegative(),
  status: z.enum(agentMessageStatuses),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
};

const textPartSchema = z.object({
  ...messagePartBaseShape,
  type: z.literal("text"),
  content: z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
});

const reasoningPartSchema = z.object({
  ...messagePartBaseShape,
  type: z.literal("reasoning"),
  content: z.object({
    type: z.literal("reasoning"),
    text: z.string(),
  }),
});

const errorPartSchema = z.object({
  ...messagePartBaseShape,
  type: z.literal("error"),
  content: z.object({
    type: z.literal("error"),
    error: AgentProtocolErrorSchema,
  }),
});

const toolPartSchema = z.object({
  ...messagePartBaseShape,
  type: z.literal("tool"),
  content: z.object({
    type: z.literal("tool"),
    providerCallId: z.string().min(1),
    toolName: z.string().min(1),
    toolVersion: z.string().min(1),
    skillName: z.string().optional(),
    skillVersion: z.string().optional(),
    arguments: z.unknown(),
    result: z.unknown().optional(),
    truncated: z.boolean().optional(),
  }),
});

const planPartSchema = z.object({
  ...messagePartBaseShape,
  type: z.literal("plan"),
  content: z.object({
    type: z.literal("plan"),
    plan: AgentPlanSnapshotSchema,
  }),
});

export const MessagePartSchema = z.discriminatedUnion("type", [
  textPartSchema,
  reasoningPartSchema,
  errorPartSchema,
  toolPartSchema,
  planPartSchema,
]);

export type MessagePart = z.infer<typeof MessagePartSchema>;

export const ToolInvocationRecordSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  providerCallId: z.string().min(1),
  toolName: z.string().min(1),
  toolVersion: z.string().min(1),
  skillName: z.string(),
  skillVersion: z.string(),
  arguments: z.unknown(),
  result: z.unknown().optional(),
  status: z.enum(toolInvocationStatuses),
  isError: z.boolean(),
  truncated: z.boolean(),
  encodedBytes: z.number().int().nonnegative(),
  errorCode: z.string().min(1).optional(),
  stepIndex: z.number().int().nonnegative().optional(),
});

export type ToolInvocationRecord = z.infer<typeof ToolInvocationRecordSchema>;

export const skillActivationStatuses = [
  "loading",
  "active",
  "failed",
] as const;

export const SkillActivationSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  stepId: z.string().min(1).optional(),
  skillName: z.string().min(1),
  skillVersion: z.string().min(1),
  status: z.enum(skillActivationStatuses),
  allowedTools: z.array(z.string().min(1)),
  errorCode: z.string().min(1).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type SkillActivation = z.infer<typeof SkillActivationSchema>;

export const ActiveRunSchema = z.object({
  runId: z.string().min(1),
  userMessageId: z.string().min(1).optional(),
  assistantMessageId: z.string().min(1).optional(),
  status: z.enum(agentRunStatuses),
  lastSequence: z.number().int().nonnegative(),
});

export type ActiveRun = z.infer<typeof ActiveRunSchema>;

export const SessionDetailSchema = z.object({
  session: AgentSessionSchema,
  messages: z.array(AgentMessageSchema),
  messageParts: z.array(MessagePartSchema),
  toolInvocations: z.array(ToolInvocationRecordSchema),
  activeRun: ActiveRunSchema.nullable(),
  nextMessageCursor: z.string().nullable(),
});

export type SessionDetail = z.infer<typeof SessionDetailSchema>;
