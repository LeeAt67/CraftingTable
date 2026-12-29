import type { AgentError } from "@craftingtable/agent-protocol";
import type { ModelMessage } from "@craftingtable/agent-model";

export type AgentRunInput = {
  sessionId: string;
  userMessage: string;
  runId?: string;
  userMessageId?: string;
  assistantMessageId?: string;
  traceId?: string;
  instructions?: string;
  systemContext?: string;
  history?: readonly ModelMessage[];
  context?: Record<string, unknown>;
};

export type AgentRunCallOptions = {
  signal?: AbortSignal;
  permissions?: readonly string[];
};

export type AgentTerminalStatus =
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type AgentTerminalResult = {
  status: AgentTerminalStatus;
  finishReason?: string;
  error?: AgentError;
};

export type AgentCore = {
  run(
    input: AgentRunInput,
    options?: AgentRunCallOptions,
  ): AsyncIterable<import("@craftingtable/agent-protocol").AgentEvent>;
};

