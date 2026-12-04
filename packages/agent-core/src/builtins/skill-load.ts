import { z } from "zod";

export const SKILL_LOAD_TOOL_NAME = "skill_load";
export const SKILL_LOAD_DESCRIPTION =
  "Activate a registered Skill. After activation, use only the tools allowed by that Skill.";
export const SKILL_LOAD_INPUT_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    name: { type: "string", minLength: 1 },
  },
  required: ["name"],
  additionalProperties: false,
});

const skillLoadArgumentsSchema = z.object({
  name: z.string().min(1),
});

export function parseSkillLoadArguments(input: unknown) {
  return skillLoadArgumentsSchema.safeParse(input);
}

