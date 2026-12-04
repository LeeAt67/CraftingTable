import { tool, type Tool } from "ai";
import { z } from "zod";
import type { SkillDefinition } from "../runtime/types";

export type SkillLoadResult =
  | { ok: true; skill: SkillDefinition }
  | {
      ok: false;
      error: {
        code: "SKILL_NOT_FOUND";
        message: string;
      };
    };

export function defineSkill(definition: SkillDefinition): SkillDefinition {
  if (!definition.name.trim()) {
    throw new Error("Skill name must not be empty");
  }
  if (!definition.version.trim()) {
    throw new Error(`Skill ${definition.name} must have a version`);
  }

  return definition;
}

export class RunScopedSkillState {
  private readonly skillsByName: Map<string, SkillDefinition>;
  private readonly loaded = new Set<string>();

  constructor(options: {
    skills: readonly SkillDefinition[];
    registeredToolNames: ReadonlySet<string>;
  }) {
    this.skillsByName = new Map();

    for (const skill of options.skills) {
      if (this.skillsByName.has(skill.name)) {
        throw new Error(`Duplicate skill ${skill.name}`);
      }
      for (const toolName of skill.tools) {
        if (!options.registeredToolNames.has(toolName)) {
          throw new Error(
            `Skill ${skill.name} references unknown tool ${toolName}`,
          );
        }
      }
      this.skillsByName.set(skill.name, skill);
    }
  }

  get activeTools(): string[] {
    const tools = new Set<string>();
    for (const skillName of this.loaded) {
      const skill = this.skillsByName.get(skillName);
      for (const toolName of skill?.tools ?? []) {
        tools.add(toolName);
      }
    }

    return ["skill_load", ...tools];
  }

  has(skillName: string): boolean {
    return this.loaded.has(skillName);
  }

  load(skillName: string): SkillLoadResult {
    const skill = this.skillsByName.get(skillName);
    if (!skill) {
      return {
        ok: false,
        error: {
          code: "SKILL_NOT_FOUND",
          message: `Unknown skill: ${skillName}`,
        },
      };
    }

    this.loaded.add(skillName);
    return { ok: true, skill };
  }

  instructions(baseInstructions?: string): string {
    const loadedInstructions = [...this.loaded].map(
      (skillName) => this.skillsByName.get(skillName)?.instructions ?? "",
    );

    return [baseInstructions, ...loadedInstructions]
      .filter(
        (instruction): instruction is string =>
          typeof instruction === "string" && instruction.trim().length > 0,
      )
      .join("\n\n");
  }
}

export function createSkillLoadTool(
  state: RunScopedSkillState,
): Tool<{ name: string }, SkillLoadResult> {
  return tool({
    description:
      "Load a skill before using its tools. Returns the skill instructions and tool access.",
    inputSchema: z.object({
      name: z.string().min(1),
    }),
    execute: async ({ name }) => state.load(name),
  });
}
