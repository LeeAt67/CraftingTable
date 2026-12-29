import type {
  AgentError,
  AgentPlanSnapshot,
  AgentRun,
  AgentStep,
  ToolInvocationRecord,
} from "@craftingtable/agent-protocol";
import type { ContextSnapshot } from "./context-budget";

export type AgentRunStatus = AgentRun["status"];
export type AgentTerminalRunStatus = Exclude<AgentRunStatus, "running">;

export type CreateAgentRunRecord = {
  runId: string;
  sessionId: string;
  userMessageId?: string;
  assistantMessageId?: string;
  createdAt: string;
};

export type StartAgentStepRecord = {
  runId: string;
  stepId: string;
  kind: AgentStep["kind"];
  index: number;
  createdAt: string;
};

export type FinishAgentStepRecord = {
  runId: string;
  stepId: string;
  kind: AgentStep["kind"];
  index: number;
  status: AgentTerminalRunStatus;
  assistantText?: string;
  reasoningText?: string;
  finishReason?: string;
  error?: AgentError;
  contextSnapshot?: ContextSnapshot;
  finishedAt: string;
};

export type StartAgentToolInvocationRecord = Omit<
  ToolInvocationRecord,
  | "id"
  | "status"
  | "isError"
  | "truncated"
  | "encodedBytes"
  | "result"
  | "errorCode"
> & {
  invocationId: string;
  stepId: string;
};

export type FinishAgentToolInvocationRecord = {
  invocationId: string;
  runId: string;
  stepId: string;
  providerCallId: string;
  toolName: string;
  status: "completed" | "failed" | "cancelled" | "interrupted";
  result?: unknown;
  error?: AgentError;
  isError: boolean;
  truncated: boolean;
  encodedBytes: number;
  durationMs: number;
  finishedAt: string;
};

export type FinishAgentRunRecord = {
  runId: string;
  status: AgentTerminalRunStatus;
  lastSequence: number;
  assistantText?: string;
  reasoningText?: string;
  finishReason?: string;
  error?: AgentError;
  finishedAt: string;
};

export type SaveAgentPlanRecord = {
  runId: string;
  plan: AgentPlanSnapshot;
};

export interface AgentRunStore {
  createRun(input: CreateAgentRunRecord): Promise<void>;
  startStep(input: StartAgentStepRecord): Promise<void>;
  finishStep(input: FinishAgentStepRecord): Promise<void>;
  startToolInvocation(
    input: StartAgentToolInvocationRecord,
  ): Promise<void>;
  finishToolInvocation(
    input: FinishAgentToolInvocationRecord,
  ): Promise<void>;
  savePlan?(input: SaveAgentPlanRecord): Promise<void>;
  finishRun(input: FinishAgentRunRecord): Promise<void>;
}

export type AgentRunStoreCall =
  | "createRun"
  | `startStep:${number}`
  | `finishStep:${number}`
  | `startToolInvocation:${string}`
  | `finishToolInvocation:${string}`
  | `savePlan:${string}:${number}`
  | `finishRun:${AgentRunStatus}`;

export class NoopAgentRunStore implements AgentRunStore {
  async createRun(): Promise<void> {}
  async startStep(): Promise<void> {}
  async finishStep(): Promise<void> {}
  async startToolInvocation(): Promise<void> {}
  async finishToolInvocation(): Promise<void> {}
  async savePlan(): Promise<void> {}
  async finishRun(): Promise<void> {}
}

