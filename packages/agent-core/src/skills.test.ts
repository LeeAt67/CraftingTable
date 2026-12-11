import { describe, expect, it } from "vitest";
import {
  createSkillLoadModelTool,
  parseSkillLoadArguments,
} from "./builtins/skill-load";
import {
  buildSkillCatalog,
  createSkillLoadInputSchema,
} from "./skills";

const skills = [
  {
    name: "today",
    version: "1.0.0",
    title: "Today",
    description: "Read tasks, events, and daily summaries.",
    instructions: "Use today_search.",
    allowedTools: ["today_search"],
    enabled: true,
  },
  {
    name: "calendar",
    version: "1.0.0",
    title: "Calendar",
    description: "Read and update calendar events.",
    instructions: "Use calendar tools.",
    allowedTools: ["calendar_search"],
    enabled: true,
  },
  {
    name: "disabled",
    version: "1.0.0",
    title: "Disabled",
    description: "This Skill should stay hidden.",
    instructions: "Never expose this.",
    allowedTools: ["disabled_tool"],
    enabled: false,
  },
] as const;

describe("skill model exposure", () => {
  it("builds a discovery-only catalog without full instructions", () => {
    const catalog = buildSkillCatalog(skills);

    expect(catalog).toContain("Use the loadSkill tool");
    expect(catalog).toContain(
      "- today: Today - Read tasks, events, and daily summaries.",
    );
    expect(catalog).not.toContain("Use today_search.");
    expect(catalog).not.toContain("disabled:");
  });

  it("omits the catalog when no enabled Skill exists", () => {
    expect(buildSkillCatalog([])).toBeUndefined();
    expect(buildSkillCatalog([skills[2]])).toBeUndefined();
  });

  it("constrains loadSkill names to the supplied registered skills", () => {
    const schema = createSkillLoadInputSchema(["calendar", "today"]);

    expect(schema.safeParse({ name: "today" }).success).toBe(true);
    expect(schema.safeParse({ name: "missing" }).success).toBe(false);
  });

  it("rejects an unregistered name before Skill activation", () => {
    const result = parseSkillLoadArguments(
      { name: "missing" },
      ["calendar", "today"],
    );

    expect(result.success).toBe(false);
  });

  it("exposes the same registered names in the model tool enum", () => {
    expect(createSkillLoadModelTool(["today", "calendar"])).toMatchObject({
      name: "loadSkill",
      inputSchema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            enum: ["calendar", "today"],
          },
        },
        required: ["name"],
        additionalProperties: false,
      },
    });
  });

  it("does not create a model tool without registered skills", () => {
    expect(createSkillLoadModelTool([])).toBeUndefined();
  });
});
