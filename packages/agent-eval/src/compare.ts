import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { EvalSummary } from "./types";

export type EvalComparisonCase = {
  id: string;
  title: string;
  split: "regression" | "holdout";
  gate: "hard" | "trend";
  baselineMean: number;
  candidateMean: number;
  deltaSuccess: number;
  outcome: "improved" | "regressed" | "unchanged" | "added" | "removed";
};

export type EvalComparison = {
  baselineRunId: string;
  candidateRunId: string;
  improved: number;
  regressed: number;
  unchanged: number;
  netWins: number;
  holdoutDelta: number;
  regressionDelta: number;
  hardGateRegressions: number;
  candidateHardGateFailures: number;
  compatibilityIssues: string[];
  decision: "accept" | "reject" | "inconclusive";
  cases: EvalComparisonCase[];
};

function outcomeFor(
  baseline: number | undefined,
  candidate: number | undefined,
): EvalComparisonCase["outcome"] {
  if (baseline === undefined) {
    return "added";
  }
  if (candidate === undefined) {
    return "removed";
  }
  if (candidate > baseline) {
    return "improved";
  }
  if (candidate < baseline) {
    return "regressed";
  }
  return "unchanged";
}

export function compareSummaries(
  baseline: EvalSummary,
  candidate: EvalSummary,
): EvalComparison {
  const compatibilityIssues: string[] = [];
  if (baseline.suiteId !== candidate.suiteId) {
    compatibilityIssues.push("suite id differs");
  }
  if (baseline.suiteVersion !== candidate.suiteVersion) {
    compatibilityIssues.push("suite version differs");
  }
  if (baseline.datasetHash !== candidate.datasetHash) {
    compatibilityIssues.push("dataset hash differs");
  }
  if (
    baseline.model.provider !== candidate.model.provider ||
    baseline.model.modelId !== candidate.model.modelId
  ) {
    compatibilityIssues.push("model differs");
  }
  if (baseline.repeat !== candidate.repeat) {
    compatibilityIssues.push("repeat differs");
  }
  const baselineById = new Map(
    baseline.cases.map((item) => [item.id, item]),
  );
  const candidateById = new Map(
    candidate.cases.map((item) => [item.id, item]),
  );
  const ids = [
    ...new Set([
      ...baseline.cases.map((item) => item.id),
      ...candidate.cases.map((item) => item.id),
    ]),
  ];
  const baselineIds = baseline.cases.map((item) => item.id).sort();
  const candidateIds = candidate.cases.map((item) => item.id).sort();
  if (
    baselineIds.length !== candidateIds.length ||
    baselineIds.some((id, index) => id !== candidateIds[index])
  ) {
    compatibilityIssues.push("case set differs");
  }
  const cases: EvalComparisonCase[] = ids.map((id) => {
    const before = baselineById.get(id);
    const after = candidateById.get(id);
    const reference = before ?? after!;
    const baselineMean = before?.meanSuccess;
    const candidateMean = after?.meanSuccess;
    return {
      id,
      title: reference.title,
      split: reference.split,
      gate: reference.gate,
      baselineMean: baselineMean ?? 0,
      candidateMean: candidateMean ?? 0,
      deltaSuccess: (candidateMean ?? 0) - (baselineMean ?? 0),
      outcome: outcomeFor(baselineMean, candidateMean),
    };
  });
  const hardGateRegressions = cases.filter(
    (item) =>
      item.gate === "hard" &&
      item.outcome === "regressed" &&
      item.candidateMean < item.baselineMean,
  ).length;
  const candidateHardGateFailures = candidate.cases
    .filter((item) => item.gate === "hard")
    .reduce((sum, item) => sum + (item.attempts - item.passed), 0);
  const commonCases = cases.filter(
    (item) => item.outcome !== "added" && item.outcome !== "removed",
  );
  const deltaForSplit = (split: "regression" | "holdout") => {
    const selected = commonCases.filter((item) => item.split === split);
    if (selected.length === 0) {
      return 0;
    }
    return (
      selected.reduce((sum, item) => sum + item.deltaSuccess, 0) /
      selected.length
    );
  };
  const improved = cases.filter((item) => item.outcome === "improved").length;
  const regressed = cases.filter((item) => item.outcome === "regressed").length;
  const netWins = improved - regressed;
  const holdoutDelta = deltaForSplit("holdout");
  const regressionDelta = deltaForSplit("regression");
  const commonHoldout = commonCases.filter(
    (item) => item.split === "holdout",
  ).length;
  let decision: EvalComparison["decision"];
  if (compatibilityIssues.length > 0) {
    decision = "inconclusive";
  } else if (
    hardGateRegressions > 0 ||
    candidateHardGateFailures > 0 ||
    holdoutDelta < 0 ||
    netWins < 0
  ) {
    decision = "reject";
  } else if (commonHoldout > 0 && holdoutDelta > 0 && netWins > 0) {
    decision = "accept";
  } else {
    decision = "inconclusive";
  }
  return {
    baselineRunId: baseline.runId,
    candidateRunId: candidate.runId,
    improved,
    regressed,
    unchanged: cases.filter((item) => item.outcome === "unchanged").length,
    netWins,
    holdoutDelta,
    regressionDelta,
    hardGateRegressions,
    candidateHardGateFailures,
    compatibilityIssues,
    decision,
    cases,
  };
}

