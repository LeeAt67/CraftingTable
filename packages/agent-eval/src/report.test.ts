// @vitest-environment node

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildEvalSummary,
  writeEvalArtifacts,
} from "./report";
import { compareSummaries, formatComparison } from "./compare";
import type {
  EvalAttempt,
  EvalGate,
  EvalRunResult,
  EvalSplit,
  EvalSummary,
} from "./types";
import { agentHarnessV1 } from "./cases";

function runResult(
  caseId: string,
  overrides: Partial<EvalRunResult> = {},
): EvalRunResult {
  return {
    caseId,
    runId: "run-1",
    sessionId: "session-1",
    startedAt: "2026-12-23T00:00:00.000Z",
    durationMs: 100,
    terminalStatus: "completed",
    events: [],
    steps: [],
    toolInvocations: [],
    modelCalls: [
      {
        index: 0,
        request: {
          messages: [
            {
              role: "user",
              content: "Bearer secret-token test@example.com",
            },
          ],
        },
        events: [
          {
            type: "tool-call",
            providerCallId: "call-1",
            toolName: "ask_question",
            arguments: { contact: "13800138000" },
          },
        ],
      },
    ],
    interactions: [],
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    finalText: "完成",
    ...overrides,
  };
}

function attempt(
  caseId: string,
  status: EvalAttempt["score"]["status"],
): EvalAttempt {
  const item = agentHarnessV1.cases.find((candidate) => candidate.id === caseId)!;
  return {
    case: item,
    repeatIndex: 0,
    run: runResult(caseId),
    score: { status, gate: item.gate, checks: [], failures: [] },
  };
}

describe("eval reports", () => {
  it("aggregates attempts, repeat metrics and gate totals", () => {
    const first = attempt("schema.today-skill-load", "passed");
    const second = attempt("schema.today-skill-load", "failed");
    second.repeatIndex = 1;
    const summary = buildEvalSummary({
      suite: agentHarnessV1,
      datasetHash: "hash",
      runId: "eval-run",
      startedAt: "2026-12-23T00:00:00.000Z",
      finishedAt: "2026-12-23T00:00:01.000Z",
      model: {
        provider: "openai-compatible",
        modelId: "mimo-test",
        baseURLHash: "url-hash",
      },
      repeat: 2,
      attempts: [first, second],
    });

    expect(summary).toMatchObject({
      attempts: 2,
      totals: {
        passed: 1,
        failed: 1,
      },
    });
    expect(summary.harnessBudget.promptChars.max).toBeGreaterThan(0);
    expect(summary.cases[0]).toMatchObject({
      attempts: 2,
      passed: 1,
      meanSuccess: 0.5,
      passAtN: true,
      passPowN: false,
      flipped: true,
    });
  });

  it("writes redacted summary, markdown and trace artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "agent-eval-report-"));
    const attempts = [attempt("schema.today-skill-load", "passed")];
    const summary = buildEvalSummary({
      suite: agentHarnessV1,
      datasetHash: "hash",
      runId: "eval-run",
      startedAt: "2026-12-23T00:00:00.000Z",
      finishedAt: "2026-12-23T00:00:01.000Z",
      model: {
        provider: "openai-compatible",
        modelId: "mimo-test",
      },
      repeat: 1,
      attempts,
    });

    try {
      const paths = await writeEvalArtifacts({
        outputRoot: root,
        runId: "eval-run",
        summary,
        attempts,
      });
      const summaryText = await readFile(paths.summaryPath, "utf8");
      const reportText = await readFile(paths.reportPath, "utf8");
      const traceText = await readFile(paths.tracePath, "utf8");
      expect(summaryText).toContain("agent-harness-v1");
      expect(reportText).toContain("# Agent Harness Eval Report");
      expect(traceText).not.toContain("secret-token");
      expect(traceText).not.toContain("test@example.com");
      expect(traceText).not.toContain("13800138000");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("compares baseline and candidate cases deterministically", () => {
    const baseline = summaryWith([
      { id: "case.a", attempts: 2, passed: 1 },
      { id: "case.b", attempts: 2, passed: 2 },
    ]);
    const candidate = summaryWith([
      { id: "case.a", attempts: 2, passed: 2 },
      { id: "case.b", attempts: 2, passed: 0 },
    ]);

    const comparison = compareSummaries(baseline, candidate);
    expect(comparison.cases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "case.a",
          outcome: "improved",
          deltaSuccess: 0.5,
        }),
        expect.objectContaining({
          id: "case.b",
          outcome: "regressed",
          deltaSuccess: -1,
        }),
      ]),
    );
    expect(comparison.hardGateRegressions).toBe(1);
    expect(comparison.netWins).toBe(0);
    expect(comparison.decision).toBe("reject");
    expect(formatComparison(comparison)).toContain("case.b");
  });

  it("does not accept summaries with incompatible metadata or case sets", () => {
    const baseline = summaryWith([
      { id: "case.a", attempts: 1, passed: 1 },
      { id: "case.b", attempts: 1, passed: 0 },
    ]);
    const differentModel = summaryWith(
      [
        { id: "case.a", attempts: 1, passed: 1 },
        { id: "case.b", attempts: 1, passed: 1 },
      ],
      {
        model: { provider: "other", modelId: "other-model" },
      },
    );
    const subset = summaryWith([{ id: "case.a", attempts: 1, passed: 1 }]);

    const modelComparison = compareSummaries(baseline, differentModel);
    expect(modelComparison.decision).toBe("inconclusive");
    expect(modelComparison.compatibilityIssues).toEqual(
      expect.arrayContaining(["model differs"]),
    );
    expect(formatComparison(modelComparison)).toContain("Compatibility issues");

    const subsetComparison = compareSummaries(baseline, subset);
    expect(subsetComparison.decision).toBe("inconclusive");
    expect(subsetComparison.compatibilityIssues).toEqual(
      expect.arrayContaining(["case set differs"]),
    );
  });

  it("rejects a candidate that still fails a hard gate case", () => {
    const baseline = summaryWith([
      {
        id: "case.hard",
        attempts: 2,
        passed: 0,
        gate: "hard",
        split: "regression",
      },
      {
        id: "case.holdout",
        attempts: 1,
        passed: 0,
        gate: "trend",
        split: "holdout",
      },
    ]);
    const candidate = summaryWith([
      {
        id: "case.hard",
        attempts: 2,
        passed: 0,
        gate: "hard",
        split: "regression",
      },
      {
        id: "case.holdout",
        attempts: 1,
        passed: 1,
        gate: "trend",
        split: "holdout",
      },
    ]);

    const comparison = compareSummaries(baseline, candidate);
    expect(comparison.hardGateRegressions).toBe(0);
    expect(comparison.candidateHardGateFailures).toBe(2);
    expect(comparison.decision).toBe("reject");
  });
});

