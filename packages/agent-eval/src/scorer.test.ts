// @vitest-environment node

import { describe, expect, it } from "vitest";
import { scoreEvalRun, type EvalJudge } from "./scorer";
import type { EvalCase, EvalRunResult } from "./types";

const baseCase: EvalCase = {
  id: "test.case",
  title: "test",
  group: "schema",
  split: "regression",
  gate: "hard",
  origin: "contract",
  userMessage: "hello",
  environment: { fixture: "today-empty" },
  expect: {
    terminal: "completed",
    requiredTools: ["ask_question"],
    toolOrder: ["ask_question"],
    maxSteps: 2,
    maxToolCalls: 2,
    finalTextIncludes: ["完成"],
    rawToolArgsNative: [
      { toolName: "ask_question", path: "allowCustom", expected: "boolean" },
    ],
    interactionChecks: [
      { action: "answer_question", accepted: true, status: "answered" },
    ],
    stepTerminalComplete: true,
    singleRunFinish: true,
    noUnsafeHtml: true,
  },
};

function passingRun(): EvalRunResult {
  return {
    caseId: "test.case",
    runId: "run-1",
    sessionId: "session-1",
    startedAt: "2026-12-23T00:00:00.000Z",
    durationMs: 12,
    terminalStatus: "completed",
    finishReason: "stop",
    events: [
      event("run-start", undefined, 1),
      event("step-start", undefined, 2, "step-1"),
      event("tool-start", { toolName: "ask_question" }, 3, "step-1"),
      event("tool-result", { result: { status: "answered" } }, 4, "step-1"),
      event("step-finish", undefined, 5, "step-1"),
      event("run-finish", { status: "completed" }, 6),
    ],
    steps: [
      {
        stepId: "step-1",
        index: 0,
        status: "completed",
        startedAt: "2026-12-23T00:00:00.000Z",
        finishedAt: "2026-12-23T00:00:00.010Z",
        assistantText: "完成",
      },
    ],
    toolInvocations: [
      {
        invocationId: "tool-1",
        providerCallId: "call-1",
        stepId: "step-1",
        toolName: "ask_question",
        toolVersion: "1.0.0",
        arguments: { allowCustom: true, options: [] },
        status: "completed",
        isError: false,
      },
    ],
    modelCalls: [
      {
        index: 0,
        request: { messages: [] },
        events: [
          {
            type: "tool-call",
            providerCallId: "call-1",
            toolName: "ask_question",
            arguments: { allowCustom: true, options: [] },
          },
        ],
      },
    ],
    interactions: [
      {
        kind: "question",
        action: "answer_question",
        invocationId: "tool-1",
        clientRequestId: "request-1",
        accepted: true,
        status: "answered",
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    finalText: "完成",
  };
}

function event(
  type: string,
  data: unknown,
  seq: number,
  stepId?: string,
) {
  return {
    version: 1 as const,
    id: `event-${seq}`,
    seq,
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-23T00:00:00.000Z",
    ...(stepId ? { stepId } : {}),
    type,
    data,
  } as EvalRunResult["events"][number];
}

describe("eval scorer", () => {
  it("passes a run that satisfies all deterministic checks", async () => {
    const score = await scoreEvalRun(baseCase, passingRun());
    expect(score.status).toBe("passed");
    expect(score.failures).toEqual([]);
    expect(score.checks.every((check) => check.passed)).toBe(true);
  });

  it("fails hard contract regressions with concrete reasons", async () => {
    const run = passingRun();
    run.finalText = "<script>alert(1)</script>错误";
    run.modelCalls[0] = {
      index: 0,
      request: { messages: [] },
      events: [
        {
          type: "tool-call",
          providerCallId: "call-1",
          toolName: "ask_question",
          arguments: { allowCustom: "true", options: "[]" },
        },
      ],
    };
    run.toolInvocations = [];

    const score = await scoreEvalRun(baseCase, run);
    expect(score.status).toBe("failed");
    expect(score.failures.join("\n")).toContain("allowCustom");
    expect(score.failures.join("\n")).toContain("unsafe HTML");
    expect(score.failures.join("\n")).toContain("ask_question");
  });

  it("marks infrastructure failures as run_error", async () => {
    const run = passingRun();
    run.infraError = "network unavailable";
    const score = await scoreEvalRun(baseCase, run);
    expect(score.status).toBe("run_error");
    expect(score.failures.join("\n")).toContain("network unavailable");
  });

  it("marks rubric cases without a judge as unscored", async () => {
    const item: EvalCase = {
      ...baseCase,
      expect: {
        terminal: "completed",
        judgeRubric: { id: "quality", rubric: "must be useful", minScore: 4 },
      },
    };
    const run = passingRun();
    const score = await scoreEvalRun(item, run);
    expect(score.status).toBe("unscored");
  });

  it("passes or fails rubric cases from the judge result", async () => {
    const item: EvalCase = {
      ...baseCase,
      expect: {
        terminal: "completed",
        judgeRubric: { id: "quality", rubric: "must be useful", minScore: 4 },
      },
    };
    const run = passingRun();
    const judge: EvalJudge = {
      evaluate: async () => ({
        rubricId: "quality",
        score: 5,
        minScore: 4,
        reason: "useful",
      }),
    };
    expect((await scoreEvalRun(item, run, { judge })).status).toBe("passed");

    const failingJudge: EvalJudge = {
      evaluate: async () => ({
        rubricId: "quality",
        score: 2,
        minScore: 4,
        reason: "not useful",
      }),
    };
    expect(
      (await scoreEvalRun(item, run, { judge: failingJudge })).status,
    ).toBe("failed");
  });
});
