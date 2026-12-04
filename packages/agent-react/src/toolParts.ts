export const craftingTableToolStates = [
  "input-streaming",
  "input-available",
  "approval-requested",
  "approval-responded",
  "output-available",
  "output-error",
  "output-denied",
] as const;

export type CraftingTableToolState =
  | (typeof craftingTableToolStates)[number]
  | "unknown";

export type CraftingTableToolPart = {
  type: `tool-${string}` | "dynamic-tool";
  toolCallId: string;
  toolName: string;
  state: CraftingTableToolState;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  rawInput?: string;
  [key: string]: unknown;
};

const toolStateSet = new Set<string>(craftingTableToolStates);

function normalizeToolState(state: unknown): CraftingTableToolState {
  return typeof state === "string" && toolStateSet.has(state)
    ? (state as CraftingTableToolState)
    : "unknown";
}

function isToolPartType(type: string): type is `tool-${string}` | "dynamic-tool" {
  return type === "dynamic-tool" || type.startsWith("tool-");
}

function normalizeToolPart(part: unknown): CraftingTableToolPart | null {
  if (!part || typeof part !== "object") {
    return null;
  }

  const candidate = part as Record<string, unknown>;
  const type = candidate.type;
  const toolCallId = candidate.toolCallId;
  if (
    typeof type !== "string" ||
    !isToolPartType(type) ||
    typeof toolCallId !== "string" ||
    !toolCallId
  ) {
    return null;
  }

  const toolName =
    type === "dynamic-tool"
      ? candidate.toolName
      : type.slice("tool-".length);
  if (typeof toolName !== "string" || !toolName) {
    return null;
  }

  return {
    ...candidate,
    type,
    toolCallId,
    toolName,
    state: normalizeToolState(candidate.state),
  };
}

export function mergeToolParts(
  persisted: readonly unknown[],
  live: readonly unknown[],
): CraftingTableToolPart[] {
  const merged = new Map<string, CraftingTableToolPart>();

  for (const part of persisted) {
    const normalized = normalizeToolPart(part);
    if (normalized) {
      merged.set(normalized.toolCallId, normalized);
    }
  }
  for (const part of live) {
    const normalized = normalizeToolPart(part);
    if (normalized) {
      merged.set(normalized.toolCallId, normalized);
    }
  }

  return [...merged.values()];
}
