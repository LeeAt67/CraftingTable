import type { AgentError } from "@craftingtable/agent-protocol";
import {
  LOAD_SKILL_TOOL_NAME,
  type SkillDefinition,
} from "@craftingtable/agent-skills";
import { ASK_QUESTION_TOOL_NAME } from "./builtins/ask-question";
import { buildSkillCatalog } from "./skills";

export type AgentStopReason =
  | "model-finished"
  | "max-steps"
  | "max-tool-calls"
  | "cancelled"
  | "fatal-error";

export type AgentStopDecision =
  | { stopped: false }
  | {
      stopped: true;
      reason: AgentStopReason;
      finishReason?: string;
    };

export type AgentStepPlan = {
  stepIndex: number;
  activeSkills: readonly SkillDefinition[];
  activeToolNames: readonly string[];
  instructions?: string;
  toolChoice: "auto";
};

function uniqueSorted(names: readonly string[]): string[] {
  return [...new Set(names)].sort((left, right) =>
    left.localeCompare(right),
  );
}

export function prepareAgentStep(input: {
  stepIndex: number;
  baseInstructions?: string;
  toolNames: readonly string[];
  skills: readonly SkillDefinition[];
  activeSkills: readonly SkillDefinition[];
  maxActiveSkills: number;
}): AgentStepPlan {
  const enabledSkills = input.skills.filter((skill) => skill.enabled);
  const skillModeEnabled =
    enabledSkills.length > 0 && input.maxActiveSkills > 0;
  const askQuestionVisible = input.toolNames.includes(
    ASK_QUESTION_TOOL_NAME,
  );
  const atSkillLimit =
    input.activeSkills.length >= input.maxActiveSkills;

  const activeToolNames = !skillModeEnabled
    ? uniqueSorted(input.toolNames)
    : input.activeSkills.length === 0
      ? uniqueSorted([
          ...(askQuestionVisible ? [ASK_QUESTION_TOOL_NAME] : []),
          LOAD_SKILL_TOOL_NAME,
        ])
      : uniqueSorted([
          ...(askQuestionVisible ? [ASK_QUESTION_TOOL_NAME] : []),
          ...input.activeSkills.flatMap((skill) => skill.allowedTools),
          ...(!atSkillLimit ? [LOAD_SKILL_TOOL_NAME] : []),
        ]);

  const catalog = skillModeEnabled
    ? buildSkillCatalog(enabledSkills)
    : undefined;
  const instructions = [input.baseInstructions, catalog]
    .filter((value): value is string => Boolean(value))
    .join("\n\n");

  return {
    stepIndex: input.stepIndex,
    activeSkills: Object.freeze([...input.activeSkills]),
    activeToolNames: Object.freeze(activeToolNames),
    ...(instructions ? { instructions } : {}),
    toolChoice: "auto",
  };
}

export function evaluateAgentStop(input: {
  stepIndex: number;
  maxSteps: number;
  hasToolCalls: boolean;
  signalAborted: boolean;
  terminalError?: AgentError;
  toolCallBudgetExceeded: boolean;
  finishReason?: string;
}): AgentStopDecision {
  const stopped = (
    reason: AgentStopReason,
  ): AgentStopDecision => ({
    stopped: true,
    reason,
    ...(input.finishReason === undefined
      ? {}
      : { finishReason: input.finishReason }),
  });

  if (input.signalAborted) {
    return stopped("cancelled");
  }
  if (input.terminalError) {
    return stopped("fatal-error");
  }
  if (input.toolCallBudgetExceeded) {
    return stopped("max-tool-calls");
  }
  if (!input.hasToolCalls) {
    return stopped("model-finished");
  }
  if (input.stepIndex + 1 >= input.maxSteps) {
    return stopped("max-steps");
  }
  return { stopped: false };
}
