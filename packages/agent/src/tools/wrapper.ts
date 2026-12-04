import {
  asSchema,
  tool,
  type FlexibleSchema,
  type Tool,
  type ToolExecutionOptions,
} from "ai";
import {
  afterToolCall,
  beforeToolCall,
  type ToolAuditHook,
} from "../host/audit";
import {
  authorizeTool,
  toolError,
  type ToolError,
} from "../host/policy";
import type { AgentToolResult } from "../store/types";

const defaultTimeoutMs = 10_000;
const defaultMaxResultBytes = 64 * 1024;
const metadataSymbol = Symbol.for("craftingtable.business-tool");
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type GovernedToolResult = {
  output?: unknown;
  error?: ToolError;
  truncated: boolean;
  encodedBytes: number;
  originalEncodedBytes?: number;
};

export type BusinessToolMetadata<INPUT = unknown> = {
  name: string;
  version: string;
  skillName: string;
  skillVersion: string;
  description: string;
  inputSchema: FlexibleSchema<INPUT>;
  execute: BusinessToolExecutor<INPUT>;
  authorize?: (
    input: INPUT,
    options: ToolExecutionOptions<unknown>,
  ) => PromiseLike<boolean> | boolean;
  audit?: ToolAuditHook;
  timeoutMs: number;
  maxResultBytes: number;
};

export type BusinessToolExecutor<INPUT> = (
  input: INPUT,
  options: ToolExecutionOptions<unknown>,
) => PromiseLike<unknown> | unknown;

export type DefineBusinessToolOptions<INPUT> = {
  name: string;
  version: string;
  skillName: string;
  skillVersion: string;
  description: string;
  inputSchema: FlexibleSchema<INPUT>;
  execute: BusinessToolExecutor<INPUT>;
  authorize?: BusinessToolMetadata<INPUT>["authorize"];
  audit?: ToolAuditHook;
  timeoutMs?: number;
  maxResultBytes?: number;
};

export function defineBusinessTool<INPUT>(
  options: DefineBusinessToolOptions<INPUT>,
): Tool<INPUT, GovernedToolResult> {
  const metadata: BusinessToolMetadata<INPUT> = {
    ...options,
    timeoutMs: options.timeoutMs ?? defaultTimeoutMs,
    maxResultBytes: options.maxResultBytes ?? defaultMaxResultBytes,
  };
  const businessTool = tool({
    description: metadata.description,
    inputSchema: metadata.inputSchema,
    execute: async (input, executionOptions) =>
      executeBusinessTool(metadata, input, executionOptions),
  }) as Tool<INPUT, GovernedToolResult>;

  Object.defineProperty(businessTool, metadataSymbol, {
    configurable: false,
    enumerable: false,
    value: metadata,
    writable: false,
  });

  return businessTool;
}

export function getBusinessToolMetadata(
  candidate: Tool,
): BusinessToolMetadata | undefined {
  return (
    candidate as Tool & {
      [metadataSymbol]?: BusinessToolMetadata;
    }
  )[metadataSymbol];
}

export function governToolForRun<TOOL extends Tool>(options: {
  name: string;
  tool: TOOL;
  activeTools: () => readonly string[];
}): TOOL {
  const metadata =
    getBusinessToolMetadata(options.tool) ??
    createLegacyToolMetadata(options.name, options.tool);

  if (!metadata) {
    return options.tool;
  }

  const governedTool = {
    ...options.tool,
    execute: async (input: unknown, executionOptions: ToolExecutionOptions<unknown>) =>
      executeBusinessTool(
        metadata,
        input,
        executionOptions,
        options.activeTools,
      ),
  } as TOOL;

  Object.defineProperty(governedTool, metadataSymbol, {
    configurable: false,
    enumerable: false,
    value: metadata,
    writable: false,
  });

  return governedTool;
}

export function mapToolExecutionResult(toolOutput: {
  type: string;
  output?: unknown;
  error?: unknown;
}): AgentToolResult {
  if (toolOutput.type === "tool-result") {
    return {
      type: "result",
      output: toolOutput.output,
    };
  }

  return {
    type: "error",
    error: {
      code: "TOOL_EXECUTION_FAILED",
      message: String(toolOutput.error),
    },
  };
}

