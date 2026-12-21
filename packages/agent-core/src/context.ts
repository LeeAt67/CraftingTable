import type {
  ModelMessage,
  ModelToolDefinition,
} from "@craftingtable/agent-model";
import {
  LOAD_SKILL_TOOL_NAME,
  type SkillDefinition,
} from "@craftingtable/agent-skills";
import type { ToolDefinition } from "@craftingtable/agent-tools";
import { INTERACTIVE_BUILTIN_TOOL_NAMES } from "./builtins/generative-ui";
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

function enumValues(values: readonly unknown[]): string[] {
  return values.filter((value): value is string => typeof value === "string");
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

function zodToJsonSchema(schema: unknown): Record<string, unknown> {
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
            : zodToJsonSchema(definition.type),
      };
      break;
    case "ZodObject": {
      const shape = definition.shape?.() ?? {};
      const properties = Object.fromEntries(
        Object.entries(shape).map(([key, value]) => [
          key,
          zodToJsonSchema(value),
        ]),
      );
      const required = Object.entries(shape)
        .filter(([, value]) => value._def?.typeName !== "ZodOptional")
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
    case "ZodNullable":
    case "ZodDefault":
      result = definition.innerType === undefined
        ? {}
        : zodToJsonSchema(definition.innerType);
      break;
    case "ZodEffects":
      result = definition.schema === undefined
        ? {}
        : zodToJsonSchema(definition.schema);
      break;
    case "ZodDiscriminatedUnion":
    case "ZodUnion":
      result = {
        anyOf: (definition.options ?? []).map(zodToJsonSchema),
      };
      break;
    default:
      result = {};
  }
  return withSchemaDescription(schema, result);
}

export function toModelToolDefinition(
  tool: ToolDefinition,
): ModelToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: zodToJsonSchema(tool.inputSchema),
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
  const interactiveBuiltinsAvailable = INTERACTIVE_BUILTIN_TOOL_NAMES.filter(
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
    ...(options.history ?? []),
    { role: "user", content: options.userMessage },
    ...options.conversation,
  ];
}

