import type { ModelToolDefinition } from "@craftingtable/agent-model";
import {
  LEGACY_SKILL_LOAD_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
} from "@craftingtable/agent-skills";
import { z } from "zod";

/** @deprecated Use LOAD_SKILL_TOOL_NAME for new Skill exposure code. */
export const SKILL_LOAD_TOOL_NAME = LEGACY_SKILL_LOAD_TOOL_NAME;
export const SKILL_LOAD_DESCRIPTION =
  "Load a registered Skill and expose only the tools allowed by that Skill.";

/** @deprecated Use createSkillLoadModelTool(skillNames). */
export const SKILL_LOAD_INPUT_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    name: { type: "string", minLength: 1 },
  },
  required: ["name"],
  additionalProperties: false,
});

const legacySkillLoadArgumentsSchema = z.object({
  name: z.string().min(1),
});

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
  skillNames?: readonly string[],
) {
  return skillNames === undefined
    ? legacySkillLoadArgumentsSchema.safeParse(input)
    : createSkillLoadInputSchema(skillNames).safeParse(input);
}

