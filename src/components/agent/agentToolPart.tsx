import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleX,
  LoaderCircle,
  Wrench,
} from "lucide-react";
import type {
  AgentToolPart as AgentToolPartModel,
  AgentToolResult,
} from "@/models/agentContracts";
import { cn } from "@/components/utils";

const statusLabels: Record<AgentToolPartModel["status"], string> = {
  streaming: "执行中",
  complete: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
  interrupted: "已中断",
};

function statusIcon(status: AgentToolPartModel["status"]) {
  if (status === "streaming") {
    return (
      <LoaderCircle
        aria-hidden="true"
        size={13}
        className="animate-spin motion-reduce:animate-none"
      />
    );
  }
  if (status === "failed") {
    return <CircleX aria-hidden="true" size={13} />;
  }
  return <CheckCircle2 aria-hidden="true" size={13} />;
}

function prettyJSON(value: unknown) {
  if (value === undefined) {
    return "";
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function resultText(result: AgentToolResult | null) {
  if (!result) {
    return "";
  }
  if (result.error) {
    return `${result.error.code}: ${result.error.message}`;
  }
  return (result.content ?? [])
    .map((block) => {
      if (block.type === "text") {
        return block.text ?? "";
      }
      if (block.type === "json") {
        return prettyJSON(block.json);
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function AgentToolPart({
  part,
  variant = "standalone",
}: {
  part: AgentToolPartModel;
  variant?: "standalone" | "embedded";
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = `tool-panel-${part.id}`;
  const result = resultText(part.content.result);
  const isFailure = part.status === "failed" || part.content.result?.isError;
  const embedded = variant === "embedded";

  return (
    <div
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
          embedded ? "px-3 py-1.5" : "px-2.5 py-2",
        )}
      >
        <Wrench aria-hidden="true" size={13} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-textPrimary">
          {part.content.toolName}
        </span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1",
            isFailure && "text-destructive",
          )}
        >
          {statusIcon(part.status)}
          {statusLabels[part.status]}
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
            "space-y-2 border-t border-border/70 py-2",
            embedded ? "px-3" : "px-2.5",
          )}
        >
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-textSecondary">参数</p>
            <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/70 p-2 font-mono text-[11px] leading-5 text-textPrimary">
              {prettyJSON(part.content.arguments)}
            </pre>
          </div>
          {(result || part.status !== "streaming") && (
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-textSecondary">
                结果
              </p>
              <pre
                className={cn(
                  "max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/70 p-2 font-mono text-[11px] leading-5",
                  isFailure ? "text-destructive" : "text-textPrimary",
                )}
              >
                {result || "无返回内容"}
              </pre>
              {part.content.truncated && (
                <p className="text-[11px] text-textSecondary">结果已截断</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
