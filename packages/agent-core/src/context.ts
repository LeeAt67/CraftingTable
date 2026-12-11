import type {
  ModelMessage,
  ModelToolDefinition,
} from "@craftingtable/agent-model";
import {
  LEGACY_SKILL_LOAD_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
  type SkillDefinition,
} from "@craftingtable/agent-skills";
import type { ToolDefinition } from "@craftingtable/agent-tools";
import { ASK_QUESTION_TOOL_NAME } from "./builtins/ask-question";
import { createSkillLoadModelTool } from "./builtins/skill-load";

type InternalZodDefinition = {
  typeName?: string;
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

function zodToJsonSchema(schema: unknown): Record<string, unknown> {
  const definition = (schema as InternalZodSchema)._def;
  switch (definition?.typeName) {
    case "ZodString":
      return { type: "string" };
    case "ZodNumber":
      return { type: "number" };
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodLiteral":
      return { const: (definition as InternalZodDefinition & {
        value?: unknown;
      }).value };
    case "ZodEnum":
      return { type: "string", enum: enumValues(definition.values ?? []) };
    case "ZodArray":
      return {
        type: "array",
        items:
          definition.type === undefined
            ? {}
            : zodToJsonSchema(definition.type),
      };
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
      return {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      };
    }
    case "ZodOptional":
    case "ZodNullable":
    case "ZodDefault":
      return definition.innerType === undefined
        ? {}
        : zodToJsonSchema(definition.innerType);
    case "ZodEffects":
      return definition.schema === undefined
        ? {}
        : zodToJsonSchema(definition.schema);
    case "ZodDiscriminatedUnion":
    case "ZodUnion":
      return {
        anyOf: (definition.options ?? []).map(zodToJsonSchema),
      };
    default:
      return {};
  }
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
  const askQuestionAvailable = options.toolNames.includes(
    ASK_QUESTION_TOOL_NAME,
  );
  if (options.activeSkills.length === 0) {
    return Object.freeze(
      [
        LEGACY_SKILL_LOAD_TOOL_NAME,
        ...(askQuestionAvailable ? [ASK_QUESTION_TOOL_NAME] : []),
      ].sort(),
    );
  }
  const allowed = options.activeSkills.flatMap(
    (skill) => skill.allowedTools,
  );
  return Object.freeze(
    [
      ...new Set([
        ...(askQuestionAvailable ? [ASK_QUESTION_TOOL_NAME] : []),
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
    if (
      name === LOAD_SKILL_TOOL_NAME ||
      name === LEGACY_SKILL_LOAD_TOOL_NAME
    ) {
      const skillTool = createSkillLoadModelTool(options.skillNames);
      if (!skillTool) {
        return [];
      }
      return [
        name === LEGACY_SKILL_LOAD_TOOL_NAME
          ? { ...skillTool, name: LEGACY_SKILL_LOAD_TOOL_NAME }
          : skillTool,
      ];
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

