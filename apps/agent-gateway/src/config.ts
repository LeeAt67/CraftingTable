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
  };
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
  allowZero: boolean,
): number {
  const trimmed = value?.trim();
  if (!trimmed) {
    return fallback;
  }
  const parsed = Number(trimmed);
  if (
    !Number.isInteger(parsed) ||
    parsed < (allowZero ? 0 : 1) ||
    parsed > 65_535
  ) {
    throw new Error(`invalid positive integer: ${trimmed}`);
  }
  return parsed;
}
