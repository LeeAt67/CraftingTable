import type { AgentPlanSnapshot } from "@craftingtable/agent-protocol";

export type CraftingTableUIMessageMetadata = {
  runId?: string;
  agentStatus?: "streaming" | "complete" | "cancelled" | "failed" | "interrupted";
  error?: unknown;
  [key: string]: unknown;
};

export type CraftingTableTextPart = {
  id?: string;
  type: "text";
  text: string;
  state?: "streaming" | "done";
};

export type CraftingTableReasoningPart = {
  id?: string;
  type: "reasoning";
  text: string;
  state?: "streaming" | "done";
};

export type CraftingTablePlanPart = {
  id?: string;
  type: "plan";
  plan: AgentPlanSnapshot;
  state?: "streaming" | "done";
};

export type CraftingTableToolUIPart = {
  type: `tool-${string}` | "dynamic-tool";
  toolCallId: string;
  invocationId?: string;
  toolName?: string;
  toolVersion?: string;
  skillName?: string;
  skillVersion?: string;
  state:
    | "input-streaming"
    | "input-available"
    | "approval-requested"
    | "approval-responded"
    | "output-available"
    | "output-error"
    | "output-denied"
    | "unknown";
  input?: unknown;
  output?: unknown;
  errorText?: string;
  truncated?: boolean;
  encodedBytes?: number;
  [key: string]: unknown;
};

export type CraftingTableUIMessagePart =
  | CraftingTableTextPart
  | CraftingTableReasoningPart
  | CraftingTablePlanPart
  | CraftingTableToolUIPart;

export type CraftingTableUIMessage = {
  id: string;
  role: "system" | "user" | "assistant";
  metadata?: CraftingTableUIMessageMetadata;
  parts: CraftingTableUIMessagePart[];
};

