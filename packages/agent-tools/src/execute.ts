import type {
  ExecuteToolOptions,
  ToolContext,
  ToolDefinition,
  ToolExecutionResult,
} from "./types";
import { errorResult, serializeToolOutput, toolError } from "./truncate";

export async function executeTool<TContext extends ToolContext>(
  options: ExecuteToolOptions<TContext>,
): Promise<ToolExecutionResult> {
  const tool = options.registry.get(options.toolName);
  if (!tool) {
    return errorResult(
      options.toolName,
      "unknown",
      toolError("TOOL_NOT_FOUND", `Tool ${options.toolName} is not available`),
    );
  }

  if (
    options.activeTools !== undefined &&
    !options.activeTools.includes(tool.name)
  ) {
    return errorResult(
      tool.name,
      tool.version,
      toolError("TOOL_NOT_FOUND", `Tool ${tool.name} is not active in this Run`),
    );
  }

  const grantedPermissions = new Set(
    options.grantedPermissions ?? options.context.permissions ?? [],
  );
  const missingPermission = tool.permissions.find(
    (permission) => !grantedPermissions.has(permission),
  );
  if (missingPermission) {
    return errorResult(
      tool.name,
      tool.version,
      toolError(
        "TOOL_PERMISSION_DENIED",
        `Tool ${tool.name} requires permission ${missingPermission}`,
      ),
    );
  }

  if (options.signal.aborted) {
    return errorResult(
      tool.name,
      tool.version,
      toolError("TOOL_CANCELLED", `Tool ${tool.name} was cancelled`),
    );
  }

  const validation = tool.inputSchema.safeParse(options.input);
  if (!validation.success) {
    return errorResult(
      tool.name,
      tool.version,
      toolError(
        "TOOL_INVALID_ARGUMENTS",
        `Invalid arguments for tool ${tool.name}: ${validation.error.message}`,
      ),
    );
  }

  const startedAt = Date.now();
  try {
    const output = await executeWithControls(
      tool,
      validation.data,
      options.context,
      options.signal,
    );
    return serializeToolOutput(
      tool.name,
      tool.version,
      output,
      tool.maxResultBytes,
      Date.now() - startedAt,
    );
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof ToolCancelledError) {
      return errorResult(
        tool.name,
        tool.version,
        toolError("TOOL_CANCELLED", `Tool ${tool.name} was cancelled`),
        durationMs,
      );
    }
    if (error instanceof ToolTimeoutError) {
      return errorResult(
        tool.name,
        tool.version,
        toolError(
          "TOOL_TIMEOUT",
          `Tool ${tool.name} timed out after ${tool.timeoutMs}ms`,
          { retryable: true },
        ),
        durationMs,
      );
    }
    return errorResult(
      tool.name,
      tool.version,
      toolError(
        "TOOL_EXECUTION_FAILED",
        `Tool ${tool.name} failed during execution`,
      ),
      durationMs,
    );
  }
}

async function executeWithControls<
  TInput,
  TContext extends ToolContext,
>(
  tool: ToolDefinition<TInput, TContext>,
  input: TInput,
  context: TContext,
  signal: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  let timedOut = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const onAbort = () => {
    controller.abort(signal.reason);
    rejectFailure(new ToolCancelledError());
  };

  let rejectFailure!: (error: Error) => void;
  const failure = new Promise<never>((_resolve, reject) => {
    rejectFailure = reject;
    signal.addEventListener("abort", onAbort, { once: true });
    if (tool.timeoutMs !== null) {
      timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
        signal.removeEventListener("abort", onAbort);
        rejectFailure(new ToolTimeoutError());
      }, tool.timeoutMs);
    }
  });
  try {
    const execution = Promise.resolve(
      tool.execute(input, context, controller.signal),
    );
    return await Promise.race([execution, failure]);
  } catch (error) {
    if (timedOut) {
      throw new ToolTimeoutError();
    }
    if (signal.aborted) {
      throw new ToolCancelledError();
    }
    throw error;
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
    signal.removeEventListener("abort", onAbort);
  }
}

class ToolTimeoutError extends Error {}
class ToolCancelledError extends Error {}
