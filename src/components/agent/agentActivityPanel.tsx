import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { AgentMarkdown } from "@/components/agent/agentMarkdown";
import { AgentToolGroup } from "@/components/agent/agentToolGroup";
import type {
  AgentReasoningPart,
  AgentToolPart,
} from "@/models/agentContracts";

type ExpansionState = "auto" | "open" | "closed";

function timestamp(value: string) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function activityDurationSeconds(
  reasoningParts: AgentReasoningPart[],
  toolParts: AgentToolPart[],
) {
  const timestamps: number[] = [];
  for (const part of [...reasoningParts, ...toolParts]) {
    const created = timestamp(part.createdAt);
    const updated = timestamp(part.updatedAt);
    if (created !== null) {
      timestamps.push(created);
    }
    if (updated !== null) {
      timestamps.push(updated);
    }
  }
  if (timestamps.length < 2) {
    return null;
  }
  const elapsed = Math.max(...timestamps) - Math.min(...timestamps);
  if (elapsed <= 0) {
    return null;
  }
  return Math.max(1, Math.round(elapsed / 1000));
}

function activityTitle(
  reasoningParts: AgentReasoningPart[],
  toolParts: AgentToolPart[],
) {
  if (toolParts.some((part) => part.status === "streaming")) {
    return "正在使用工具";
  }
  if (reasoningParts.some((part) => part.status === "streaming")) {
    return "正在思考";
  }
  const seconds = activityDurationSeconds(reasoningParts, toolParts);
  if (seconds !== null) {
    return reasoningParts.length > 0 ? `思考了 ${seconds}s` : `执行了 ${seconds}s`;
  }
  if (reasoningParts.length > 0 && toolParts.length > 0) {
    return "思考与执行";
  }
  if (reasoningParts.length > 0) {
    return "思考过程";
  }
  return "工具活动";
}

export function AgentActivityPanel({
  reasoningParts,
  toolParts,
  streaming,
  answerStarted,
}: {
  reasoningParts: AgentReasoningPart[];
  toolParts: AgentToolPart[];
  streaming: boolean;
  answerStarted: boolean;
}) {
  const [expansion, setExpansion] = useState<ExpansionState>(() =>
    streaming && !answerStarted ? "auto" : "closed",
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const markdownRef = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);
  const hasReasoning = reasoningParts.length > 0;
  const hasActivity = hasReasoning || toolParts.length > 0;
  const expanded =
    expansion === "open" || (expansion === "auto" && !answerStarted);
  const reasoningText = reasoningParts
    .map((part) => part.content.text)
    .join("\n\n");
  const title = activityTitle(reasoningParts, toolParts);

  useEffect(() => {
    if (streaming && !answerStarted) {
      return;
    }
    setExpansion((current) => (current === "auto" ? "closed" : current));
  }, [answerStarted, streaming]);

  useEffect(() => {
    const node = contentRef.current;
    if (!node || !expanded || !followTail.current) {
      return;
    }
    node.scrollTop = node.scrollHeight;
  }, [expanded, reasoningText]);

  useEffect(() => {
    const content = contentRef.current;
    const markdown = markdownRef.current;
    if (
      !content ||
      !markdown ||
      !hasReasoning ||
      !expanded ||
      typeof ResizeObserver === "undefined"
    ) {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (followTail.current) {
        content.scrollTop = content.scrollHeight;
      }
    });
    observer.observe(markdown);
    return () => observer.disconnect();
  }, [expanded, hasReasoning]);

  if (!hasActivity) {
    return null;
  }

  const panelId = `activity-panel-${
    reasoningParts[0]?.id ?? toolParts[0].id
  }`;

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => {
          setExpansion(expanded ? "closed" : "open");
        }}
        className="flex items-center gap-1 rounded text-xs font-medium text-textSecondary transition-colors hover:text-textPrimary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        {expanded ? (
          <ChevronDown aria-hidden="true" size={13} />
        ) : (
          <ChevronRight aria-hidden="true" size={13} />
        )}
        <span>{title}</span>
      </button>
      {expanded && (
        <div
          id={panelId}
          className="mt-1.5 space-y-2 border-l border-border pl-2.5"
        >
          {hasReasoning && (
            <div
              ref={contentRef}
              tabIndex={0}
              aria-label="思考内容"
              onScroll={(event) => {
                const node = event.currentTarget;
                followTail.current =
                  node.scrollHeight - node.scrollTop - node.clientHeight < 8;
              }}
              className="max-h-[40vh] overflow-y-auto overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <div ref={markdownRef} className="space-y-2">
                {reasoningParts.map((part) => (
                  <AgentMarkdown
                    key={part.id}
                    text={part.content.text}
                    status={part.status}
                    variant="reasoning"
                  />
                ))}
              </div>
            </div>
          )}
          {toolParts.length > 0 && (
            <AgentToolGroup parts={toolParts} variant="embedded" />
          )}
        </div>
      )}
    </div>
  );
}
