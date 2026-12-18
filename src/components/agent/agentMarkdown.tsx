import {
  Component,
  Fragment,
  memo,
  type PropsWithChildren,
  type ReactNode,
} from "react";
import Markdown from "react-markdown";
import "katex/dist/katex.min.css";
import {
  agentMarkdownComponents,
  agentMarkdownRehypePlugins,
  agentMarkdownRemarkPlugins,
  completeStreamingMarkdown,
  normalizeLegacyAdjacentBold,
  safeAgentMarkdownUrl,
} from "@/components/agent/agentMarkdownPolicy";
import { useDeferredStreamingText } from "@/components/agent/useDeferredStreamingText";
import { cn } from "@/components/utils";
import type { AgentMessagePartStatus } from "@/models/agentContracts";

type AgentMarkdownProps = {
  text: string;
  status: AgentMessagePartStatus;
  variant: "answer" | "reasoning";
  ariaLabel?: string;
};

type BoundaryProps = PropsWithChildren<{
  fallbackText: string;
  resetKey: string;
}>;

type BoundaryState = {
  failed: boolean;
  resetKey: string;
};

export class AgentMarkdownBoundary extends Component<
  BoundaryProps,
  BoundaryState
> {
  state: BoundaryState;

  constructor(props: BoundaryProps) {
    super(props);
    this.state = {
      failed: false,
      resetKey: props.resetKey,
    };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    if (props.resetKey !== state.resetKey) {
      return {
        failed: false,
        resetKey: props.resetKey,
      };
    }
    return null;
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <pre className="agent-markdown-fallback">{this.props.fallbackText}</pre>
      );
    }
    return this.props.children;
  }
}

const AgentMarkdownContent = memo(function AgentMarkdownContent({
  text,
  streamMarkdown,
}: {
  text: string;
  streamMarkdown: boolean;
}) {
  return (
    <Markdown
      skipHtml
      remarkPlugins={agentMarkdownRemarkPlugins}
      rehypePlugins={agentMarkdownRehypePlugins}
      urlTransform={safeAgentMarkdownUrl}
      components={agentMarkdownComponents}
    >
      {streamMarkdown
        ? completeStreamingMarkdown(normalizeLegacyAdjacentBold(text))
        : normalizeLegacyAdjacentBold(text)}
    </Markdown>
  );
});

export const AgentMarkdown = memo(function AgentMarkdown({
  text,
  status,
  variant,
  ariaLabel,
}: AgentMarkdownProps) {
  const streaming = status === "streaming";
  const visibleText = useDeferredStreamingText(text, streaming);
  const resetKey = `${status}\u0000${visibleText}`;

  return (
    <div
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      className={cn(
        "agent-markdown",
        variant === "reasoning" && "agent-markdown--reasoning",
      )}
      data-markdown-status={status}
    >
      <AgentMarkdownBoundary
        fallbackText={visibleText}
        resetKey={resetKey}
      >
        <AgentMarkdownContent text={visibleText} streamMarkdown={streaming} />
      </AgentMarkdownBoundary>
    </div>
  );
});
