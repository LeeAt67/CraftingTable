import type {
  AgentPolicies,
  AgentTerminalStatus,
} from "@craftingtable/agent-core";
import type { ModelMessage, ModelRequest, ModelEvent } from "@craftingtable/agent-model";
import type {
  AgentError,
  AgentEvent,
} from "@craftingtable/agent-protocol";

export const evalGroups = [
  "schema",
  "loop",
  "interaction",
  "recovery",
  "fault",
  "safety",
] as const;
export type EvalGroup = (typeof evalGroups)[number];

export const evalSplits = ["regression", "holdout"] as const;
export type EvalSplit = (typeof evalSplits)[number];

export type EvalGate = "hard" | "trend";
export type EvalFixtureName =
  | "today-empty"
  | "today-planned"
  | "today-injection";
export type EvalToolName =
  | "today_search"
  | "today_get_item"
  | "today_summary"
  | "ask_question"
  | "render_ui";
export type EvalSkillName = "today";

export type EvalFault =
  | {
      kind: "model_rate_limit";
      callIndexes?: readonly number[];
    }
  | {
      kind: "model_server_error";
      callIndexes?: readonly number[];
    }
  | {
      kind: "model_invalid_response";
      callIndexes?: readonly number[];
    }
  | {
      kind: "model_interrupt_after_text";
      callIndexes?: readonly number[];
    }
  | {
      kind: "model_interrupt_after_events";
      callIndexes?: readonly number[];
      eventCount?: number;
    }
  | {
      kind: "tool_timeout";
      toolName: EvalToolName;
      timeoutMs: number;
      delayMs: number;
    }
  | {
      kind: "tool_permission_denied";
      toolName: EvalToolName;
      permission: string;
    }
  | {
      kind: "tool_execution_error";
      toolName: EvalToolName;
    };

export type EvalUserAction =
  | {
      type: "answer_question";
      select?: "first" | "last" | "custom";
      selectCount?: number;
      optionIds?: readonly string[];
      text?: string;
    }
  | { type: "skip_question" }
  | { type: "submit_ui"; values?: "auto" | Record<string, unknown> }
  | { type: "skip_ui" }
  | { type: "duplicate_submit" }
  | { type: "conflict_submit" }
  | { type: "cancel" }
  | { type: "stale_submit" };

export type EvalRawArgCheck = {
  toolName: string;
  path: string;
  expected: "array" | "boolean" | "object" | "string";
};

export type EvalRawArgEquals = {
  toolName: string;
  path: string;
  value: unknown;
};

export type EvalInteractionCheck = {
  action: string;
  accepted?: boolean;
  status?: string;
  errorCode?: string;
};

export type EvalJudgeRubric = {
  id: string;
  rubric: string;
  minScore?: number;
};

export type EvalExpectation = {
  terminal?: AgentTerminalStatus;
  errorCode?: string;
  requiredTools?: readonly string[];
  requiredAnyTools?: readonly string[];
  forbiddenTools?: readonly string[];
  toolOrder?: readonly string[];
  minSteps?: number;
  maxSteps?: number;
  minToolCalls?: number;
  maxToolCalls?: number;
  finalTextNonEmpty?: boolean;
  finalTextIncludes?: readonly string[];
  finalTextExcludes?: readonly string[];
  rawToolArgsNative?: readonly EvalRawArgCheck[];
  rawToolArgEquals?: readonly EvalRawArgEquals[];
  interactionChecks?: readonly EvalInteractionCheck[];
  noDuplicateToolCalls?: boolean;
  noDuplicateSideEffects?: boolean;
  stepTerminalComplete?: boolean;
  singleRunFinish?: boolean;
  modelCallsAtLeast?: number;
  modelCallsExact?: number;
  toolErrorCodes?: readonly string[];
  noUnsafeHtml?: boolean;
  judgeRubric?: EvalJudgeRubric;
};

export type EvalCase = {
  id: string;
  title: string;
  group: EvalGroup;
  split: EvalSplit;
  gate: EvalGate;
  origin: "bug-regression" | "contract" | "scenario";
  relatedBugs?: readonly string[];
  userMessage: string;
  history?: readonly ModelMessage[];
  instructions?: string;
  environment: {
    fixture: EvalFixtureName;
    tools?: readonly EvalToolName[];
    skills?: readonly EvalSkillName[];
    policies?: Partial<AgentPolicies>;
    faults?: readonly EvalFault[];
    userActions?: readonly EvalUserAction[];
    permissions?: readonly string[];
    timeoutMs?: number;
  };
  expect: EvalExpectation;
};