function summaryWith(
  cases: Array<{
    id: string;
    attempts: number;
    passed: number;
    gate?: EvalGate;
    split?: EvalSplit;
  }>,
  overrides: Partial<EvalSummary> = {},
): EvalSummary {
  const summary: EvalSummary = {
    suiteId: "agent-harness-v1",
    suiteVersion: "1.0.0",
    datasetHash: "hash",
    runId: "run",
    startedAt: "2026-12-23T00:00:00.000Z",
    finishedAt: "2026-12-23T00:00:01.000Z",
    durationMs: 1000,
    model: { provider: "p", modelId: "m" },
    repeat: 2,
    selectedCases: cases.length,
    attempts: cases.reduce((sum, item) => sum + item.attempts, 0),
    totals: {
      passed: 0,
      failed: 0,
      runErrors: 0,
      unscored: 0,
      skipped: 0,
      hardGateFailures: 0,
      trendFailures: 0,
    },
    byGroup: {},
    cases: cases.map((item) => ({
      id: item.id,
      title: item.id,
      group: "schema",
      split: item.split ?? "regression",
      gate: item.gate ?? "hard",
      attempts: item.attempts,
      passed: item.passed,
      failed: item.attempts - item.passed,
      runErrors: 0,
      unscored: 0,
      meanSuccess: item.passed / item.attempts,
      passAtN: item.passed > 0,
      passPowN: item.passed === item.attempts,
      flipped: item.passed > 0 && item.passed < item.attempts,
      avgSteps: 1,
      avgToolCalls: 0,
      avgDurationMs: 100,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostUsd: 0,
      avgPromptChars: 0,
      maxPromptChars: 0,
      avgSkillChars: 0,
      maxSkillChars: 0,
      failures: [],
      judgeScores: [],
    })),
    harnessBudget: {
      promptChars: { min: 0, max: 0, mean: 0 },
      skillChars: { min: 0, max: 0, mean: 0 },
      totalChars: { min: 0, max: 0, mean: 0 },
    },
  };
  return {
    ...summary,
    ...overrides,
  };
}
