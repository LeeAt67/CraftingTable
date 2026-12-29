import type {
  ModelMessage,
  ModelToolDefinition,
  ModelUsage,
} from "@craftingtable/agent-model";

export const CONTEXT_ESTIMATOR_VERSION = "heuristic-v1" as const;

export type ContextBudgetConfig = {
  contextWindowTokens: number;
  outputReserveTokens: number;
  safetyMarginTokens: number;
  toolMessageMaxTokens: number;
};

export type ResolvedContextBudget = ContextBudgetConfig & {
  availableInputTokens: number;
};

export type ContextSnapshot = {
  version: 1;
  estimator: typeof CONTEXT_ESTIMATOR_VERSION;
  stepIndex: number;
  budget: ResolvedContextBudget;
  estimatedInputTokensBefore: number;
  estimatedInputTokensAfter: number;
  fixedTokens: number;
  historyUnitsTotal: number;
  historyUnitsRetained: number;
  historyUnitsSummarized: number;
  conversationUnitsRetained: number;
  conversationUnitsDropped: number;
  compressedToolMessages: number;
  actions: readonly string[];
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens?: number;
    reasoningTokens?: number;
    costUsd?: number;
  };
};

export class RuntimeContextBudgetError extends Error {
  readonly code = "RUNTIME_CONTEXT_BUDGET_EXCEEDED" as const;
  readonly kind = "runtime" as const;
  readonly retryable = false;

  constructor(
    message: string,
    readonly details: Record<string, number>,
  ) {
    super(message);
    this.name = "RuntimeContextBudgetError";
  }
}

export function resolveContextBudget(
  input: Partial<ContextBudgetConfig> = {},
): ResolvedContextBudget {
  const config: ContextBudgetConfig = {
    contextWindowTokens: input.contextWindowTokens ?? 32_768,
    outputReserveTokens: input.outputReserveTokens ?? 4_096,
    safetyMarginTokens: input.safetyMarginTokens ?? 1_024,
    toolMessageMaxTokens: input.toolMessageMaxTokens ?? 2_048,
  };
  for (const [key, value] of Object.entries(config)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`${key} must be a positive safe integer`);
    }
  }
  const availableInputTokens =
    config.contextWindowTokens -
    config.outputReserveTokens -
    config.safetyMarginTokens;
  if (availableInputTokens < 1) {
    throw new RangeError(
      "outputReserveTokens + safetyMarginTokens must be smaller than contextWindowTokens",
    );
  }
  return Object.freeze({
    ...config,
    availableInputTokens,
  });
}

function isWideCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x2e80 && codePoint <= 0x9fff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xff00 && codePoint <= 0xffef) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff)
  );
}

export function estimateTextTokens(text: string): number {
  if (!text) {
    return 0;
  }
  let weighted = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (character.trim() === "") {
      weighted += 0.2;
    } else if (isWideCodePoint(codePoint)) {
      weighted += 1.1;
    } else {
      weighted += 0.3;
    }
  }
  return Math.max(1, Math.ceil(weighted));
}

export function estimateModelMessageTokens(message: ModelMessage): number {
  return estimateTextTokens(JSON.stringify(message)) + 4;
}

export function estimateMessagesTokens(
  messages: readonly ModelMessage[],
): number {
  return messages.reduce(
    (total, message) => total + estimateModelMessageTokens(message),
    0,
  );
}

export function estimateToolDefinitionsTokens(
  tools: readonly ModelToolDefinition[],
): number {
  if (tools.length === 0) {
    return 0;
  }
  return estimateTextTokens(JSON.stringify(tools)) + tools.length * 8;
}

function truncateTextToChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars <= 0) {
    return "";
  }
  return `${text.slice(0, maxChars)}...[truncated]`;
}

function shrinkJsonValue(
  value: unknown,
  stringLimit: number,
  maxArrayItems: number,
): unknown {
  if (typeof value === "string") {
    return truncateTextToChars(value, stringLimit);
  }
  if (Array.isArray(value)) {
    if (value.length <= maxArrayItems) {
      return value.map((item) =>
        shrinkJsonValue(item, stringLimit, maxArrayItems),
      );
    }
    return [
      ...value
        .slice(0, maxArrayItems)
        .map((item) => shrinkJsonValue(item, stringLimit, maxArrayItems)),
      { $omittedItems: value.length - maxArrayItems },
    ];
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        shrinkJsonValue(item, stringLimit, maxArrayItems),
      ]),
    );
  }
  return value;
}

export function truncateTextToTokenBudget(
  text: string,
  maxTokens: number,
): string {
  if (maxTokens <= 0) {
    return "";
  }
  if (estimateTextTokens(text) <= maxTokens) {
    return text;
  }
  const characters = [...text];
  const suffix = "...[truncated]";
  const withSuffix = estimateTextTokens(suffix) <= maxTokens;
  const marker = withSuffix ? suffix : "";
  let low = 0;
  let high = characters.length;
  let best = "";
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = `${characters.slice(0, middle).join("")}${marker}`;
    if (estimateTextTokens(candidate) <= maxTokens) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

export function compressToolMessageContent(
  content: string,
  maxTokens: number,
): { content: string; compressed: boolean } {
  if (maxTokens <= 0) {
    return { content: "", compressed: content.length > 0 };
  }
  if (estimateTextTokens(content) <= maxTokens) {
    return { content, compressed: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      content: truncateTextToTokenBudget(content, maxTokens),
      compressed: true,
    };
  }
  const targetTokens = Math.max(1, maxTokens - 12);
  const candidates: ReadonlyArray<readonly [number, number]> = [
    [2_000, 20],
    [1_000, 12],
    [500, 8],
    [240, 5],
    [120, 3],
    [60, 2],
    [24, 1],
  ];
  for (const [stringLimit, maxArrayItems] of candidates) {
    const candidate = JSON.stringify(
      shrinkJsonValue(parsed, stringLimit, maxArrayItems),
    );
    if (estimateTextTokens(candidate) <= targetTokens) {
      return { content: candidate, compressed: candidate !== content };
    }
  }
  return {
    content: truncateTextToTokenBudget(content, maxTokens),
    compressed: true,
  };
}

export function attachContextUsage(
  snapshot: ContextSnapshot,
  usage: ModelUsage,
): ContextSnapshot {
  return {
    ...snapshot,
    usage: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.totalTokens === undefined
        ? {}
        : { totalTokens: usage.totalTokens }),
      ...(usage.reasoningTokens === undefined
        ? {}
        : { reasoningTokens: usage.reasoningTokens }),
      ...(usage.costUsd === undefined ? {} : { costUsd: usage.costUsd }),
    },
  };
}
