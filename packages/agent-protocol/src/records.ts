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

export const AgentSessionSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type AgentSession = z.infer<typeof AgentSessionSchema>;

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

export const MessagePartSchema = z.discriminatedUnion("type", [
  textPartSchema,
  reasoningPartSchema,
  errorPartSchema,
  toolPartSchema,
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
