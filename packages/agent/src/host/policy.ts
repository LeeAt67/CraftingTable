import type { ToolAuditHook } from "./audit";

export type ToolErrorCode =
  | "TOOL_NOT_FOUND"
  | "SKILL_NOT_FOUND"
  | "PERMISSION_DENIED"
  | "TOOL_TIMEOUT"
  | "TOOL_RESULT_TRUNCATED"
  | "TOOL_EXECUTION_FAILED";

export type ToolError = {
  code: ToolErrorCode;
  message: string;
};

export function toolError(
  code: ToolErrorCode,
  message: string,
): ToolError {
  return { code, message };
}

export async function authorizeTool(options: {
  toolName: string;
  activeTools?: readonly string[];
  authorize?: () => PromiseLike<boolean> | boolean;
}): Promise<ToolError | undefined> {
  if (
    options.activeTools !== undefined &&
    !options.activeTools.includes(options.toolName)
  ) {
    return toolError(
      "TOOL_NOT_FOUND",
      `Tool ${options.toolName} is not active in this run`,
    );
  }

  if (!options.authorize) {
    return undefined;
  }

  try {
    return (await options.authorize())
      ? undefined
      : toolError(
          "PERMISSION_DENIED",
          `Permission denied for tool ${options.toolName}`,
        );
  } catch {
    return toolError(
      "PERMISSION_DENIED",
      `Permission denied for tool ${options.toolName}`,
    );
  }
}

export type { ToolAuditHook };
