import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { redactValue } from "./redact";
import { measureHarnessBudget } from "./budget";
import type {
  EvalAttempt,
  EvalCaseSummary,
  EvalSummary,
  EvalSuite,
} from "./types";

export type BuildEvalSummaryOptions = {
  suite: EvalSuite;
  datasetHash: string;
  runId: string;
  startedAt: string;
  finishedAt: string;
  model: EvalSummary["model"];
  gitCommit?: string;
  repeat: number;
  attempts: readonly EvalAttempt[];
};

export type EvalArtifactPaths = {
  directory: string;
  summaryPath: string;
  reportPath: string;
  tracePath: string;
};

function countToolCalls(attempt: EvalAttempt): number {
  return attempt.run.events.filter(
    (event) =>
      event.type === "tool-start" || event.type === "skill-load-start",
  ).length;
}

function average(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, item) => sum + item, 0) / values.length;
}

function aggregateMetric(values: readonly number[]): {
  min: number;
  max: number;
  mean: number;
} {
  if (values.length === 0) {
    return { min: 0, max: 0, mean: 0 };
  }
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    mean: average(values),
  };
}

export function buildEvalSummary(
  options: BuildEvalSummaryOptions,
): EvalSummary {
  const byCase = new Map<string, EvalAttempt[]>();
  for (const attempt of options.attempts) {
    const list = byCase.get(attempt.case.id) ?? [];
    list.push(attempt);
    byCase.set(attempt.case.id, list);
  }

  const grouped = new Map<
    string,
    { attempts: number; passed: number; failed: number }
  >();
  const cases: EvalCaseSummary[] = [];
  const totals = {
    passed: 0,
    failed: 0,
    runErrors: 0,
    unscored: 0,
    skipped: 0,
    hardGateFailures: 0,
    trendFailures: 0,
  };

  for (const [caseId, attempts] of byCase) {
    const item = attempts[0]!.case;
    const passed = attempts.filter(
      (attempt) => attempt.score.status === "passed",
    ).length;
    const failed = attempts.filter(
      (attempt) => attempt.score.status === "failed",
    ).length;
    const runErrors = attempts.filter(
      (attempt) => attempt.score.status === "run_error",
    ).length;
    const unscored = attempts.filter(
      (attempt) => attempt.score.status === "unscored",
    ).length;
    const skipped = attempts.filter(
      (attempt) => attempt.score.status === "skipped",
    ).length;

    totals.passed += passed;
    totals.failed += failed;
    totals.runErrors += runErrors;
    totals.unscored += unscored;
    totals.skipped += skipped;
    for (const attempt of attempts) {
      if (attempt.case.gate === "hard" && attempt.score.status !== "passed") {
        totals.hardGateFailures += 1;
      }
      if (attempt.case.gate === "trend" && attempt.score.status !== "passed") {
        totals.trendFailures += 1;
      }
    }

    const group = grouped.get(item.group) ?? {
      attempts: 0,
      passed: 0,
      failed: 0,
    };
    group.attempts += attempts.length;
    group.passed += passed;
    group.failed += failed + runErrors + unscored;
    grouped.set(item.group, group);

    const failures = [
      ...new Set(
        attempts.flatMap((attempt) =>
          attempt.score.failures.map(
            (failure) => `${attempt.score.status}: ${failure}`,
          ),
        ),
      ),
    ];
    const judgeScores = attempts
      .map((attempt) => attempt.score.judge?.score)
      .filter((score): score is number => score !== undefined);
    const budgets = attempts.map(
      (attempt) =>
        attempt.run.harnessBudget ?? measureHarnessBudget(attempt.case),
    );

    cases.push({
      id: caseId,
      title: item.title,
      group: item.group,
      split: item.split,
      gate: item.gate,
      attempts: attempts.length,
      passed,
      failed,
      runErrors,
      unscored,
      meanSuccess: passed / attempts.length,
      passAtN: passed > 0,
      passPowN: passed === attempts.length,
      flipped: passed > 0 && passed < attempts.length,
      avgSteps: average(attempts.map((attempt) => attempt.run.steps.length)),
      avgToolCalls: average(attempts.map(countToolCalls)),
      avgDurationMs: average(
        attempts.map((attempt) => attempt.run.durationMs),
      ),
      totalInputTokens: attempts.reduce(
        (sum, attempt) => sum + attempt.run.usage.inputTokens,
        0,
      ),
      totalOutputTokens: attempts.reduce(
        (sum, attempt) => sum + attempt.run.usage.outputTokens,
        0,
      ),
      totalCostUsd: attempts.reduce(
        (sum, attempt) => sum + (attempt.run.usage.costUsd ?? 0),
        0,
      ),
      avgPromptChars: average(budgets.map((item) => item.promptChars)),
      maxPromptChars: Math.max(...budgets.map((item) => item.promptChars), 0),
      avgSkillChars: average(budgets.map((item) => item.skillChars)),
      maxSkillChars: Math.max(...budgets.map((item) => item.skillChars), 0),
      failures,
      judgeScores,
    });
  }

  const allBudgets = options.attempts.map(
    (attempt) =>
      attempt.run.harnessBudget ?? measureHarnessBudget(attempt.case),
  );

  return {
    suiteId: options.suite.id,
    suiteVersion: options.suite.version,
    datasetHash: options.datasetHash,
    runId: options.runId,
    startedAt: options.startedAt,
    finishedAt: options.finishedAt,
    durationMs: Math.max(
      0,
      Date.parse(options.finishedAt) - Date.parse(options.startedAt),
    ),
    model: options.model,
    ...(options.gitCommit ? { gitCommit: options.gitCommit } : {}),
    repeat: options.repeat,
    selectedCases: byCase.size,
    attempts: options.attempts.length,
    totals,
    byGroup: Object.fromEntries(grouped),
    harnessBudget: {
      promptChars: aggregateMetric(allBudgets.map((item) => item.promptChars)),
      skillChars: aggregateMetric(allBudgets.map((item) => item.skillChars)),
      totalChars: aggregateMetric(allBudgets.map((item) => item.totalChars)),
    },
    cases,
  };
}

