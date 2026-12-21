import { describe, expect, it } from "vitest";
import { loadGatewayConfig } from "./config";

describe("loadGatewayConfig", () => {
  it("defaults maxSteps to the Agent Core policy", () => {
    const config = loadGatewayConfig({
      CRAFTINGTABLE_INTERNAL_TOKEN: "test-token",
      KNOWLEDGE_INTERNAL_TOKEN: "knowledge-test-token",
    });

    expect(config.maxSteps).toBe(8);
  });
});
