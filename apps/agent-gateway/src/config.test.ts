import { describe, expect, it } from "vitest";
import { loadGatewayConfig } from "./config";

describe("loadGatewayConfig", () => {
  it("defaults maxSteps to the Agent Core policy", () => {
    const config = loadGatewayConfig({
      CRAFTINGTABLE_INTERNAL_TOKEN: "test-token",
      KNOWLEDGE_INTERNAL_TOKEN: "knowledge-test-token",
    });

    expect(config.maxSteps).toBe(8);
    expect(config.contextWindowTokens).toBe(32_768);
    expect(config.outputReserveTokens).toBe(4_096);
    expect(config.safetyMarginTokens).toBe(1_024);
    expect(config.toolMessageMaxTokens).toBe(2_048);
  });

  it("loads context budget overrides from the environment", () => {
    const config = loadGatewayConfig({
      CRAFTINGTABLE_INTERNAL_TOKEN: "test-token",
      KNOWLEDGE_INTERNAL_TOKEN: "knowledge-test-token",
      CRAFTINGTABLE_AGENT_CONTEXT_WINDOW_TOKENS: "16000",
      CRAFTINGTABLE_AGENT_OUTPUT_RESERVE_TOKENS: "2000",
      CRAFTINGTABLE_AGENT_CONTEXT_SAFETY_MARGIN_TOKENS: "500",
      CRAFTINGTABLE_AGENT_TOOL_MESSAGE_MAX_TOKENS: "1200",
    });

    expect(config).toMatchObject({
      contextWindowTokens: 16_000,
      outputReserveTokens: 2_000,
      safetyMarginTokens: 500,
      toolMessageMaxTokens: 1_200,
    });
  });

  it("rejects an invalid context budget", () => {
    expect(() =>
      loadGatewayConfig({
        CRAFTINGTABLE_INTERNAL_TOKEN: "test-token",
        KNOWLEDGE_INTERNAL_TOKEN: "knowledge-test-token",
        CRAFTINGTABLE_AGENT_CONTEXT_WINDOW_TOKENS: "1000",
        CRAFTINGTABLE_AGENT_OUTPUT_RESERVE_TOKENS: "900",
        CRAFTINGTABLE_AGENT_CONTEXT_SAFETY_MARGIN_TOKENS: "100",
      }),
    ).toThrow(/contextWindowTokens/);
  });
});
