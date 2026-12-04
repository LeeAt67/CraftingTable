import { z } from "zod";
import {
  DEFAULT_TOOL_MAX_RESULT_BYTES,
  DEFAULT_TOOL_TIMEOUT_MS,
  type DefineToolOptions,
  type ToolContext,
  type ToolDefinition,
  type ToolErrorCode,
} from "./types";

const toolNameSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export function defineTool<
  TInput,
  TContext extends ToolContext = ToolContext,
>(
  options: DefineToolOptions<TInput, TContext>,
): ToolDefinition<TInput, TContext> {
  if (!toolNameSchema.safeParse(options.name).success) {
    throw new ToolRegistryError(
      "TOOL_INVALID_DEFINITION",
      `Invalid tool name: ${options.name}`,
    );
  }
  if (!options.version.trim() || !options.description.trim()) {
    throw new ToolRegistryError(
      "TOOL_INVALID_DEFINITION",
      `Tool ${options.name} requires a version and description`,
    );
  }
  if (
    !Number.isFinite(options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS) ||
    (options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS) <= 0 ||
    !Number.isFinite(
      options.maxResultBytes ?? DEFAULT_TOOL_MAX_RESULT_BYTES,
    ) ||
    (options.maxResultBytes ?? DEFAULT_TOOL_MAX_RESULT_BYTES) <= 0
  ) {
    throw new ToolRegistryError(
      "TOOL_INVALID_DEFINITION",
      `Tool ${options.name} limits must be positive`,
    );
  }

  const permissions = [...(options.permissions ?? [])];
  if (new Set(permissions).size !== permissions.length) {
    throw new ToolRegistryError(
      "TOOL_INVALID_DEFINITION",
      `Tool ${options.name} contains duplicate permissions`,
    );
  }

  return Object.freeze({
    ...options,
    permissions: Object.freeze(permissions),
    timeoutMs: options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS,
    maxResultBytes:
      options.maxResultBytes ?? DEFAULT_TOOL_MAX_RESULT_BYTES,
  });
}

export class ToolRegistryError extends Error {
  readonly code: ToolErrorCode;
  readonly kind = "tool";

  constructor(code: ToolErrorCode, message: string, options?: ErrorOptions) {
    super(`${code}: ${message}`, options);
    this.name = "ToolRegistryError";
    this.code = code;
  }
}

export class ToolRegistry {
  private readonly toolsByName = new Map<string, ToolDefinition>();

  constructor(tools: Iterable<ToolDefinition> = []) {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  register(tool: ToolDefinition): this {
    if (!toolNameSchema.safeParse(tool.name).success) {
      throw new ToolRegistryError(
        "TOOL_INVALID_DEFINITION",
        `Invalid tool name: ${tool.name}`,
      );
    }
    if (this.toolsByName.has(tool.name)) {
      throw new ToolRegistryError(
        "TOOL_DUPLICATE",
        `Tool ${tool.name} is already registered`,
      );
    }
    if (
      !tool.version.trim() ||
      !tool.description.trim() ||
      typeof tool.execute !== "function" ||
      typeof tool.inputSchema?.safeParse !== "function" ||
      !Number.isFinite(tool.timeoutMs) ||
      tool.timeoutMs <= 0 ||
      !Number.isFinite(tool.maxResultBytes) ||
      tool.maxResultBytes <= 0 ||
      !Array.isArray(tool.permissions) ||
      new Set(tool.permissions).size !== tool.permissions.length
    ) {
      throw new ToolRegistryError(
        "TOOL_INVALID_DEFINITION",
        `Tool ${tool.name} has an invalid definition`,
      );
    }

    this.toolsByName.set(tool.name, tool);
    return this;
  }

  has(name: string): boolean {
    return this.toolsByName.has(name);
  }

  get(name: string): ToolDefinition | undefined {
    return this.toolsByName.get(name);
  }

  require(name: string): ToolDefinition {
    const tool = this.get(name);
    if (!tool) {
      throw new ToolRegistryError(
        "TOOL_NOT_FOUND",
        `Tool ${name} is not registered`,
      );
    }
    return tool;
  }

  list(): readonly ToolDefinition[] {
    return Object.freeze(
      [...this.toolsByName.values()].sort((left, right) =>
        left.name.localeCompare(right.name),
      ),
    );
  }

  get size(): number {
    return this.toolsByName.size;
  }
}
