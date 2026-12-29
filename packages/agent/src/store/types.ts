import type {
  AgentRun,
  AgentSession,
  SessionDetail,
  ToolInvocationRecord,
} from "@craftingtable/agent-protocol";

export type AgentToolResult =
  | { type: "result"; output: unknown }
  | { type: "error"; error: { code: string; message: string } };

export type CreateRunResult = {
  runId: string;
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  assistantPartId: string;
  reasoningPartId?: string;
  initialModelStepId: string;
  status: AgentRun["status"];
  replayed: boolean;
};

export type CreateRunInput = {
  sessionId: string;
  clientRequestId: string;
  userMessage: {
    id: string;
    text: string;
  };
  retryAssistantMessageId?: string;
};

export type ModelStepRecord = {
  id: string;
  runId: string;
  stepNumber: number;
};

export type StartModelStepInput = {
  runId: string;
  stepNumber: number;
  provider?: string;
  modelId?: string;
};

export type CompleteModelStepInput = {
  runId: string;
  stepId: string;
  stepNumber: number;
  status: Exclude<AgentRun["status"], "running">;
  text: string;
  reasoningText?: string;
  finishReason?: unknown;
  errorCode?: string;
  contextSnapshot?: unknown;
};

export type StartToolInvocationInput = {
  invocationId: string;
  runId: string;
  stepId: string;
  providerCallId: string;
  toolName: string;
  toolVersion: string;
  skillName: string;
  skillVersion: string;
  arguments: unknown;
};

export type CompleteToolInvocationInput = {
  runId: string;
  stepId: string;
  providerCallId: string;
  toolName: string;
  status?: Exclude<ToolInvocationRecord["status"], "running">;
  result: AgentToolResult;
  encodedBytes: number;
  durationMs?: number;
};

export type UpdateAssistantPartsInput = {
  runId: string;
  assistantText: string;
  reasoningText: string;
};

export type CompleteRunInput = {
  runId: string;
  status: "completed" | "failed" | "cancelled" | "interrupted";
  assistantText: string;
  reasoningText: string;
  errorCode?: string;
  errorMessage?: string;
};

export type AgentStore = {
  createSession(input: {
    clientRequestId: string;
    taskId?: string;
  }): Promise<{ session: AgentSession }>;
  listSessions(): Promise<AgentSession[]>;
  getSession(input: { sessionId: string }): Promise<SessionDetail>;
  createRun(input: CreateRunInput): Promise<CreateRunResult>;
  startModelStep(input: StartModelStepInput): Promise<ModelStepRecord>;
  completeModelStep(input: CompleteModelStepInput): Promise<void>;
  startToolInvocation(input: StartToolInvocationInput): Promise<void>;
  completeToolInvocation(input: CompleteToolInvocationInput): Promise<void>;
  updateAssistantParts(input: UpdateAssistantPartsInput): Promise<void>;
  completeRun(input: CompleteRunInput): Promise<void>;
};

export type { ToolInvocationRecord };
