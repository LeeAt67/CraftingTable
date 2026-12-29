import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleMinus,
  CircleX,
  LoaderCircle,
  Wrench,
} from "lucide-react";
import { AgentToolPart } from "@/components/agent/agentToolPart";
import { cn } from "@/components/utils";
import type { AgentToolPart as AgentToolPartModel } from "@/models/agentContracts";

const toolActionLabels: Record<string, string> = {
  knowledge_list: "列出知识库来源",
  knowledge_search: "搜索知识库",
  today_search: "查找任务与日程",
  today_get_item: "读取任务或日程",
  today_summary: "汇总今日安排",
  memory_write: "写入记忆",
  memory_search: "搜索记忆",
  memory_delete: "删除记忆",
  submit_plan: "生成执行计划",
};

function actionSummary(parts: AgentToolPartModel[]) {
  const actions = new Map<string, { label: string; count: number }>();
  for (const part of parts) {
    const toolName = part.content.toolName;
    const existing = actions.get(toolName);
    if (existing) {
      existing.count += 1;
      continue;
    }
    actions.set(toolName, {
      label: toolActionLabels[toolName] ?? toolName,
      count: 1,
    });
  }
  return [...actions.values()]
    .map(({ label, count }) => (count > 1 ? `${label} ${count} 次` : label))
    .join(" · ");
}

function isFailed(part: AgentToolPartModel) {
  return part.status === "failed" || Boolean(part.content.result?.isError);
}

function summaryState(parts: AgentToolPartModel[]) {
  const running = parts.filter((part) => part.status === "streaming").length;
  const failed = parts.filter(isFailed).length;
  const stopped = parts.filter(
    (part) => part.status === "cancelled" || part.status === "interrupted",
  ).length;
  const labels = [
    running > 0 ? `执行中 ${running}` : "",
    failed > 0 ? `失败 ${failed}` : "",
    stopped > 0 ? `已停止 ${stopped}` : "",
  ].filter(Boolean);

  if (labels.length === 0) {
    return {
      label: "已完成",
      icon: <CheckCircle2 aria-hidden="true" size={13} />,
      tone: undefined,
    };
  }

  if (running > 0) {
    return {
      label: labels.join(" · "),
      icon: (
        <LoaderCircle
          aria-hidden="true"
          size={13}
          className="animate-spin motion-reduce:animate-none"
        />
      ),
      tone: failed > 0 ? "text-destructive" : "text-textSecondary",
    };
  }

  if (failed > 0) {
    return {
      label: labels.join(" · "),
      icon: <CircleX aria-hidden="true" size={13} />,
      tone: "text-destructive",
    };
  }

  return {
    label: labels.join(" · "),
    icon: <CircleMinus aria-hidden="true" size={13} />,
    tone: "text-textSecondary",
  };
}

export function AgentToolGroup({
  parts,
  variant = "standalone",
}: {
  parts: AgentToolPartModel[];
  variant?: "standalone" | "embedded";
}) {
  const [expanded, setExpanded] = useState(false);
  const embedded = variant === "embedded";

  if (parts.length === 0) {
    return null;
  }

  const panelId = `tool-group-${parts[0].id}`;
  const summary = summaryState(parts);
  const actions = actionSummary(parts);

  return (
    <div
      role="group"
      aria-label="工具调用"
      className={cn(
        "min-w-0",
        !embedded &&
          "overflow-hidden rounded-lg border border-border/80 bg-surface/60",
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((current) => !current)}
        className={cn(
          "flex w-full items-center gap-2 text-left text-xs text-textSecondary transition-colors hover:bg-surfaceSubtle hover:text-textPrimary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40",
          embedded ? "rounded-md px-1 py-1.5" : "px-2.5 py-2",
        )}
      >
        <Wrench aria-hidden="true" size={13} className="shrink-0" />
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-xs text-textPrimary">
            {actions}
          </span>
          <span className="block text-[10px] leading-4 text-textSecondary">
            {parts.length} 个工具调用
          </span>
        </span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1",
            summary.tone,
          )}
        >
          {summary.icon}
          {summary.label}
        </span>
        {expanded ? (
          <ChevronDown aria-hidden="true" size={13} className="shrink-0" />
        ) : (
          <ChevronRight aria-hidden="true" size={13} className="shrink-0" />
        )}
      </button>
      {expanded && (
        <div
          id={panelId}
          className={cn(
            "divide-y divide-border/60 border-t border-border/70",
            embedded && "mt-1",
          )}
        >
          {parts.map((part) => (
            <AgentToolPart key={part.id} part={part} variant="embedded" />
          ))}
        </div>
      )}
    </div>
  );
}
