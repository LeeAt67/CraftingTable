import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  createOpenAICompatibleModel,
  type ModelPort,
} from "@craftingtable/agent-model";
import type { LanguageModel } from "ai";
import type { GatewayConfig } from "./config";

export function createGatewayModel(
  config: Pick<
    GatewayConfig,
    "agentBaseURL" | "agentAPIKey" | "agentModel"
  >,
): LanguageModel | null {
  const baseURL = config.agentBaseURL?.trim();
  const apiKey = config["agentAPIKey"]?.trim();
  const modelId = config.agentModel?.trim();
  if (!baseURL || !apiKey || !modelId) {
    return null;
  }
  const provider = createOpenAICompatible({
    name: "craftingtable",
    baseURL,
    apiKey,
  });
  return provider.chatModel(modelId);
}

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
