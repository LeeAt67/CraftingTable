import { memo, useCallback, useEffect, useRef } from "react";
import { AlertCircle } from "lucide-react";
import { AgentCatStatusMark } from "@/components/icons";
import { AgentActivityPanel } from "@/components/agent/agentActivityPanel";
import { AgentMarkdown } from "@/components/agent/agentMarkdown";
import { AgentQuestionCard } from "@/components/agent/agentQuestionCard";
import { cn } from "@/components/utils";
import { Button } from "@/components/ui/button";
import type { AnswerQuestionActionInput } from "@/controllers/effects/useAgentEffect";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type {
  AgentMessage,
  AgentMessagePart,
  AgentReasoningPart,
  AgentToolPart as AgentToolPartModel,
} from "@/models/agentContracts";

function isOrdinaryToolPart(
  part: AgentMessagePart,
): part is AgentToolPartModel {
  return part.type === "tool" && part.content.toolName !== "ask_question";
}

function MessageBody({
  message,
  parts,
  sessionId,
  onAnswerQuestion,
}: {
  message: AgentMessage;
  parts: AgentMessagePart[];
  sessionId: string;
  onAnswerQuestion?: (input: AnswerQuestionActionInput) => void;
}) {
  const visibleParts = parts.filter(
    (part) =>
      !message.activeRunId ||
      !part.runId ||
      part.runId === message.activeRunId,
  );
  const reasoningParts = visibleParts.filter(
    (part): part is AgentReasoningPart =>
      part.type === "reasoning" && part.content.text.length > 0,
  );
  const toolParts = visibleParts.filter(isOrdinaryToolPart);
  const remainingParts: AgentMessagePart[] = visibleParts.filter(
    (part) => part.type !== "reasoning" && !isOrdinaryToolPart(part),
  );
  const answerStarted = visibleParts.some(
    (part) => part.type === "text" && part.content.text.length > 0,
  );

  if (reasoningParts.length === 0 && toolParts.length === 0 && remainingParts.length === 0) {
    return (
      <p className="animate-pulse text-sm leading-6 text-textSecondary motion-reduce:animate-none">
        正在思考…
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {(reasoningParts.length > 0 || toolParts.length > 0) && (
        <AgentActivityPanel
          reasoningParts={reasoningParts}
          toolParts={toolParts}
          streaming={message.status === "streaming"}
          answerStarted={answerStarted}
        />
      )}
      {remainingParts.map((part) => {
        return part.type === "tool" ? (
          <AgentQuestionCard
            key={part.id}
            part={part}
            onAnswer={
              onAnswerQuestion && part.runId && part.content.invocationId
                ? (answer) =>
                    onAnswerQuestion({
                      sessionId,
                      runId: part.runId!,
                      invocationId: part.content.invocationId,
                      ...answer,
                    })
                : undefined
            }
          />
        ) : part.type === "error" ? (
          <div
            key={part.id}
            role="alert"
            className="flex items-start gap-2 text-sm leading-6 text-destructive"
          >
            <AlertCircle
              aria-hidden="true"
              size={15}
              className="mt-1 shrink-0"
            />
            <span className="min-w-0 break-words">
              {part.content.error.message}
            </span>
          </div>
        ) : part.type === "reasoning" ? null : message.role === "assistant" ? (
          <div key={part.id} className="min-w-0">
            <AgentMarkdown
              text={part.content.text}
              status={part.status}
              variant="answer"
              ariaLabel="Agent 回复正文"
            />
            {part.status === "streaming" && (
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-brand align-middle"
              />
            )}
          </div>
        ) : (
          <p
            key={part.id}
            className="whitespace-pre-wrap break-words text-sm leading-6"
          >
            {part.content.text}
            {part.status === "streaming" && (
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-brand align-middle"
              />
            )}
          </p>
        );
      })}
    </div>
  );
}

const AgentMessageItem = memo(function AgentMessageItem({
  message,
  parts,
  sessionId,
  canRetry,
  onRetry,
  onAnswerQuestion,
}: {
  message: AgentMessage;
  parts: AgentMessagePart[];
  sessionId: string;
  canRetry: boolean;
  onRetry?: () => void;
  onAnswerQuestion?: (input: AnswerQuestionActionInput) => void;
}) {
  const isUser = message.role === "user";

  return (
    <article
      aria-label={isUser ? "你的消息" : "Agent 消息"}
      className="flex min-w-0 flex-col gap-1.5"
    >
      {!isUser && (
        <p className="flex min-h-5 items-center gap-1.5 px-1 text-[11px] font-medium text-textSecondary">
          <span
            role="img"
            aria-label="助手"
            title="助手"
            className="inline-flex text-brand"
          >
            <AgentCatStatusMark
              streaming={message.status === "streaming"}
              className="h-7 w-auto"
            />
          </span>
        </p>
      )}
      <div
        className={cn(
          "min-w-0",
          isUser
            ? "ml-auto max-w-[92%] rounded-2xl rounded-br-md bg-brandSoft px-3.5 py-2.5 text-textPrimary min-[768px]:max-w-[600px]"
            : "max-w-full px-3.5 py-1 text-textPrimary min-[768px]:pr-10",
          message.status === "failed" && "text-destructive",
        )}
      >
        <MessageBody
          message={message}
          parts={parts}
          sessionId={sessionId}
          onAnswerQuestion={onAnswerQuestion}
        />
        {canRetry && (
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={onRetry}
            className="mt-2 h-auto p-0 text-xs"
          >
            重试
          </Button>
        )}
      </div>
    </article>
  );
});

function runAnnouncement(
  messages: AgentMessage[],
  partsByMessageId: Record<string, AgentMessagePart[]>,
) {
  const streaming = messages.find(
    (message) =>
      message.role === "assistant" && message.status === "streaming",
  );
  if (streaming) {
    const visibleParts = (partsByMessageId[streaming.id] ?? []).filter(
      (part) =>
        !streaming.activeRunId ||
        !part.runId ||
        part.runId === streaming.activeRunId,
    );
    const isWaitingForQuestion = visibleParts.some(
      (part) =>
        part.type === "tool" &&
        part.status === "streaming" &&
        part.content.toolName === "ask_question",
    );
    if (isWaitingForQuestion) {
      return "Agent 正在等待你的回答";
    }
    const hasTool = visibleParts.some((part) => part.type === "tool");
    if (hasTool) {
      return "Agent 正在使用工具";
    }
    const hasText = visibleParts.some(
      (part) => part.type === "text" && part.content.text.length > 0,
    );
    return hasText ? "Agent 正在回复" : "Agent 正在思考";
  }

  let lastAssistant: AgentMessage | undefined;
  for (const message of messages) {
    if (message.role === "assistant") {
      lastAssistant = message;
    }
  }
  if (lastAssistant?.status === "failed") {
    return "Agent 回复失败";
  }
  if (
    lastAssistant?.status === "cancelled" ||
    lastAssistant?.status === "interrupted"
  ) {
    return "Agent 回复已停止";
  }
  return "Agent 回复完成";
}

export function AgentMessageList({
  sessionId,
  onRetry,
  onAnswerQuestion,
}: {
  sessionId: string;
  onRetry?: () => void;
  onAnswerQuestion?: (input: AnswerQuestionActionInput) => void;
}) {
  const messages = useAgentStore(
    (state) => state.messagesBySessionId[sessionId] ?? [],
  );
  const partsByMessageId = useAgentStore((state) => state.partsByMessageId);
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);

  const scrollToEnd = useCallback(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, []);

  useEffect(() => {
    if (!followTail.current) {
      return;
    }
    scrollToEnd();
  }, [messages, partsByMessageId, scrollToEnd]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (followTail.current) {
        scrollToEnd();
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [scrollToEnd]);

  return (
    <div
      ref={listRef}
      role="log"
      aria-label="会话消息"
      className="h-full overflow-y-auto"
      onScroll={(event) => {
        const node = event.currentTarget;
        followTail.current =
          node.scrollHeight - node.scrollTop - node.clientHeight < 8;
      }}
    >
      <p role="status" aria-atomic="true" className="sr-only">
        {runAnnouncement(messages, partsByMessageId)}
      </p>
      <div
        ref={contentRef}
        className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-5 min-[768px]:px-5 min-[768px]:py-6"
      >
        {messages.map((message) => {
          const messageParts = partsByMessageId[message.id] ?? [];
          const hasNonRetryableError = messageParts.some(
            (part) =>
              part.type === "error" && !part.content.error.retryable,
          );
          const canRetry = Boolean(
            onRetry &&
              message.id === messages.at(-1)?.id &&
              message.role === "assistant" &&
              (message.status === "failed" ||
                message.status === "cancelled" ||
                message.status === "interrupted") &&
              !hasNonRetryableError,
          );
          return (
            <AgentMessageItem
              key={message.id}
              message={message}
              parts={messageParts}
              sessionId={sessionId}
              canRetry={canRetry}
              onRetry={onRetry}
              onAnswerQuestion={onAnswerQuestion}
            />
          );
        })}
      </div>
    </div>
  );
}
