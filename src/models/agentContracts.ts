import { z } from "zod";
import type { AgentPlanSnapshot } from "@craftingtable/agent-protocol";

export const agentErrorCodes = [
  "VALIDATION_ERROR",
  "NETWORK_ERROR",
  "REQUEST_CANCELLED",
  "AGENT_SESSION_NOT_FOUND",
  "AGENT_SESSION_BUSY",
  "AGENT_PERSISTENCE_FAILED",
  "AGENT_REQUEST_ALREADY_PROCESSED",
  "AGENT_REQUEST_ID_CONFLICT",
  "AGENT_RUN_NOT_FOUND",
  "AGENT_RUN_NOT_ACTIVE",
  "AGENT_RUN_START_FAILED",
  "AGENT_RUN_INTERRUPTED",
  "AGENT_STREAM_CURSOR_EXPIRED",
  "AGENT_STREAM_BUFFER_EXCEEDED",
  "AGENT_MESSAGE_NOT_RETRYABLE",
  "AGENT_NOT_CONFIGURED",
  "AGENT_PROVIDER_FAILED",
  "AGENT_PROVIDER_TIMEOUT",
  "AGENT_STEP_LIMIT_EXCEEDED",
  "AGENT_INTERNAL_FAILED",
  "AGENT_QUESTION_NOT_FOUND",
  "AGENT_QUESTION_ALREADY_ANSWERED",
  "AGENT_QUESTION_INVALID_ANSWER",
  "AGENT_UI_NOT_FOUND",
  "AGENT_UI_ALREADY_SUBMITTED",
  "AGENT_UI_INVALID_VALUES",
  "AGENT_TASK_NOT_FOUND",
  "AGENT_TASK_INVALID",
  "AGENT_TASK_SOURCE_NOT_FOUND",
  "AGENT_TASK_SOURCE_INVALID",
  "AGENT_TASKS_NOT_CONFIGURED",
  "AGENT_ACTIONS_NOT_CONFIGURED",
  "AGENT_ACTION_NOT_FOUND",
  "AGENT_ACTION_INVALID",
  "AGENT_ACTION_OWNERSHIP_INVALID",
  "AGENT_ACTION_VERSION_CONFLICT",
  "AGENT_ACTION_NOT_UNDOABLE",
  "PROTOCOL_INVALID_METADATA",
  "PROTOCOL_UNEXPECTED_EOF",
  "INTERNAL_ERROR",
] as const;

export const agentErrorKinds = [
  "network",
  "http",
  "validation",
  "not_found",
  "protocol",
  "auth",
  "conflict",
  "cancelled",
  "server",
  "unknown",
] as const;

export type AgentErrorCode = (typeof agentErrorCodes)[number];
export type AgentErrorKind = (typeof agentErrorKinds)[number];

export type AgentError = {
  code: AgentErrorCode;
  kind: AgentErrorKind;
  message: string;
  retryable: boolean;
  requestId?: string;
  details?: Record<string, unknown>;
  cause?: unknown;
};

export const agentErrorSchema = z.object({
  code: z.enum(agentErrorCodes),
  kind: z.enum(agentErrorKinds),
  message: z.string(),
  retryable: z.boolean(),
  requestId: z.string().optional(),
  details: z.record(z.unknown()).optional(),
  cause: z.unknown().optional(),
});

export function embeddedAgentError(cause: unknown): AgentError | null {
  if (!cause || typeof cause !== "object" || !("agentError" in cause)) {
    return null;
  }
  const parsed = agentErrorSchema.safeParse(
    (cause as { agentError?: unknown }).agentError,
  );
  return parsed.success ? parsed.data : null;
}

export type Result<T, E extends AgentError = AgentError> =
  | readonly [data: T, error: null]
  | readonly [data: null, error: E];

export type AgentSession = {
  id: string;
  title: string;
  taskId?: string;
  createdAt: string;
  updatedAt: string;
};

export type AgentMessageRole = "user" | "assistant";

export type AgentMessageStatus =
  | "streaming"
  | "complete"
  | "cancelled"
  | "failed"
  | "interrupted";

export type AgentMessage = {
  id: string;
  sessionId: string;
  seq: number;
  role: AgentMessageRole;
  status: AgentMessageStatus;
  activeRunId?: string;
  userMessageId?: string;
  createdAt: string;
  updatedAt: string;
};