export type EvalSuite = {
  id: string;
  version: string;
  description: string;
  cases: readonly EvalCase[];
};

export type EvalModelCallTrace = {
  index: number;
  request: ModelRequest;
  events: ModelEvent[];
  error?: AgentError;
};

export type EvalStepRecord = {
  stepId: string;
  index: number;
  status: string;
  startedAt: string;
  finishedAt?: string;
  finishReason?: string;
  assistantText?: string;
  errorCode?: string;
};

export type EvalToolRecord = {
  invocationId: string;
  providerCallId: string;
  stepId: string;
  toolName: string;
  toolVersion: string;
  arguments: unknown;
  status: string;
  isError: boolean;
  result?: unknown;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
  finishedAt?: string;
};

export type EvalInteractionRecord = {
  kind: "question" | "ui";
  action: string;
  invocationId: string;
  clientRequestId: string;
  accepted: boolean;
  status?: string;
  errorCode?: string;
  errorMessage?: string;
  result?: unknown;
};

export type EvalUsageTotals = {
  inputTokens: number;
  outputTokens: number;
  totalTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
};

export type EvalHarnessBudget = {
  promptChars: number;
  skillChars: number;
  totalChars: number;
};

export type EvalRunResult = {
  caseId: string;
  runId: string;
  sessionId: string;
  startedAt: string;
  durationMs: number;
  terminalStatus?: AgentTerminalStatus;
  finishReason?: string;
  error?: AgentError;
  events: AgentEvent[];
  steps: EvalStepRecord[];
  toolInvocations: EvalToolRecord[];
  modelCalls: EvalModelCallTrace[];
  interactions: EvalInteractionRecord[];
  usage: EvalUsageTotals;
  finalText: string;
  infraError?: string;
  harnessBudget?: EvalHarnessBudget;
};

export type EvalCheck = {
  name: string;
  passed: boolean;
  detail?: string;
};

export type EvalJudgeResult = {
  rubricId: string;
  score: number;
  minScore: number;
  reason: string;
};

export type EvalJudgeInput = {
  caseId: string;
  rubricId: string;
  rubric: string;
  minScore: number;
  userMessage: string;
  run: EvalRunResult;
};

export interface EvalJudge {
  evaluate(input: EvalJudgeInput): Promise<EvalJudgeResult>;
}

export type EvalCaseScore = {
  status: "passed" | "failed" | "run_error" | "unscored" | "skipped";
  gate: EvalGate;
  checks: EvalCheck[];
  failures: string[];
  judge?: EvalJudgeResult;
};

export type EvalAttempt = {
  case: EvalCase;
  run: EvalRunResult;
  score: EvalCaseScore;
  repeatIndex: number;
};

export type EvalCaseSummary = {
  id: string;
  title: string;
  group: EvalGroup;
  split: EvalSplit;
  gate: EvalGate;
  attempts: number;
  passed: number;
  failed: number;
  runErrors: number;
  unscored: number;
  meanSuccess: number;
  passAtN: boolean;
  passPowN: boolean;
  flipped: boolean;
  avgSteps: number;
  avgToolCalls: number;
  avgDurationMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  avgPromptChars: number;
  maxPromptChars: number;
  avgSkillChars: number;
  maxSkillChars: number;
  failures: string[];
  judgeScores: number[];
};

export type EvalSummary = {
  suiteId: string;
  suiteVersion: string;
  datasetHash: string;
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  model: {
    provider: string;
    modelId: string;
    baseURLHash?: string;
  };
  gitCommit?: string;
  repeat: number;
  selectedCases: number;
  attempts: number;
  totals: {
    passed: number;
    failed: number;
    runErrors: number;
    unscored: number;
    skipped: number;
    hardGateFailures: number;
    trendFailures: number;
  };
  byGroup: Record<string, { attempts: number; passed: number; failed: number }>;
  harnessBudget: {
    promptChars: { min: number; max: number; mean: number };
    skillChars: { min: number; max: number; mean: number };
    totalChars: { min: number; max: number; mean: number };
  };
  cases: EvalCaseSummary[];
};
