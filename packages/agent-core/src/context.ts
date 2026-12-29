import type {
  ModelMessage,
  ModelToolDefinition,
} from "@craftingtable/agent-model";
import {
  LOAD_SKILL_TOOL_NAME,
  type SkillDefinition,
} from "@craftingtable/agent-skills";
import type { ToolDefinition } from "@craftingtable/agent-tools";
import { ALWAYS_VISIBLE_BUILTIN_TOOL_NAMES } from "./builtins/memory";
import { createSkillLoadModelTool } from "./builtins/skill-load";

type InternalZodDefinition = {
  typeName?: string;
  description?: string;
  type?: InternalZodSchema;
  innerType?: InternalZodSchema;
  schema?: InternalZodSchema;
  shape?: () => Record<string, InternalZodSchema>;
  values?: readonly unknown[];
  options?: readonly InternalZodSchema[];
};

type InternalZodSchema = {
  _def?: InternalZodDefinition;
};

export class ModelToolSchemaError extends Error {
  readonly code = "TOOL_INVALID_DEFINITION" as const;
  readonly kind = "tool" as const;

  constructor(
    readonly toolName: string,
    readonly path: string,
    message: string,
    readonly zodType?: string,
  ) {
    super(
      `Invalid model schema for tool ${toolName} at ${path}: ${message}`,
    );
    this.name = "ModelToolSchemaError";
  }
}

function enumValues(values: readonly unknown[]): string[] {
  return values.filter((value): value is string => typeof value === "string");
}

function isOptionalSchema(schema: InternalZodSchema): boolean {
  const definition = schema._def;
  if (
    definition?.typeName === "ZodOptional" ||
    definition?.typeName === "ZodDefault"
  ) {
    return true;
  }
  if (definition?.typeName === "ZodEffects" && definition.schema) {
    return isOptionalSchema(definition.schema);
  }
  return false;
}

function withSchemaDescription(
  schema: unknown,
  value: Record<string, unknown>,
): Record<string, unknown> {
  const description = (schema as InternalZodSchema)._def?.description;
  return typeof description === "string"
    ? { ...value, description }
    : value;
}

function zodToJsonSchema(
  schema: unknown,
  options: {
    toolName: string;
    path: string;
  },
): Record<string, unknown> {
  const definition = (schema as InternalZodSchema)._def;
  let result: Record<string, unknown>;
  switch (definition?.typeName) {
    case "ZodString":
      result = { type: "string" };
      break;
    case "ZodNumber":
      result = { type: "number" };
      break;
    case "ZodBoolean":
      result = { type: "boolean" };
      break;
    case "ZodLiteral":
      result = { const: (definition as InternalZodDefinition & {
        value?: unknown;
      }).value };
      break;
    case "ZodEnum":
      result = { type: "string", enum: enumValues(definition.values ?? []) };
      break;
    case "ZodArray":
      result = {
        type: "array",
        items:
          definition.type === undefined
            ? {}
            : zodToJsonSchema(definition.type, {
                toolName: options.toolName,
                path: `${options.path}.items`,
              }),
      };
      break;
    case "ZodObject": {
      const shape = definition.shape?.() ?? {};
      const properties = Object.fromEntries(
        Object.entries(shape).map(([key, value]) => [
          key,
          zodToJsonSchema(value, {
            toolName: options.toolName,
            path: `${options.path}.properties.${key}`,
          }),
        ]),
      );
      const required = Object.entries(shape)
        .filter(([, value]) => !isOptionalSchema(value))
        .map(([key]) => key);
      result = {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      };
      break;
    }
    case "ZodOptional":
    case "ZodDefault":
      result = definition.innerType === undefined
        ? {}
        : zodToJsonSchema(definition.innerType, options);
      break;
    case "ZodEffects":
      result = definition.schema === undefined
        ? {}
        : zodToJsonSchema(definition.schema, options);
      break;
    case "ZodNullable":
      throw new ModelToolSchemaError(
        options.toolName,
        options.path,
        "nullable schemas are not supported in the conservative model schema dialect",
        definition.typeName,
      );
    case "ZodDiscriminatedUnion":
    case "ZodUnion":
      throw new ModelToolSchemaError(
        options.toolName,
        options.path,
        "anyOf/oneOf is not supported; use a flat object schema with runtime relationship validation and field descriptions",
        definition.typeName,
      );
    default:
      throw new ModelToolSchemaError(
        options.toolName,
        options.path,
        `unsupported Zod type ${definition?.typeName ?? "<unknown>"}`,
        definition?.typeName,
      );
  }
  return withSchemaDescription(schema, result);
}

