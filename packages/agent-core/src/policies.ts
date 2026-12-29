import { resolveContextBudget } from "./context-budget";

export type AgentPolicies = {
  maxSteps: number;
  maxToolCalls: number;
  maxActiveSkills: number;
  planningEnabled: boolean;
  toolCallConcurrency: 1;
  modelRetries: number;
  modelIdleTimeoutMs?: number;
  contextWindowTokens: number;
  outputReserveTokens: number;
  safetyMarginTokens: number;
  toolMessageMaxTokens: number;
};

export const DEFAULT_AGENT_POLICIES: Readonly<AgentPolicies> = Object.freeze({
  maxSteps: 8,
  maxToolCalls: 16,
  maxActiveSkills: 1,
  planningEnabled: false,
  toolCallConcurrency: 1,
  modelRetries: 1,
  contextWindowTokens: 32_768,
  outputReserveTokens: 4_096,
  safetyMarginTokens: 1_024,
  toolMessageMaxTokens: 2_048,
});

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive safe integer`);
  }
  return value;
}

function nonNegativeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
  return value;
}

export function resolveAgentPolicies(
  overrides: Partial<AgentPolicies> = {},
): AgentPolicies {
  const policies = {
    ...DEFAULT_AGENT_POLICIES,
    ...overrides,
  };
  policies.maxSteps = positiveInteger(policies.maxSteps, "maxSteps");
  policies.maxToolCalls = nonNegativeInteger(
    policies.maxToolCalls,
    "maxToolCalls",
  );
  policies.maxActiveSkills = nonNegativeInteger(
    policies.maxActiveSkills,
    "maxActiveSkills",
  );
  policies.modelRetries = nonNegativeInteger(
    policies.modelRetries,
    "modelRetries",
  );
  policies.contextWindowTokens = positiveInteger(
    policies.contextWindowTokens,
    "contextWindowTokens",
  );
  policies.outputReserveTokens = positiveInteger(
    policies.outputReserveTokens,
    "outputReserveTokens",
  );
  policies.safetyMarginTokens = positiveInteger(
    policies.safetyMarginTokens,
    "safetyMarginTokens",
  );
  policies.toolMessageMaxTokens = positiveInteger(
    policies.toolMessageMaxTokens,
    "toolMessageMaxTokens",
  );
  resolveContextBudget({
    contextWindowTokens: policies.contextWindowTokens,
    outputReserveTokens: policies.outputReserveTokens,
    safetyMarginTokens: policies.safetyMarginTokens,
    toolMessageMaxTokens: policies.toolMessageMaxTokens,
  });
  if (policies.toolCallConcurrency !== 1) {
    throw new RangeError(
      "toolCallConcurrency must be 1 for the source-derived ReAct runtime",
    );
  }
  if (
    policies.modelIdleTimeoutMs !== undefined &&
    (!Number.isFinite(policies.modelIdleTimeoutMs) ||
      policies.modelIdleTimeoutMs <= 0)
  ) {
    throw new RangeError("modelIdleTimeoutMs must be positive");
  }
  return Object.freeze(policies);
}

