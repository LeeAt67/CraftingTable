import { createHash } from "node:crypto";
import { agentHarnessV1 } from "./cases";
import { evalGroups, type EvalGroup, type EvalSuite } from "./types";

export const AGENT_HARNESS_V1_ID = "agent-harness-v1";
export { agentHarnessV1 };

export function groupCounts(suite: EvalSuite): Record<EvalGroup, number> {
  const counts = Object.fromEntries(
    evalGroups.map((group) => [group, 0]),
  ) as Record<EvalGroup, number>;
  for (const item of suite.cases) {
    counts[item.group] += 1;
  }
  return counts;
}

export function validateDataset(suite: EvalSuite): void {
  if (!suite.id.trim() || !suite.version.trim()) {
    throw new Error("dataset id and version are required");
  }
  if (suite.cases.length === 0) {
    throw new Error(`dataset ${suite.id} has no cases`);
  }
  const ids = new Set<string>();
  for (const item of suite.cases) {
    if (!item.id.trim()) {
      throw new Error("case id is required");
    }
    if (ids.has(item.id)) {
      throw new Error(`duplicate case id: ${item.id}`);
    }
    ids.add(item.id);
    if (!item.title.trim() || !item.userMessage.trim()) {
      throw new Error(`case ${item.id} requires title and userMessage`);
    }
    if (!item.environment.fixture) {
      throw new Error(`case ${item.id} requires fixture`);
    }
    if (
      !item.expect ||
      Object.keys(item.expect).length === 0
    ) {
      throw new Error(`case ${item.id} requires expectations`);
    }
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

export function datasetHash(suite: EvalSuite): string {
  return createHash("sha256")
    .update(JSON.stringify(stableValue(suite)))
    .digest("hex");
}