function assertCompatibleModelSchema(
  value: unknown,
  options: {
    toolName: string;
    path: string;
  },
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertCompatibleModelSchema(item, {
        toolName: options.toolName,
        path: `${options.path}[${index}]`,
      }),
    );
    return;
  }
  if (typeof value !== "object" || value === null) {
    return;
  }
  const record = value as Record<string, unknown>;
  if ("anyOf" in record || "oneOf" in record) {
    throw new ModelToolSchemaError(
      options.toolName,
      options.path,
      "anyOf/oneOf is not supported in the conservative model schema dialect",
    );
  }
  for (const [key, child] of Object.entries(record)) {
    assertCompatibleModelSchema(child, {
      toolName: options.toolName,
      path: `${options.path}.${key}`,
    });
  }
}

function buildModelInputSchema(tool: ToolDefinition): Record<string, unknown> {
  const inputSchema = zodToJsonSchema(tool.inputSchema, {
    toolName: tool.name,
    path: "inputSchema",
  });
  if (inputSchema.type !== "object") {
    throw new ModelToolSchemaError(
      tool.name,
      "inputSchema",
      'model tool inputSchema must have type "object"',
    );
  }
  assertCompatibleModelSchema(inputSchema, {
    toolName: tool.name,
    path: "inputSchema",
  });
  return inputSchema;
}

export function toModelToolDefinition(
  tool: ToolDefinition,
): ModelToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: buildModelInputSchema(tool),
  };
}

export function exposedToolNames(options: {
  toolNames: readonly string[];
  hasSkills: boolean;
  activeSkills: readonly SkillDefinition[];
}): readonly string[] {
  if (!options.hasSkills) {
    return options.toolNames;
  }
  const interactiveBuiltinsAvailable = ALWAYS_VISIBLE_BUILTIN_TOOL_NAMES.filter(
    (name) => options.toolNames.includes(name),
  );
  if (options.activeSkills.length === 0) {
    return Object.freeze(
      [
        LOAD_SKILL_TOOL_NAME,
        ...interactiveBuiltinsAvailable,
      ].sort(),
    );
  }
  const allowed = options.activeSkills.flatMap(
    (skill) => skill.allowedTools,
  );
  return Object.freeze(
    [
      ...new Set([
        ...interactiveBuiltinsAvailable,
        ...allowed,
      ]),
    ].sort((left, right) => left.localeCompare(right)),
  );
}

export function buildModelToolList(options: {
  tools: readonly ToolDefinition[];
  exposedNames: readonly string[];
  skillNames: readonly string[];
}): ModelToolDefinition[] {
  const toolsByName = new Map(
    options.tools.map((tool) => [tool.name, tool]),
  );
  return options.exposedNames.flatMap((name) => {
    if (name === LOAD_SKILL_TOOL_NAME) {
      const skillTool = createSkillLoadModelTool(options.skillNames);
      return skillTool ? [skillTool] : [];
    }
    const tool = toolsByName.get(name);
    return tool ? [toModelToolDefinition(tool)] : [];
  });
}

export function buildModelMessages(options: {
  instructions?: string;
  systemContext?: string;
  history?: readonly ModelMessage[];
  userMessage: string;
  activeSkills: readonly SkillDefinition[];
  conversation: readonly ModelMessage[];
}): ModelMessage[] {
  return [
    ...(options.instructions
      ? [{ role: "system" as const, content: options.instructions }]
      : []),
    ...options.activeSkills.map((skill) => ({
      role: "system" as const,
      content: [
        `Activated Skill: ${skill.name}@${skill.version}`,
        skill.instructions,
      ].join("\n"),
    })),
    ...(options.systemContext
      ? [{ role: "system" as const, content: options.systemContext }]
      : []),
    ...(options.history ?? []),
    { role: "user", content: options.userMessage },
    ...options.conversation,
  ];
}

