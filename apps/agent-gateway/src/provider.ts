import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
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
