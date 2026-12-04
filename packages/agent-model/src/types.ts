import type { AgentError } from "@craftingtable/agent-protocol";

export type ModelToolCall = {
  providerCallId: string;
  toolName: string;
  arguments: unknown;
};

export type ModelToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type ModelMessage =
  | {
      role: "system" | "user";
      content: string;
    }
  | {
      role: "assistant";
      content: string;
      toolCalls?: ModelToolCall[];
    }
  | {
      role: "tool";
      toolCallId: string;
      toolName: string;
      content: string;
    };

export type ModelToolChoice =
  | "auto"
  | "none"
  | "required"
  | {
      type: "tool";
      toolName: string;
    };

export type ModelRequest = {
  messages: ModelMessage[];
  tools?: ModelToolDefinition[];
  toolChoice?: ModelToolChoice;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  stopSequences?: string[];
};

export type ModelCallOptions = {
  signal: AbortSignal;
  maxBufferSize?: number;
  idleTimeoutMs?: number;
};

export type ModelUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
};

export type ModelEvent =
  | {
      type: "text-delta";
      text: string;
    }
  | {
      type: "reasoning-delta";
      text: string;
    }
  | ({
      type: "tool-call";
    } & ModelToolCall)
  | ({
      type: "usage";
    } & ModelUsage)
  | {
      type: "finish";
      finishReason: string;
    }
  | {
      type: "error";
      error: AgentError;
    };

export type ModelResult = {
  text: string;
  reasoning: string;
  toolCalls: ModelToolCall[];
  usage?: ModelUsage;
  finishReason?: string;
};

export type ModelPort = {
  readonly provider: string;
  readonly modelId: string;
  stream(
    request: ModelRequest,
    options: ModelCallOptions,
  ): AsyncIterable<ModelEvent>;
};

export type OpenAICompatibleConfig = {
  baseURL: string;
  apiKey?: string;
  modelId: string;
  providerName?: string;
  headers?: HeadersInit;
  fetch?: typeof globalThis.fetch;
};