export function formatComparison(comparison: EvalComparison): string {
  const lines = [
    "# Agent Harness Eval Comparison",
    "",
    `- Baseline: \`${comparison.baselineRunId}\``,
    `- Candidate: \`${comparison.candidateRunId}\``,
    `- Improved: ${comparison.improved}`,
    `- Regressed: ${comparison.regressed}`,
    `- Unchanged: ${comparison.unchanged}`,
    `- Net wins (improved - regressed): ${comparison.netWins}`,
    `- Holdout delta: ${comparison.holdoutDelta >= 0 ? "+" : ""}${comparison.holdoutDelta.toFixed(3)}`,
    `- Regression split delta: ${comparison.regressionDelta >= 0 ? "+" : ""}${comparison.regressionDelta.toFixed(3)}`,
    `- Hard gate regressions: ${comparison.hardGateRegressions}`,
    `- Candidate hard gate failures: ${comparison.candidateHardGateFailures}`,
    ...(comparison.compatibilityIssues.length > 0
      ? [
          `- Compatibility issues: ${comparison.compatibilityIssues.join(", ")}`,
        ]
      : []),
    `- Candidate net-win decision: ${comparison.decision}`,
    "",
    "| Case | Gate | Baseline | Candidate | Delta | Outcome |",
    "| --- | --- | ---: | ---: | ---: | --- |",
  ];
  for (const item of comparison.cases) {
    lines.push(
      `| ${item.id} | ${item.gate} | ${item.baselineMean.toFixed(2)} | ${item.candidateMean.toFixed(2)} | ${item.deltaSuccess >= 0 ? "+" : ""}${item.deltaSuccess.toFixed(2)} | ${item.outcome} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function summaryPath(target: string): Promise<string> {
  return extname(target).toLowerCase() === ".json"
    ? target
    : join(target, "summary.json");
}

export async function loadEvalSummary(target: string): Promise<EvalSummary> {
  return JSON.parse(
    await readFile(await summaryPath(target), "utf8"),
  ) as EvalSummary;
}

async function main(): Promise<void> {
  const [baselineTarget, candidateTarget] = process.argv.slice(2);
  if (!baselineTarget || !candidateTarget) {
    console.error(
      "Usage: pnpm test:agent:eval:compare <baselineDir> <candidateDir>",
    );
    process.exitCode = 2;
    return;
  }
  const baseline = await loadEvalSummary(baselineTarget);
  const candidate = await loadEvalSummary(candidateTarget);
  const comparison = compareSummaries(baseline, candidate);
  process.stdout.write(formatComparison(comparison));
  if (comparison.hardGateRegressions > 0) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main();
}