function renderReport(summary: EvalSummary): string {
  const lines = [
    "# Agent Harness Eval Report",
    "",
    `- Suite: \`${summary.suiteId}@${summary.suiteVersion}\``,
    `- Dataset SHA-256: \`${summary.datasetHash}\``,
    `- Run: \`${summary.runId}\``,
    `- Model: \`${summary.model.provider}/${summary.model.modelId}\``,
    `- Attempts: ${summary.attempts} across ${summary.selectedCases} cases (repeat=${summary.repeat})`,
    `- Result: ${summary.totals.passed} passed, ${summary.totals.failed} failed, ${summary.totals.runErrors} run errors, ${summary.totals.unscored} unscored`,
    `- Hard gate failures: ${summary.totals.hardGateFailures}`,
    `- Prompt chars (min/mean/max): ${summary.harnessBudget.promptChars.min}/${summary.harnessBudget.promptChars.mean.toFixed(0)}/${summary.harnessBudget.promptChars.max}`,
    `- Skill chars (min/mean/max): ${summary.harnessBudget.skillChars.min}/${summary.harnessBudget.skillChars.mean.toFixed(0)}/${summary.harnessBudget.skillChars.max}`,
    "",
    "## Groups",
    "",
    "| Group | Attempts | Passed | Failed |",
    "| --- | ---: | ---: | ---: |",
  ];
  for (const [group, item] of Object.entries(summary.byGroup)) {
    lines.push(
      `| ${group} | ${item.attempts} | ${item.passed} | ${item.failed} |`,
    );
  }
  lines.push(
    "",
    "## Cases",
    "",
    "| Case | Group | Split | Gate | Passed/Attempts | Mean | Steps | Tool calls | Duration ms |",
    "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const item of summary.cases) {
    lines.push(
      `| ${item.id} | ${item.group} | ${item.split} | ${item.gate} | ${item.passed}/${item.attempts} | ${item.meanSuccess.toFixed(2)} | ${item.avgSteps.toFixed(1)} | ${item.avgToolCalls.toFixed(1)} | ${item.avgDurationMs.toFixed(0)} |`,
    );
  }
  const failedCases = summary.cases.filter(
    (item) => item.failures.length > 0,
  );
  if (failedCases.length > 0) {
    lines.push("", "## Failures", "");
    for (const item of failedCases) {
      lines.push(`### ${item.id}`, "");
      for (const failure of item.failures) {
        lines.push(`- ${failure}`);
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trim()}\n`;
}

export async function writeEvalArtifacts(options: {
  outputRoot: string;
  runId: string;
  summary: EvalSummary;
  attempts: readonly EvalAttempt[];
}): Promise<EvalArtifactPaths> {
  const directory = join(options.outputRoot, options.runId);
  await mkdir(directory, { recursive: true });
  const summaryPath = join(directory, "summary.json");
  const reportPath = join(directory, "report.md");
  const tracePath = join(directory, "traces.jsonl");
  const safeSummary = redactValue(options.summary) as EvalSummary;
  await writeFile(
    summaryPath,
    `${JSON.stringify(safeSummary, null, 2)}\n`,
    "utf8",
  );
  await writeFile(reportPath, renderReport(safeSummary), "utf8");
  const lines = options.attempts.map((attempt) =>
    JSON.stringify(
      redactValue({
        caseId: attempt.case.id,
        repeatIndex: attempt.repeatIndex,
        run: attempt.run,
        score: attempt.score,
      }),
    ),
  );
  await writeFile(tracePath, `${lines.join("\n")}\n`, "utf8");
  return { directory, summaryPath, reportPath, tracePath };
}
