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

export const AgentTaskDetailSchema = z.object({
  task: AgentTaskSchema,
  sessions: z.array(AgentSessionSchema),
  events: z.array(AgentTaskEventSchema),
  actions: z.array(z.unknown()),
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
