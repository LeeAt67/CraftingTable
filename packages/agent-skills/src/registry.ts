import type { ToolRegistry } from "@craftingtable/agent-tools";
import { z } from "zod";
import type {
  SkillDefinition,
  SkillError,
  SkillErrorCode,
} from "./types";
import {
  LEGACY_SKILL_LOAD_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
} from "./types";

const reservedSkillTools = new Set([
  LOAD_SKILL_TOOL_NAME,
  LEGACY_SKILL_LOAD_TOOL_NAME,
]);

const skillDefinitionSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  version: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  instructions: z.string().min(1),
  allowedTools: z.array(z.string().min(1)),
  enabled: z.boolean(),
});

export class SkillRegistryError extends Error {
  readonly code: SkillErrorCode;
  readonly kind = "skill";

  constructor(code: SkillErrorCode, message: string, options?: ErrorOptions) {
    super(`${code}: ${message}`, options);
    this.name = "SkillRegistryError";
    this.code = code;
  }

  toSkillError(): SkillError {
    return {
      code: this.code,
      kind: this.kind,
      message: this.message,
      retryable: false,
    };
  }
}

export class SkillRegistry {
  private readonly skillsByName = new Map<string, SkillDefinition>();

  constructor(skills: Iterable<SkillDefinition> = []) {
    for (const skill of skills) {
      const normalized = defineSkill(skill);
      if (this.skillsByName.has(normalized.name)) {
        throw new SkillRegistryError(
          "SKILL_DUPLICATE",
          `Skill ${normalized.name} is already registered`,
        );
      }
      this.skillsByName.set(normalized.name, normalized);
    }
  }

  register(definition: SkillDefinition, tools: ToolRegistry): this {
    const skill = defineSkill(definition);
    if (this.skillsByName.has(skill.name)) {
      throw new SkillRegistryError(
        "SKILL_DUPLICATE",
        `Skill ${skill.name} is already registered`,
      );
    }

    for (const toolName of skill.allowedTools) {
      if (!tools.has(toolName)) {
        throw new SkillRegistryError(
          "SKILL_UNKNOWN_TOOL",
          `Skill ${skill.name} references unknown tool ${toolName}`,
        );
      }
    }

    this.skillsByName.set(skill.name, skill);
    return this;
  }

  has(name: string): boolean {
    return this.skillsByName.has(name);
  }

  get(name: string): SkillDefinition | undefined {
    return this.skillsByName.get(name);
  }

  list(): readonly SkillDefinition[] {
    return Object.freeze(
      [...this.skillsByName.values()].sort((left, right) =>
        left.name.localeCompare(right.name),
      ),
    );
  }

  get size(): number {
    return this.skillsByName.size;
  }
}

export function defineSkill(input: SkillDefinition): SkillDefinition {
  const parsed = skillDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    throw new SkillRegistryError(
      "SKILL_INVALID_DEFINITION",
      `Invalid Skill definition: ${parsed.error.message}`,
    );
  }

  const allowedTools = [...parsed.data.allowedTools];
  if (new Set(allowedTools).size !== allowedTools.length) {
    throw new SkillRegistryError(
      "SKILL_INVALID_DEFINITION",
      `Skill ${parsed.data.name} contains duplicate tools`,
    );
  }
  const reservedTool = allowedTools.find((toolName) =>
    reservedSkillTools.has(toolName),
  );
  if (reservedTool) {
    throw new SkillRegistryError(
      "SKILL_RESERVED_TOOL",
      `Skill ${parsed.data.name} cannot declare reserved tool ${reservedTool}`,
    );
  }

  return Object.freeze({
    ...parsed.data,
    allowedTools: Object.freeze(allowedTools),
  });
}
