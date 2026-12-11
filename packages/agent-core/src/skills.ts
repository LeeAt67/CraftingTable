import type { SkillDefinition } from "@craftingtable/agent-skills";

export { createSkillLoadInputSchema } from "./builtins/skill-load";

export function buildSkillCatalog(
  skills: readonly SkillDefinition[],
): string | undefined {
  const enabled = skills
    .filter((skill) => skill.enabled)
    .sort((left, right) => left.name.localeCompare(right.name));
  if (enabled.length === 0) {
    return undefined;
  }
  return [
    "## Skills",
    "",
    "Use the loadSkill tool when the user's request matches an available Skill.",
    "Load a Skill before using tools that belong to it.",
    "",
    "Available Skills:",
    ...enabled.map(
      (skill) => `- ${skill.name}: ${skill.title} - ${skill.description}`,
    ),
  ].join("\n");
}
