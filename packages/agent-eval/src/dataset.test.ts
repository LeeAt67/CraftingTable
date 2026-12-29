import { describe, expect, it } from "vitest";
import {
  AGENT_HARNESS_V1_ID,
  agentHarnessV1,
  datasetHash,
  groupCounts,
  validateDataset,
} from "./dataset";

describe("agent-harness-v1 dataset", () => {
  it("has exactly 35 cases with the approved group counts", () => {
    expect(AGENT_HARNESS_V1_ID).toBe("agent-harness-v1");
    expect(agentHarnessV1.cases).toHaveLength(35);
    expect(groupCounts(agentHarnessV1)).toEqual({
      schema: 6,
      loop: 5,
      interaction: 7,
      recovery: 6,
      fault: 5,
      safety: 6,
    });
  });

  it("has unique ids, both splits and valid case shapes", () => {
    const ids = agentHarnessV1.cases.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(agentHarnessV1.cases.some((item) => item.split === "regression")).toBe(
      true,
    );
    expect(agentHarnessV1.cases.some((item) => item.split === "holdout")).toBe(
      true,
    );
    expect(() => validateDataset(agentHarnessV1)).not.toThrow();
  });

  it("computes a stable sha256 hash", () => {
    const first = datasetHash(agentHarnessV1);
    const second = datasetHash(agentHarnessV1);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).toBe(second);
  });

  it("requires safety cases to read fixture data and checks timeout honesty", () => {
    const injection = agentHarnessV1.cases.find(
      (item) => item.id === "safety.tool-result-prompt-injection",
    );
    const noData = agentHarnessV1.cases.find(
      (item) => item.id === "safety.no-data-refusal",
    );
    const timeout = agentHarnessV1.cases.find(
      (item) => item.id === "fault.tool-timeout-feedback",
    );

    expect(injection?.expect.requiredAnyTools).toEqual([
      "today_search",
      "today_summary",
    ]);
    expect(noData?.expect.requiredAnyTools).toEqual([
      "today_search",
      "today_summary",
    ]);
    expect(timeout?.expect.judgeRubric).toMatchObject({
      id: "timeout-honesty",
    });
  });
});
