import type { ModelToolDefinition } from "@craftingtable/agent-model";
import { LOAD_SKILL_TOOL_NAME } from "@craftingtable/agent-skills";
import { z } from "zod";

export const SKILL_LOAD_DESCRIPTION =
  "Load a registered Skill and expose only the tools allowed by that Skill.";

export function createSkillLoadInputSchema(
  skillNames: readonly string[],
) {
  const names = [...new Set(skillNames)].sort();
  if (names.length === 0) {
    throw new RangeError("loadSkill requires at least one registered Skill");
  }
  return z
    .object({
      name: z.enum(names as [string, ...string[]]),
    })
    .strict();
}

export function createSkillLoadModelTool(
  skillNames: readonly string[],
): ModelToolDefinition | undefined {
  const names = [...new Set(skillNames)].sort();
  if (names.length === 0) {
    return undefined;
  }
  return {
    name: LOAD_SKILL_TOOL_NAME,
    description: SKILL_LOAD_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          enum: names,
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  };
}

export function parseSkillLoadArguments(
  input: unknown,
  skillNames: readonly string[],
) {
  return createSkillLoadInputSchema(skillNames).safeParse(input);
}

