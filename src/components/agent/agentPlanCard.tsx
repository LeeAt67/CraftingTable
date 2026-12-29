import { useId } from "react";
import {
  CheckCircle2,
  Circle,
  CircleMinus,
  CircleX,
  ListChecks,
  LoaderCircle,
} from "lucide-react";
import { cn } from "@/components/utils";
import type {
  AgentPlanPart,
  AgentPlanStepStatus,
} from "@/models/agentContracts";

const statusMeta: Record<
  AgentPlanStepStatus,
  { label: string; tone: string }
> = {
  pending: {
    label: "等待中",
    tone: "text-textSecondary",
  },
  in_progress: {
    label: "进行中",
    tone: "text-brand",
  },
  completed: {
    label: "已完成",
    tone: "text-success",
  },
  failed: {
    label: "失败",
    tone: "text-destructive",
  },
  skipped: {
    label: "已跳过",
    tone: "text-textSecondary",
  },
};

function PlanStepIcon({ status }: { status: AgentPlanStepStatus }) {
  switch (status) {
    case "in_progress":
      return (
        <LoaderCircle
          aria-hidden="true"
          size={14}
          className="animate-spin motion-reduce:animate-none"
        />
      );
    case "completed":
      return <CheckCircle2 aria-hidden="true" size={14} />;
    case "failed":
      return <CircleX aria-hidden="true" size={14} />;
    case "skipped":
      return <CircleMinus aria-hidden="true" size={14} />;
    default:
      return <Circle aria-hidden="true" size={14} />;
  }
}

function planSummary(part: AgentPlanPart) {
  const steps = part.content.plan.steps;
  const total = steps.length;
  const completed = steps.filter(
    (step) => step.status === "completed",
  ).length;
  const failed = steps.filter((step) => step.status === "failed").length;
  const inProgress = steps.some(
    (step) => step.status === "in_progress",
  );
  const pending = steps.some((step) => step.status === "pending");

  if (failed > 0) {
    return {
      label: `${failed} 项失败 · ${completed}/${total} 已完成`,
      tone: "text-destructive",
    };
  }
  if (inProgress) {
    return {
      label: `进行中 · ${completed}/${total} 已完成`,
      tone: "text-brand",
    };
  }
  if (total > 0 && completed === total) {
    return {
      label: `全部完成 · ${completed}/${total}`,
      tone: "text-success",
    };
  }
  if (pending) {
    return {
      label: `等待继续 · ${completed}/${total} 已完成`,
      tone: "text-textSecondary",
    };
  }
  return {
    label: `已跳过 · ${completed}/${total} 已完成`,
    tone: "text-textSecondary",
  };
}

export function AgentPlanCard({ part }: { part: AgentPlanPart }) {
  const titleId = useId();
  const { plan } = part.content;
  const summary = planSummary(part);

  return (
    <section
      aria-labelledby={titleId}
      className="w-full min-w-0 max-w-full rounded-lg border border-border/80 bg-surface/60 p-3"
    >
      <div className="flex min-w-0 max-w-full flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <h3
          id={titleId}
          className="flex min-w-0 items-center gap-1.5 text-sm font-semibold leading-6 text-textPrimary"
        >
          <ListChecks
            aria-hidden="true"
            size={15}
            className="shrink-0 text-brand"
          />
          <span className="min-w-0 break-words">执行计划</span>
        </h3>
        <span
          aria-live="polite"
          className={cn(
            "min-w-0 max-w-full break-words text-xs font-medium leading-5",
            summary.tone,
          )}
        >
          {summary.label}
        </span>
      </div>

      {plan.explanation.length > 0 && (
        <p className="mt-1.5 min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-5 text-textSecondary">
          {plan.explanation}
        </p>
      )}

      <ol aria-label="计划步骤" className="mt-2.5 min-w-0 space-y-1.5">
        {plan.steps.map((step, index) => {
          const meta = statusMeta[step.status];
          return (
            <li
              key={`${step.id}:${index}`}
              aria-current={step.status === "in_progress" ? "step" : undefined}
              className="flex min-w-0 max-w-full items-start gap-2 rounded-md border border-border/60 bg-background/35 px-2.5 py-2"
            >
              <span
                className={cn("mt-0.5 inline-flex shrink-0", meta.tone)}
              >
                <PlanStepIcon status={step.status} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-5 text-textPrimary">
                  {step.title}
                </p>
                <span
                  aria-label={`步骤状态：${meta.label}`}
                  className={cn(
                    "mt-0.5 inline-flex min-w-0 break-words text-[11px] leading-4",
                    meta.tone,
                  )}
                >
                  {meta.label}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
