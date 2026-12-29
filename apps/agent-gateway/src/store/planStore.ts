import type { AgentPlanSnapshot } from "@craftingtable/agent-protocol";

export type SaveAgentPlanInput = {
  runId: string;
  plan: AgentPlanSnapshot;
};

export interface AgentPlanStore {
  savePlan(input: SaveAgentPlanInput): Promise<void>;
}

export function isAgentPlanStore(value: unknown): value is AgentPlanStore {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { savePlan?: unknown }).savePlan === "function"
  );
}
