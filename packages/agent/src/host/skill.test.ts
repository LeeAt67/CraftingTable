import { describe, expect, it } from "vitest";
import {
  RunScopedSkillState,
  createSkillLoadTool,
  defineSkill,
} from "./skill";

const todaySkill = defineSkill({
  name: "today",
  title: "Today tasks",
  description: "Read and manage tasks.",
  version: "1.0.0",
  instructions: "Use today_search before answering task questions.",
  tools: ["today_search"],
});

describe("run-scoped skills", () => {
  it("starts with only skill_load and opens declared tools after loading", () => {
    const state = new RunScopedSkillState({
      skills: [todaySkill],
      registeredToolNames: new Set(["today_search"]),
    });

    expect(state.activeTools).toEqual(["skill_load"]);

    const loaded = state.load("today");

    expect(loaded.ok).toBe(true);
    expect(state.activeTools).toEqual(["skill_load", "today_search"]);
    expect(state.has("today")).toBe(true);
  });

  it("returns SKILL_NOT_FOUND without changing the whitelist", async () => {
    const state = new RunScopedSkillState({
      skills: [todaySkill],
      registeredToolNames: new Set(["today_search"]),
    });
    const loadTool = createSkillLoadTool(state);

    const result = await loadTool.execute?.({ name: "missing" }, {} as never);

    expect(result).toMatchObject({
      ok: false,
      error: { code: "SKILL_NOT_FOUND" },
    });
    expect(state.activeTools).toEqual(["skill_load"]);
  });

  it("does not leak loaded skills between runs", () => {
    const runA = new RunScopedSkillState({
      skills: [todaySkill],
      registeredToolNames: new Set(["today_search"]),
    });
    const runB = new RunScopedSkillState({
      skills: [todaySkill],
      registeredToolNames: new Set(["today_search"]),
    });

    runA.load("today");

    expect(runA.has("today")).toBe(true);
    expect(runB.activeTools).toEqual(["skill_load"]);
  });

  it("rejects skills that reference an unregistered tool", () => {
    expect(
      () =>
        new RunScopedSkillState({
          skills: [todaySkill],
          registeredToolNames: new Set(),
        }),
    ).toThrow("Skill today references unknown tool today_search");
  });
});
