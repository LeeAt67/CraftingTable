export type AgentPolicies = {
  maxSteps: number;
  maxToolCalls: number;
  maxActiveSkills: number;
  toolCallConcurrency: 1;
  modelRetries: number;
  modelIdleTimeoutMs?: number;
};

export const DEFAULT_AGENT_POLICIES: Readonly<AgentPolicies> = Object.freeze({
  maxSteps: 8,
  maxToolCalls: 16,
  maxActiveSkills: 1,
  toolCallConcurrency: 1,
  modelRetries: 1,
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

