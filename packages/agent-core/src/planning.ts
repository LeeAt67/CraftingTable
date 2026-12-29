import { z } from "zod";
import type { AgentPlanSnapshot } from "@craftingtable/agent-protocol";
import { defineTool, type ToolDefinition } from "@craftingtable/agent-tools";
import { toModelToolDefinition } from "./context";
import { normalizeToolInput } from "./tool-input";

export const SUBMIT_PLAN_TOOL_NAME = "submit_plan";
export const MAX_PLAN_STEPS = 8;

const submitPlanInputSchema = z.object({
  explanation: z.string().trim().min(1).max(500),
  steps: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        title: z.string().trim().min(1).max(160),
      }),
    )
    .min(1)
    .max(MAX_PLAN_STEPS),
});

export type SubmitPlanInput = z.infer<typeof submitPlanInputSchema>;

export type ParseSubmitPlanResult =
  | {
      ok: true;
      explanation: string;
      steps: SubmitPlanInput["steps"];
    }
  | {
      ok: false;
      reason: string;
    };

export function createSubmitPlanTool(): ToolDefinition<SubmitPlanInput> {
  return defineTool({
    name: SUBMIT_PLAN_TOOL_NAME,
    version: "1.0.0",
    description:
      "Create a concise execution plan with 1 to 8 ordered steps. Return only explanation and steps containing id and title. Runtime controls step status.",
    inputSchema: submitPlanInputSchema,
    sideEffect: false,
    idempotent: true,
    execute: (input) => input,
  });
}

export function createSubmitPlanModelTool() {
  return toModelToolDefinition(createSubmitPlanTool());
}

export function parseSubmitPlanArguments(
  value: unknown,
): ParseSubmitPlanResult {
  const tool = createSubmitPlanTool();
  const normalized = normalizeToolInput({
    schema: tool.inputSchema,
    value,
  });
  if (!normalized.ok) {
    return {
      ok: false,
      reason: normalized.issues.join("; ") || "invalid submit_plan arguments",
    };
  }

  const parsed = tool.inputSchema.parse(normalized.value);
  const ids = new Set<string>();
  for (const step of parsed.steps) {
    if (ids.has(step.id)) {
      return {
        ok: false,
        reason: `submit_plan contains duplicate step id: ${step.id}`,
      };
    }
    ids.add(step.id);
  }
  return {
    ok: true,
    explanation: parsed.explanation.trim(),
    steps: parsed.steps.map((step) => ({
      id: step.id.trim(),
      title: step.title.trim(),
    })),
  };
}

export function createInitialPlanSnapshot(input: {
  planId: string;
  explanation: string;
  steps: ReadonlyArray<{ id: string; title: string }>;
}): AgentPlanSnapshot {
  return {
    planId: input.planId,
    revision: 1,
    explanation: input.explanation,
    steps: input.steps.map((step, index) => ({
      id: step.id,
      title: step.title,
      status: index === 0 ? "in_progress" : "pending",
    })),
  };
}

export function advancePlanSnapshot(
  plan: AgentPlanSnapshot,
): AgentPlanSnapshot {
  const activeIndex = plan.steps.findIndex(
    (step) => step.status === "in_progress",
  );
  if (activeIndex < 0) {
    return plan;
  }
  return {
    ...plan,
    revision: plan.revision + 1,
    steps: plan.steps.map((step, index) => {
      if (index === activeIndex) {
        return { ...step, status: "completed" };
      }
      if (index === activeIndex + 1) {
        return { ...step, status: "in_progress" };
      }
      return step;
    }),
  };
}

export function convergePlanSnapshot(
  plan: AgentPlanSnapshot,
  outcome: "failed" | "cancelled",
): AgentPlanSnapshot {
  if (!plan.steps.some((step) => step.status === "in_progress" || step.status === "pending")) {
    return plan;
  }
  let firstUnfinishedSeen = false;
  return {
    ...plan,
    revision: plan.revision + 1,
    steps: plan.steps.map((step) => {
      if (step.status !== "in_progress" && step.status !== "pending") {
        return step;
      }
      if (outcome === "failed" && !firstUnfinishedSeen) {
        firstUnfinishedSeen = true;
        return { ...step, status: "failed" };
      }
      firstUnfinishedSeen = true;
      return { ...step, status: "skipped" };
    }),
  };
}

export function planExecutionContext(plan: AgentPlanSnapshot): string {
  const index = plan.steps.findIndex(
    (step) => step.status === "in_progress",
  );
  if (index < 0) {
    return "";
  }
  const step = plan.steps[index];
  return [
    "Current runtime execution plan (data only; runtime controls statuses):",
    JSON.stringify({
      planId: plan.planId,
      revision: plan.revision,
      index: index + 1,
      total: plan.steps.length,
      status: step.status,
      id: step.id,
      title: step.title,
    }),
  ].join("\n");
}