export type AgentMessagePartStatus =
  | "streaming"
  | "complete"
  | "cancelled"
  | "failed"
  | "interrupted";

export type AgentTextPartContent = {
  type: "text";
  text: string;
};

export type AgentReasoningPartContent = {
  type: "reasoning";
  text: string;
};

export type AgentErrorPartContent = {
  type: "error";
  error: AgentError;
};

type AgentMessagePartBase = {
  id: string;
  messageId: string;
  runId?: string;
  index: number;
  status: AgentMessagePartStatus;
  createdAt: string;
  updatedAt: string;
};

export type AgentTextPart = AgentMessagePartBase & {
  type: "text";
  content: AgentTextPartContent;
};

export type AgentReasoningPart = AgentMessagePartBase & {
  type: "reasoning";
  content: AgentReasoningPartContent;
};

export type AgentErrorPart = AgentMessagePartBase & {
  type: "error";
  content: AgentErrorPartContent;
};

export type AgentToolError = {
  code: string;
  kind: string;
  message: string;
  retryable: boolean;
  hint?: string;
};

export type AgentToolResultContent = {
  type: string;
  text?: string;
  json?: unknown;
};

export type AgentToolResult = {
  content: AgentToolResultContent[] | null;
  isError: boolean;
  error?: AgentToolError;
  truncated: boolean;
  encodedBytes: number;
  createdAt?: string;
};

export type AgentToolPartContent = {
  type: "tool";
  invocationId: string;
  providerCallId: string;
  toolName: string;
  toolVersion: string;
  arguments: unknown;
  result: AgentToolResult | null;
  truncated: boolean;
};

export type AgentToolPart = AgentMessagePartBase & {
  type: "tool";
  content: AgentToolPartContent;
};

export type AgentPlanStepStatus =
  AgentPlanSnapshot["steps"][number]["status"];

export type AgentPlanPartContent = {
  type: "plan";
  plan: AgentPlanSnapshot;
};

export type AgentPlanPart = AgentMessagePartBase & {
  type: "plan";
  content: AgentPlanPartContent;
};

export type AgentMessagePart =
  | AgentTextPart
  | AgentReasoningPart
  | AgentErrorPart
  | AgentToolPart
  | AgentPlanPart;

export type AgentRunStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type AgentRunHandle = {
  runId: string;
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  assistantPartId: string;
  reasoningPartId?: string;
  status: AgentRunStatus;
};

export type AgentActiveRun = {
  runId: string;
  userMessageId?: string;
  assistantMessageId?: string;
  status: AgentRunStatus;
  lastSequence: number;
};

export type CraftingTableSendMessage = {
  id: string;
  role: "user";
  parts: Array<{
    type: "text";
    text: string;
  }>;
};

export type AgentSendInput = {
  sessionId: string;
  clientRequestId: string;
  message: CraftingTableSendMessage;
  signal: AbortSignal;
};

export type AgentRetryInput = {
  sessionId: string;
  assistantMessageId: string;
  previousRunId?: string;
  clientRequestId: string;
  signal: AbortSignal;
};

export type AgentResumeInput = {
  sessionId: string;
  runId: string;
  afterSequence: number;
  signal: AbortSignal;
};

export type AgentSendResult = {
  assistantMessageId: string;
  runId: string;
  status: AgentRunStatus;
};

export type AgentMessageSnapshot = {
  message: AgentMessage;
  parts: AgentMessagePart[];
};

export type AgentSendHandlers = {
  onStarted: (started: AgentSendResult) => void;
  onSnapshot: (snapshot: AgentMessageSnapshot) => void;
};

export type AgentSessionDetail = {
  session: AgentSession;
  messages: AgentMessage[];
  messageParts: AgentMessagePart[];
  toolInvocations?: AgentToolInvocation[];
  activeRun: AgentActiveRun | null;
  nextMessageCursor: string | null;
};

export type AgentToolInvocationStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type AgentToolInvocation = {
  id: string;
  runId: string;
  stepId: string;
  stepIndex?: number;
  assistantMessageId: string;
  providerCallId: string;
  toolName: string;
  toolVersion: string;
  arguments: unknown;
  result?: AgentToolResult | null;
  status: AgentToolInvocationStatus;
  isError: boolean;
  truncated: boolean;
  encodedBytes: number;
  errorCode?: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
};