async function executeBusinessTool<INPUT>(
  metadata: BusinessToolMetadata<INPUT>,
  input: INPUT,
  options: ToolExecutionOptions<unknown>,
  activeTools?: () => readonly string[],
): Promise<GovernedToolResult> {
  const runId =
    typeof options.context === "object" &&
    options.context !== null &&
    "runId" in options.context &&
    typeof options.context.runId === "string"
      ? options.context.runId
      : "unknown";

  const validation = await asSchema(metadata.inputSchema).validate?.(input);
  if (validation && !validation.success) {
    return errorResult(
      toolError(
        "TOOL_EXECUTION_FAILED",
        `Invalid input for tool ${metadata.name}: ${validation.error.message}`,
      ),
    );
  }

  const denied = await authorizeTool({
    toolName: metadata.name,
    activeTools: activeTools?.(),
    authorize: () => metadata.authorize?.(input, options) ?? true,
  });
  if (denied) {
    return errorResult(denied);
  }

  const startedAt = Date.now();
  try {
    await beforeToolCall(
      {
        phase: "before",
        runId,
        toolName: metadata.name,
        arguments: input,
      },
      metadata.audit,
    );
  } catch (error) {
    return errorResult(
      toolError("TOOL_EXECUTION_FAILED", errorMessage(error)),
    );
  }

  let result: GovernedToolResult;
  try {
    const output = await executeWithTimeout(
      metadata.execute(input, options),
      metadata.timeoutMs,
    );
    result = serializeResult(output, metadata.maxResultBytes);
  } catch (error) {
    result =
      error instanceof ToolTimeoutError
        ? errorResult(
            toolError(
              "TOOL_TIMEOUT",
              `Tool ${metadata.name} timed out after ${metadata.timeoutMs}ms`,
            ),
          )
        : errorResult(
            toolError("TOOL_EXECUTION_FAILED", errorMessage(error)),
          );
  }

  try {
    await afterToolCall(
      {
        phase: "after",
        runId,
        toolName: metadata.name,
        arguments: input,
        result,
        durationMs: Date.now() - startedAt,
      },
      metadata.audit,
    );
  } catch (error) {
    return errorResult(
      toolError("TOOL_EXECUTION_FAILED", errorMessage(error)),
    );
  }

  return result;
}

function serializeResult(
  output: unknown,
  maxResultBytes: number,
): GovernedToolResult {
  let serialized: string;
  try {
    serialized = JSON.stringify(output) ?? "null";
  } catch (error) {
    return errorResult(
      toolError("TOOL_EXECUTION_FAILED", errorMessage(error)),
    );
  }

  const encodedBytes = textEncoder.encode(serialized).byteLength;
  if (encodedBytes <= maxResultBytes) {
    return {
      output,
      truncated: false,
      encodedBytes,
    };
  }

  return {
    output: truncateUtf8(serialized, maxResultBytes),
    error: toolError(
      "TOOL_RESULT_TRUNCATED",
      `Tool output exceeded ${maxResultBytes} bytes and was truncated`,
    ),
    truncated: true,
    encodedBytes: maxResultBytes,
    originalEncodedBytes: encodedBytes,
  };
}

function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = textEncoder.encode(value);
  if (bytes.byteLength <= maxBytes) {
    return value;
  }

  let end = maxBytes;
  while (end > 0) {
    try {
      return textDecoder.decode(bytes.subarray(0, end), { stream: true });
    } catch {
      end -= 1;
    }
  }

  return "";
}

function errorResult(error: ToolError): GovernedToolResult {
  return {
    error,
    truncated: false,
    encodedBytes: textEncoder.encode(JSON.stringify({ error })).byteLength,
  };
}

async function executeWithTimeout(
  execution: PromiseLike<unknown> | unknown,
  timeoutMs: number,
): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(execution),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new ToolTimeoutError()),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

function createLegacyToolMetadata<TOOL extends Tool>(
  name: string,
  candidate: TOOL,
): BusinessToolMetadata | undefined {
  const executable = candidate as TOOL & {
    description?: string;
    inputSchema?: FlexibleSchema;
    execute?: BusinessToolExecutor<unknown>;
  };
  if (typeof executable.execute !== "function") {
    return undefined;
  }

  return {
    name,
    version: "1.0.0",
    skillName: "legacy",
    skillVersion: "1.0.0",
    description: executable.description ?? name,
    inputSchema: executable.inputSchema ?? asSchema(undefined),
    execute: executable.execute.bind(executable),
    timeoutMs: defaultTimeoutMs,
    maxResultBytes: defaultMaxResultBytes,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class ToolTimeoutError extends Error {}
