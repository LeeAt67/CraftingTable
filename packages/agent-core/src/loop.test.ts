import { describe, expect, it } from "vitest";
import { evaluateAgentStop, prepareAgentStep } from "./loop";

const skill = {
  name: "today",
  version: "1.0.0",
  title: "Today",
  description: "Read today's data.",
  instructions: "Use today_search.",
  allowedTools: ["today_search"],
  enabled: true,
} as const;

describe("prepareAgentStep", () => {
  it("keeps interactive builtins visible before a skill is loaded", () => {
    const plan = prepareAgentStep({
      stepIndex: 0,
      baseInstructions: "You are CraftingTable.",
      toolNames: ["ask_question", "render_ui", "today_search"],
      skills: [skill],
      activeSkills: [],
      maxActiveSkills: 1,
    });

    expect(plan.activeToolNames).toEqual([
      "ask_question",
      "loadSkill",
      "render_ui",
    ]);
    expect(plan.instructions).toContain("Available Skills:");
    expect(plan.instructions).not.toContain("Use today_search.");
  });

  it("keeps interactive builtins visible after a skill is active", () => {
    const plan = prepareAgentStep({
      stepIndex: 1,
      toolNames: [
        "ask_question",
        "render_ui",
        "today_search",
        "calendar_write",
      ],
      skills: [skill],
      activeSkills: [skill],
      maxActiveSkills: 1,
    });

    expect(plan.activeToolNames).toEqual([
      "ask_question",
      "render_ui",
      "today_search",
    ]);
  });

  it("treats maxActiveSkills zero as no-Skill mode", () => {
    const plan = prepareAgentStep({
      stepIndex: 0,
      toolNames: ["ask_question", "render_ui", "today_search"],
      skills: [skill],
      activeSkills: [],
      maxActiveSkills: 0,
    });

    expect(plan.activeToolNames).toEqual([
      "ask_question",
      "render_ui",
      "today_search",
    ]);
    expect(plan.instructions).toBeUndefined();
  });

  it("treats disabled-only Skills as no-Skill mode", () => {
    const plan = prepareAgentStep({
      stepIndex: 0,
      toolNames: ["ask_question", "render_ui", "today_search"],
      skills: [{ ...skill, enabled: false }],
      activeSkills: [],
      maxActiveSkills: 1,
    });

    expect(plan.activeToolNames).toEqual([
      "ask_question",
      "render_ui",
      "today_search",
    ]);
    expect(plan.instructions).toBeUndefined();
  });
});

describe("evaluateAgentStop", () => {
  const base = {
    stepIndex: 0,
    maxSteps: 4,
    hasToolCalls: false,
    signalAborted: false,
    toolCallBudgetExceeded: false,
  };

  it("completes when the model stops calling tools", () => {
    expect(
      evaluateAgentStop({
        ...base,
        finishReason: "stop",
      }),
    ).toEqual({
      stopped: true,
      reason: "model-finished",
      finishReason: "stop",
    });
  });

  it("reports max steps after a tool-calling final step", () => {
    expect(
      evaluateAgentStop({
        ...base,
        stepIndex: 3,
        hasToolCalls: true,
        finishReason: "tool-calls",
      }),
    ).toEqual({
      stopped: true,
      reason: "max-steps",
      finishReason: "tool-calls",
    });
  });
});
