import { BASE_INSTRUCTIONS } from "./cases";
import { TODAY_SKILL_INSTRUCTIONS } from "./fixtures";
import type { EvalCase, EvalHarnessBudget } from "./types";

export function measureHarnessBudget(
  evalCase: EvalCase,
): EvalHarnessBudget {
  const promptChars = (evalCase.instructions ?? BASE_INSTRUCTIONS).length;
  const skillChars = evalCase.environment.skills?.includes("today")
    ? TODAY_SKILL_INSTRUCTIONS.length
    : 0;
  return {
    promptChars,
    skillChars,
    totalChars: promptChars + skillChars,
  };
}
