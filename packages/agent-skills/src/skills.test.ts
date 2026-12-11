import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolRegistry, defineTool } from "@craftingtable/agent-tools";
import {
  SkillRegistry,
  defineSkill,
  loadSkill,
} from "./index";

function toolRegistry() {
  return new ToolRegistry().register(
    defineTool({
      name: "today_search",
      version: "1.0.0",
      description: "Search today tasks.",
      inputSchema: z.object({}),
      sideEffect: false,
      idempotent: true,
      execute: async () => [],
    }),
  );
}

const todaySkill = {
  name: "today",
  version: "1.0.0",
  title: "Today",
  description: "Manage today",
  instructions: "Use task tools.",
  allowedTools: ["today_search"],
  enabled: true,
};

describe("agent skills", () => {
  it("rejects a skill that references an unknown tool", () => {
    expect(() =>
      new SkillRegistry().register(
        {
          ...todaySkill,
          allowedTools: ["missing-tool"],
        },
        new ToolRegistry(),
      ),
    ).toThrowError("SKILL_UNKNOWN_TOOL");
  });

  it("loads an enabled registered skill", () => {
    const registry = new SkillRegistry().register(
      defineSkill(todaySkill),
      toolRegistry(),
    );

    expect(loadSkill(registry, "today")).toEqual({
      ok: true,
      skill: expect.objectContaining({
        name: "today",
        version: "1.0.0",
        allowedTools: ["today_search"],
      }),
    });
  });

  it("returns SKILL_NOT_FOUND without changing registry state", () => {
    const registry = new SkillRegistry().register(
      defineSkill(todaySkill),
      toolRegistry(),
    );

    expect(loadSkill(registry, "missing")).toMatchObject({
      ok: false,
      error: { code: "SKILL_NOT_FOUND" },
    });
    expect(registry.has("today")).toBe(true);
  });

  it("refuses to load a disabled skill", () => {
    const registry = new SkillRegistry().register(
      defineSkill({ ...todaySkill, enabled: false }),
      toolRegistry(),
    );

    expect(loadSkill(registry, "today")).toMatchObject({
      ok: false,
      error: { code: "SKILL_DISABLED" },
    });
  });

  it("rejects duplicate Skill names", () => {
    const registry = new SkillRegistry().register(
      defineSkill(todaySkill),
      toolRegistry(),
    );

    expect(() =>
      registry.register(defineSkill(todaySkill), toolRegistry()),
    ).toThrow("SKILL_DUPLICATE");
  });

  it("rejects duplicate Skill names supplied through the constructor", () => {
    expect(
      () => new SkillRegistry([todaySkill, todaySkill]),
    ).toThrow("SKILL_DUPLICATE");
  });

  it("rejects standard and legacy skill tool names in whitelists", () => {
    for (const reserved of ["loadSkill", "skill_load"]) {
      expect(() =>
        defineSkill({
          ...todaySkill,
          allowedTools: [reserved],
        }),
      ).toThrow("SKILL_RESERVED_TOOL");
    }
  });

  it("rejects duplicate tools in a Skill whitelist", () => {
    expect(() =>
      defineSkill({
        ...todaySkill,
        allowedTools: ["today_search", "today_search"],
      }),
    ).toThrow("SKILL_INVALID_DEFINITION");
  });
});
