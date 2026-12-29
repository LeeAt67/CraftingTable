import { resolveContextBudget } from "@craftingtable/agent-core";

export type GatewayConfig = {
  port: number;
  goAPIURL: string;
  internalToken: string;
  knowledgeServiceURL: string;
  knowledgeInternalToken: string;
  agentBaseURL?: string;
  agentAPIKey?: string;
  agentModel?: string;
  agentSystemPrompt?: string;
  maxSteps: number;
  contextWindowTokens: number;
  outputReserveTokens: number;
  safetyMarginTokens: number;
  toolMessageMaxTokens: number;
};

export function loadGatewayConfig(
  env: NodeJS.ProcessEnv = process.env,
): GatewayConfig {
  const internalToken = env.CRAFTINGTABLE_INTERNAL_TOKEN?.trim();
  if (!internalToken) {
    throw new Error("CRAFTINGTABLE_INTERNAL_TOKEN is required");
  }
  const knowledgeInternalToken = env.KNOWLEDGE_INTERNAL_TOKEN?.trim();
  if (!knowledgeInternalToken) {
    throw new Error("KNOWLEDGE_INTERNAL_TOKEN is required");
  }
  const port = parsePositiveInteger(env.AGENT_GATEWAY_PORT, 3002, true);
  const maxSteps = parsePositiveInteger(
    env.CRAFTINGTABLE_AGENT_MAX_MODEL_STEPS,
    8,
    false,
  );
  const contextBudget = resolveContextBudget({
    contextWindowTokens: parsePositiveInteger(
      env.CRAFTINGTABLE_AGENT_CONTEXT_WINDOW_TOKENS,
      32_768,
      false,
      2_000_000,
    ),
    outputReserveTokens: parsePositiveInteger(
      env.CRAFTINGTABLE_AGENT_OUTPUT_RESERVE_TOKENS,
      4_096,
      false,
    ),
    safetyMarginTokens: parsePositiveInteger(
      env.CRAFTINGTABLE_AGENT_CONTEXT_SAFETY_MARGIN_TOKENS,
      1_024,
      false,
    ),
    toolMessageMaxTokens: parsePositiveInteger(
      env.CRAFTINGTABLE_AGENT_TOOL_MESSAGE_MAX_TOKENS,
      2_048,
      false,
    ),
  });
  return {
    port,
    goAPIURL:
      env.CRAFTINGTABLE_GO_API_URL?.trim() || "http://127.0.0.1:3001",
    internalToken,
    knowledgeServiceURL:
      env.KNOWLEDGE_SERVICE_URL?.trim() || "http://127.0.0.1:3003",
    knowledgeInternalToken,
    agentBaseURL: env.CRAFTINGTABLE_AGENT_BASE_URL?.trim(),
    agentAPIKey: env["CRAFTINGTABLE_AGENT_API_KEY"]?.trim(),
    agentModel: env.CRAFTINGTABLE_AGENT_MODEL?.trim(),
    agentSystemPrompt: env.CRAFTINGTABLE_AGENT_SYSTEM_PROMPT?.trim(),
    maxSteps,
    contextWindowTokens: contextBudget.contextWindowTokens,
    outputReserveTokens: contextBudget.outputReserveTokens,
    safetyMarginTokens: contextBudget.safetyMarginTokens,
    toolMessageMaxTokens: contextBudget.toolMessageMaxTokens,
  };
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
  allowZero: boolean,
  max = 65_535,
): number {
  const trimmed = value?.trim();
  if (!trimmed) {
    return fallback;
  }
  const parsed = Number(trimmed);
  if (
    !Number.isInteger(parsed) ||
    parsed < (allowZero ? 0 : 1) ||
    parsed > max
  ) {
    throw new Error(`invalid positive integer: ${trimmed}`);
  }
  return parsed;
}
