import {
  createOpenAICompatibleModel,
  type ModelPort,
} from "@craftingtable/agent-model";
import type { GatewayConfig } from "./config";

export function createGatewayModelPort(
  config: Pick<
    GatewayConfig,
    "agentBaseURL" | "agentAPIKey" | "agentModel"
  >,
): ModelPort | null {
  const baseURL = config.agentBaseURL?.trim();
  const modelId = config.agentModel?.trim();
  if (!baseURL || !modelId) {
    return null;
  }
  return createOpenAICompatibleModel({
    baseURL,
    modelId,
    ...(config.agentAPIKey?.trim()
      ? { apiKey: config.agentAPIKey.trim() }
      : {}),
  });
}
