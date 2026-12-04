import type { SkillRegistry } from "./registry";
import type { SkillLoadResult } from "./types";

export function loadSkill(
  registry: SkillRegistry,
  name: string,
): SkillLoadResult {
  const skill = registry.get(name);
  if (!skill) {
    return {
      ok: false,
      error: {
        code: "SKILL_NOT_FOUND",
        kind: "skill",
        message: `Skill ${name} is not registered`,
        retryable: false,
      },
    };
  }
  if (!skill.enabled) {
    return {
      ok: false,
      error: {
        code: "SKILL_DISABLED",
        kind: "skill",
        message: `Skill ${name} is disabled`,
        retryable: false,
      },
    };
  }

  return { ok: true, skill };
}
