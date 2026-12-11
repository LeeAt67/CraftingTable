export const LOAD_SKILL_TOOL_NAME = "loadSkill";
export const LEGACY_SKILL_LOAD_TOOL_NAME = "skill_load";
export const RESERVED_SKILL_TOOL = LOAD_SKILL_TOOL_NAME;

export type SkillDefinition = {
  name: string;
  version: string;
  title: string;
  description: string;
  instructions: string;
  allowedTools: readonly string[];
  enabled: boolean;
};

export type SkillErrorCode =
  | "SKILL_DISABLED"
  | "SKILL_DUPLICATE"
  | "SKILL_INVALID_DEFINITION"
  | "SKILL_NOT_FOUND"
  | "SKILL_RESERVED_TOOL"
  | "SKILL_UNKNOWN_TOOL";

export type SkillError = {
  code: SkillErrorCode;
  kind: "skill";
  message: string;
  retryable: boolean;
};

export type SkillLoadResult =
  | {
      ok: true;
      skill: SkillDefinition;
    }
  | {
      ok: false;
      error: SkillError;
    };
