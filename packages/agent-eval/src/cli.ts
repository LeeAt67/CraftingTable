import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  agentHarnessV1,
  datasetHash,
  validateDataset,
} from "./dataset";
import { createModelJudge } from "./judge";
import {
  createConfiguredEvalModel,
  MissingModelConfigError,
  resolveModelConfig,
} from "./model";
import { buildEvalSummary, writeEvalArtifacts } from "./report";
import { runEvalCase } from "./runner";
import { scoreEvalRun } from "./scorer";
import type {
  EvalAttempt,
  EvalCase,
  EvalGate,
  EvalGroup,
  EvalSplit,
} from "./types";

export type CliOptions = {
  dryRun: boolean;
  help: boolean;
  groups: EvalGroup[];
  caseIds: string[];
  split?: EvalSplit;
  gate?: EvalGate;
  repeat: number;
  outputRoot: string;
};

const groups = new Set(["schema", "loop", "interaction", "recovery", "fault", "safety"]);
const splits = new Set(["regression", "holdout"]);
const gates = new Set(["hard", "trend"]);

function requiredValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    dryRun: false,
    help: false,
    groups: [],
    caseIds: [],
    repeat: 1,
    outputRoot: "artifacts/agent-eval",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    switch (argument) {
      case "--":
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      case "--group": {
        const value = requiredValue(argv, index, argument);
        if (!groups.has(value)) {
          throw new Error(`Unknown group: ${value}`);
        }
        options.groups.push(value as EvalGroup);
        index += 1;
        break;
      }
      case "--case":
        options.caseIds.push(requiredValue(argv, index, argument));
        index += 1;
        break;
      case "--split": {
        const value = requiredValue(argv, index, argument);
        if (!splits.has(value)) {
          throw new Error(`Unknown split: ${value}`);
        }
        options.split = value as EvalSplit;
        index += 1;
        break;
      }
      case "--gate": {
        const value = requiredValue(argv, index, argument);
        if (!gates.has(value)) {
          throw new Error(`Unknown gate: ${value}`);
        }
        options.gate = value as EvalGate;
        index += 1;
        break;
      }
      case "--repeat": {
        const value = Number(requiredValue(argv, index, argument));
        if (!Number.isInteger(value) || value < 1) {
          throw new Error("--repeat must be a positive integer");
        }
        options.repeat = value;
        index += 1;
        break;
      }
      case "--output-dir":
        options.outputRoot = requiredValue(argv, index, argument);
        index += 1;
        break;
      default:
        throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function selectCases(options: CliOptions): EvalCase[] {
  return agentHarnessV1.cases.filter(
    (item) =>
      (options.groups.length === 0 || options.groups.includes(item.group)) &&
      (options.caseIds.length === 0 || options.caseIds.includes(item.id)) &&
      (options.split === undefined || item.split === options.split) &&
      (options.gate === undefined || item.gate === options.gate),
  );
}

function helpText(): string {
  return [
    "Usage: pnpm test:agent:eval -- [options]",
    "",
    "Options:",
    "  --dry-run             Validate and list selected cases without model calls",
    "  --group <name>        schema|loop|interaction|recovery|fault|safety",
    "  --case <id>           Run one exact case id (repeatable)",
    "  --split <name>        regression|holdout",
    "  --gate <name>         hard|trend",
    "  --repeat <n>          Repeat every selected case n times",
    "  --output-dir <path>   Artifact root (default: artifacts/agent-eval)",
    "  --help                Show this help",
  ].join("\n");
}

function loadLocalEnvironment(): void {
  if (!existsSync(".env.local") || typeof process.loadEnvFile !== "function") {
    return;
  }
  process.loadEnvFile(".env.local");
}

function currentGitCommit(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

export async function runCli(argv: readonly string[]): Promise<number> {
  let options: CliOptions;
  try {
    options = parseCliArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(helpText());
    return 2;
  }
  if (options.help) {
    console.log(helpText());
    return 0;
  }

  validateDataset(agentHarnessV1);
  const selected = selectCases(options);
  if (selected.length === 0) {
    console.error("No eval cases matched the selected filters");
    return 2;
  }

  if (options.dryRun) {
    console.log(
      JSON.stringify(
        {
          suite: agentHarnessV1.id,
          version: agentHarnessV1.version,
          datasetHash: datasetHash(agentHarnessV1),
          selectedCases: selected.length,
          repeat: options.repeat,
          cases: selected.map((item) => ({
            id: item.id,
            group: item.group,
            split: item.split,
            gate: item.gate,
          })),
        },
        null,
        2,
      ),
    );
    return 0;
  }

  loadLocalEnvironment();
  let config;
  try {
    config = resolveModelConfig(process.env);
  } catch (error) {
    if (error instanceof MissingModelConfigError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }

  const model = createConfiguredEvalModel(config);
  const judge = selected.some((item) => item.expect.judgeRubric)
    ? createModelJudge(createConfiguredEvalModel(config))
    : undefined;
  const suiteHash = datasetHash(agentHarnessV1);
  const runId = `eval-${new Date()
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14)}-${randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const attempts: EvalAttempt[] = [];

  for (const item of selected) {
    for (let repeatIndex = 0; repeatIndex < options.repeat; repeatIndex += 1) {
      console.log(`[agent-eval] ${item.id} (${repeatIndex + 1}/${options.repeat})`);
      const run = await runEvalCase({ evalCase: item, model });
      const score = await scoreEvalRun(item, run, {
        ...(item.expect.judgeRubric && judge ? { judge } : {}),
      });
      attempts.push({
        case: item,
        repeatIndex,
        run,
        score,
      });
    }
  }

  const finishedAt = new Date().toISOString();
  const gitCommit = currentGitCommit();
  const summary = buildEvalSummary({
    suite: agentHarnessV1,
    datasetHash: suiteHash,
    runId,
    startedAt,
    finishedAt,
    model: {
      provider: model.provider,
      modelId: model.modelId,
      baseURLHash: config.baseURLHash,
    },
    ...(gitCommit ? { gitCommit } : {}),
    repeat: options.repeat,
    attempts,
  });
  const outputRoot = resolve(options.outputRoot);
  const paths = await writeEvalArtifacts({
    outputRoot,
    runId,
    summary,
    attempts,
  });
  console.log(
    `[agent-eval] passed=${summary.totals.passed} failed=${summary.totals.failed} runErrors=${summary.totals.runErrors} unscored=${summary.totals.unscored} hardGateFailures=${summary.totals.hardGateFailures}`,
  );
  console.log(`[agent-eval] report: ${paths.reportPath}`);
  console.log(`[agent-eval] traces: ${paths.tracePath}`);
  return summary.totals.hardGateFailures > 0 ? 1 : 0;
}

async function main(): Promise<void> {
  try {
    process.exitCode = await runCli(process.argv.slice(2));
  } catch (error) {
    console.error(
      `[agent-eval] fatal: ${
        error instanceof Error ? error.stack ?? error.message : String(error)
      }`,
    );
    process.exitCode = 2;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main();
}
