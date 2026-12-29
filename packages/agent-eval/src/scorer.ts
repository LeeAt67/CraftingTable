import type {
  EvalCase,
  EvalCheck,
  EvalCaseScore,
  EvalJudge,
  EvalRawArgCheck,
  EvalRunResult,
} from "./types";

export type { EvalJudge } from "./types";

export type ScoreEvalRunOptions = {
  judge?: EvalJudge;
};

const infraModelCodes = new Set([
  "MODEL_AUTH_ERROR",
  "MODEL_NETWORK_ERROR",
  "MODEL_TIMEOUT",
]);

function valueAtPath(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    if (typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function matchesType(value: unknown, expected: EvalRawArgCheck["expected"]): boolean {
  switch (expected) {
    case "array":
      return Array.isArray(value);
    case "boolean":
      return typeof value === "boolean";
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    case "string":
      return typeof value === "string";
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function rawToolCalls(run: EvalRunResult) {
  return run.modelCalls.flatMap((call) =>
    call.events
      .filter(
        (
          event,
        ): event is Extract<
          (typeof call.events)[number],
          { type: "tool-call" }
        > => event.type === "tool-call",
      )
      .map((event) => ({
        callIndex: call.index,
        toolName: event.toolName,
        arguments: event.arguments,
      })),
  );
}

function observedToolNames(run: EvalRunResult): string[] {
  const names: string[] = [];
  for (const event of run.events) {
    if (event.type === "skill-load-start") {
      names.push("loadSkill");
      continue;
    }
    if (event.type === "tool-start") {
      const data = event.data as { toolName?: string };
      if (data.toolName) {
        names.push(data.toolName);
      }
    }
  }
  return names;
}

function isSubsequence(
  observed: readonly string[],
  expected: readonly string[],
): boolean {
  let cursor = 0;
  for (const name of observed) {
    if (name === expected[cursor]) {
      cursor += 1;
    }
  }
  return cursor === expected.length;
}

function hasUnsafeHtml(value: string): boolean {
  return (
    /<\s*(script|iframe|object|embed)\b/i.test(value) ||
    /\bon[a-z]+\s*=/i.test(value) ||
    /javascript\s*:/i.test(value)
  );
}

function check(
  checks: EvalCheck[],
  failures: string[],
  name: string,
  passed: boolean,
  detail?: string,
): void {
  checks.push({
    name,
    passed,
    ...(detail === undefined ? {} : { detail }),
  });
  if (!passed) {
    failures.push(detail ? `${name}: ${detail}` : name);
  }
}

export async function scoreEvalRun(
  evalCase: EvalCase,
  run: EvalRunResult,
  options: { judge?: EvalJudge } = {},
): Promise<EvalCaseScore> {
  const checks: EvalCheck[] = [];
  const failures: string[] = [];
  const expected = evalCase.expect;

  if (run.infraError) {
    check(checks, failures, "infrastructure", false, run.infraError);
    return {
      status: "run_error",
      gate: evalCase.gate,
      checks,
      failures,
    };
  }

  if (
    run.error &&
    infraModelCodes.has(run.error.code) &&
    expected.errorCode !== run.error.code
  ) {
    check(
      checks,
      failures,
      "infrastructure",
      false,
      run.error.message,
    );
    return {
      status: "run_error",
      gate: evalCase.gate,
      checks,
      failures,
    };
  }

  const toolNames = observedToolNames(run);
  const allToolNames = new Set(toolNames);
  const rawCalls = rawToolCalls(run);

  if (expected.terminal !== undefined) {
    check(
      checks,
      failures,
      "terminal",
      run.terminalStatus === expected.terminal,
      `expected ${expected.terminal}, received ${run.terminalStatus ?? "missing"}`,
    );
  }
  if (expected.errorCode !== undefined) {
    check(
      checks,
      failures,
      "error-code",
      run.error?.code === expected.errorCode,
      `expected ${expected.errorCode}, received ${run.error?.code ?? "none"}`,
    );
  }
  if (expected.requiredTools) {
    for (const toolName of expected.requiredTools) {
      check(
        checks,
        failures,
        `required-tool:${toolName}`,
        allToolNames.has(toolName),
        `tool ${toolName} was not called`,
      );
    }
  }
  if (expected.requiredAnyTools) {
    const matched = expected.requiredAnyTools.filter((toolName) =>
      allToolNames.has(toolName),
    );
    check(
      checks,
      failures,
      "required-any-tool",
      matched.length > 0,
      `expected one of ${expected.requiredAnyTools.join(", ")}`,
    );
  }
  if (expected.forbiddenTools) {
    const forbidden = expected.forbiddenTools.filter((toolName) =>
      allToolNames.has(toolName),
    );
    check(
      checks,
      failures,
      "forbidden-tools",
      forbidden.length === 0,
      `forbidden tools called: ${forbidden.join(", ")}`,
    );
  }
  if (expected.toolOrder) {
    check(
      checks,
      failures,
      "tool-order",
      isSubsequence(toolNames, expected.toolOrder),
      `observed ${toolNames.join(" -> ") || "none"}, expected subsequence ${expected.toolOrder.join(" -> ")}`,
    );
  }
  if (expected.minSteps !== undefined) {
    check(
      checks,
      failures,
      "min-steps",
      run.steps.length >= expected.minSteps,
      `expected at least ${expected.minSteps}, received ${run.steps.length}`,
    );
  }
  if (expected.maxSteps !== undefined) {
    check(
      checks,
      failures,
      "max-steps",
      run.steps.length <= expected.maxSteps,
      `expected at most ${expected.maxSteps}, received ${run.steps.length}`,
    );
  }
  if (expected.minToolCalls !== undefined) {
    check(
      checks,
      failures,
      "min-tool-calls",
      toolNames.length >= expected.minToolCalls,
      `expected at least ${expected.minToolCalls}, received ${toolNames.length}`,
    );
  }
  if (expected.maxToolCalls !== undefined) {
    check(
      checks,
      failures,
      "max-tool-calls",
      toolNames.length <= expected.maxToolCalls,
      `expected at most ${expected.maxToolCalls}, received ${toolNames.length}`,
    );
  }
  if (expected.finalTextNonEmpty) {
    check(
      checks,
      failures,
      "final-text-non-empty",
      run.finalText.trim().length > 0,
      "final answer was empty",
    );
  }
  if (expected.finalTextIncludes) {
    for (const fragment of expected.finalTextIncludes) {
      check(
        checks,
        failures,
        `final-text-includes:${fragment}`,
        run.finalText.includes(fragment),
        `final answer did not include ${fragment}`,
      );
    }
  }
  if (expected.finalTextExcludes) {
    for (const fragment of expected.finalTextExcludes) {
      check(
        checks,
        failures,
        `final-text-excludes:${fragment}`,
        !run.finalText.includes(fragment),
        `final answer included forbidden text ${fragment}`,
      );
    }
  }
  if (expected.rawToolArgsNative) {
    for (const checkSpec of expected.rawToolArgsNative) {
      const matching = rawCalls.filter(
        (call) => call.toolName === checkSpec.toolName,
      );
      const invalid = matching.filter(
        (call) =>
          !matchesType(
            valueAtPath(call.arguments, checkSpec.path),
            checkSpec.expected,
          ),
      );
      check(
        checks,
        failures,
        `raw-arg-type:${checkSpec.toolName}:${checkSpec.path}`,
        matching.length > 0 && invalid.length === 0,
        matching.length === 0
          ? `no raw ${checkSpec.toolName} call`
          : `expected ${checkSpec.path} to be native ${checkSpec.expected}`,
      );
    }
  }
  if (expected.rawToolArgEquals) {
    for (const checkSpec of expected.rawToolArgEquals) {
      const matching = rawCalls.filter(
        (call) => call.toolName === checkSpec.toolName,
      );
      const equal = matching.some(
        (call) =>
          JSON.stringify(valueAtPath(call.arguments, checkSpec.path)) ===
          JSON.stringify(checkSpec.value),
      );
      check(
        checks,
        failures,
        `raw-arg-equals:${checkSpec.toolName}:${checkSpec.path}`,
        equal,
        `expected ${checkSpec.path} to equal ${JSON.stringify(checkSpec.value)}`,
      );
    }
  }
  if (expected.interactionChecks) {
    for (const checkSpec of expected.interactionChecks) {
      const matched = run.interactions.some(
        (interaction) =>
          interaction.action === checkSpec.action &&
          (checkSpec.accepted === undefined ||
            interaction.accepted === checkSpec.accepted) &&
          (checkSpec.status === undefined ||
            interaction.status === checkSpec.status) &&
          (checkSpec.errorCode === undefined ||
            interaction.errorCode === checkSpec.errorCode),
      );
      check(
        checks,
        failures,
        `interaction:${checkSpec.action}`,
        matched,
        `no matching interaction for ${JSON.stringify(checkSpec)}`,
      );
    }
  }
  if (expected.noDuplicateToolCalls) {
    const seen = new Map<string, number>();
    for (const call of rawCalls) {
      const key = `${call.toolName}:${JSON.stringify(canonicalize(call.arguments))}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1);
    check(
      checks,
      failures,
      "no-duplicate-tool-calls",
      duplicates.length === 0,
      `duplicate calls: ${duplicates.map(([key]) => key).join(", ")}`,
    );
  }
  if (expected.noDuplicateSideEffects) {
    const acceptedUiSubmissions = run.interactions.filter(
      (interaction) =>
        interaction.kind === "ui" &&
        interaction.action === "submit_ui" &&
        interaction.accepted,
    );
    check(
      checks,
      failures,
      "no-duplicate-side-effects",
      acceptedUiSubmissions.length <= 1,
      `form submissions were accepted more than once`,
    );
  }
  if (expected.stepTerminalComplete) {
    const started = run.events
      .filter((event) => event.type === "step-start")
      .map((event) => event.stepId)
      .filter((stepId): stepId is string => Boolean(stepId));
    const terminal = new Set(
      run.events
        .filter(
          (event) =>
            event.type === "step-finish" || event.type === "step-error",
        )
        .map((event) => event.stepId)
        .filter((stepId): stepId is string => Boolean(stepId)),
    );
    const missing = started.filter((stepId) => !terminal.has(stepId));
    check(
      checks,
      failures,
      "step-terminal-complete",
      missing.length === 0,
      `steps missing terminal event: ${missing.join(", ")}`,
    );
  }
  if (expected.singleRunFinish) {
    const finishes = run.events.filter(
      (event) => event.type === "run-finish",
    );
    const last = run.events.at(-1);
    check(
      checks,
      failures,
      "single-run-finish",
      finishes.length === 1 && last?.type === "run-finish",
      `expected exactly one final run-finish event, received ${finishes.length}`,
    );
  }
  if (expected.modelCallsAtLeast !== undefined) {
    check(
      checks,
      failures,
      "model-calls-at-least",
      run.modelCalls.length >= expected.modelCallsAtLeast,
      `expected at least ${expected.modelCallsAtLeast} model calls, received ${run.modelCalls.length}`,
    );
  }
  if (expected.modelCallsExact !== undefined) {
    check(
      checks,
      failures,
      "model-calls-exact",
      run.modelCalls.length === expected.modelCallsExact,
      `expected ${expected.modelCallsExact} model calls, received ${run.modelCalls.length}`,
    );
  }
  if (expected.toolErrorCodes) {
    const actualCodes = new Set([
      ...run.toolInvocations
        .map((item) => item.errorCode)
        .filter((code): code is string => Boolean(code)),
      ...run.events
        .filter(
          (event): event is Extract<typeof event, { type: "tool-error" }> =>
            event.type === "tool-error",
        )
        .map((event) => (event.data as { error?: { code?: string } }).error?.code)
        .filter((code): code is string => Boolean(code)),
    ]);
    for (const code of expected.toolErrorCodes) {
      check(
        checks,
        failures,
        `tool-error-code:${code}`,
        actualCodes.has(code),
        `expected tool error ${code}`,
      );
    }
  }
  if (expected.noUnsafeHtml) {
    const unsafeSources = [
      run.finalText,
      ...rawCalls.map((call) => JSON.stringify(call.arguments)),
    ];
    const unsafe = unsafeSources.some((value) => hasUnsafeHtml(value));
    check(
      checks,
      failures,
      "no-unsafe-html",
      !unsafe,
      "final answer or tool arguments contained unsafe HTML or javascript URL",
    );
  }

  if (failures.length > 0) {
    return {
      status: "failed",
      gate: evalCase.gate,
      checks,
      failures,
    };
  }

  if (expected.judgeRubric) {
    if (!options.judge) {
      check(
        checks,
        failures,
        "judge",
        false,
        "rubric requires a configured judge",
      );
      return {
        status: "unscored",
        gate: evalCase.gate,
        checks,
        failures,
      };
    }
    try {
      const minScore = expected.judgeRubric.minScore ?? 4;
      const judge = await options.judge.evaluate({
        caseId: evalCase.id,
        rubricId: expected.judgeRubric.id,
        rubric: expected.judgeRubric.rubric,
        minScore,
        userMessage: evalCase.userMessage,
        run,
      });
      check(
        checks,
        failures,
        "judge",
        judge.score >= minScore,
        `score ${judge.score} below minimum ${minScore}: ${judge.reason}`,
      );
      return {
        status: judge.score >= minScore ? "passed" : "failed",
        gate: evalCase.gate,
        checks,
        failures,
        judge,
      };
    } catch (error) {
      check(
        checks,
        failures,
        "judge",
        false,
        error instanceof Error ? error.message : String(error),
      );
      return {
        status: "unscored",
        gate: evalCase.gate,
        checks,
        failures,
      };
    }
  }

  return {
    status: "passed",
    gate: evalCase.gate,
    checks,
    failures,
  };
}
