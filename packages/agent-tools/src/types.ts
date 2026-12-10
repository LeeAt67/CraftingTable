import type { z } from "zod";

export const DEFAULT_TOOL_TIMEOUT_MS = 10_000;
export const DEFAULT_TOOL_MAX_RESULT_BYTES = 64 * 1024;

export type ToolContext = {
  runId: string;
  sessionId?: string;
  stepId?: string;
  invocationId?: string;
  providerCallId?: string;
  permissions?: readonly string[];
} & Record<string, unknown>;

export type ToolDefinition<
  TInput = unknown,
  TContext extends ToolContext = ToolContext,
> = {
  name: string;
  version: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  execute(
    input: TInput,
    context: TContext,
    signal: AbortSignal,
  ): PromiseLike<unknown> | unknown;
  permissions: readonly string[];
  timeoutMs: number | null;
  maxResultBytes: number;
  sideEffect: boolean;
  idempotent: boolean;
};

export type DefineToolOptions<
  TInput,
  TContext extends ToolContext = ToolContext,
> = {
  name: string;
  version: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  execute(
    input: TInput,
    context: TContext,
    signal: AbortSignal,
  ): PromiseLike<unknown> | unknown;
  permissions?: readonly string[];
  timeoutMs?: number | null;
  maxResultBytes?: number;
  sideEffect: boolean;
  idempotent: boolean;
};

export type ToolErrorCode =
  | "TOOL_CANCELLED"
  | "TOOL_DUPLICATE"
  | "TOOL_EXECUTION_FAILED"
  | "TOOL_INVALID_ARGUMENTS"
  | "TOOL_INVALID_DEFINITION"
  | "TOOL_NOT_FOUND"
  | "TOOL_PERMISSION_DENIED"
  | "TOOL_RESULT_SERIALIZATION_FAILED"
  | "TOOL_RESULT_TRUNCATED"
  | "TOOL_TIMEOUT";

export type ToolError = {
  code: ToolErrorCode;
  kind: "tool";
  message: string;
  retryable: boolean;
  hint?: string;
};

export type ToolExecutionResult = {
  toolName: string;
  toolVersion: string;
  isError: boolean;
  output?: unknown;
  error?: ToolError;
  truncated: boolean;
  encodedBytes: number;
  originalEncodedBytes?: number;
  durationMs: number;
};

export type ExecuteToolOptions<
  TContext extends ToolContext = ToolContext,
> = {
  registry: import("./registry").ToolRegistry;
  toolName: string;
  input: unknown;
  context: TContext;
  signal: AbortSignal;
  activeTools?: readonly string[];
  grantedPermissions?: readonly string[];
};
