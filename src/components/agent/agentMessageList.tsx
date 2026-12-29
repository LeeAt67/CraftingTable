import { memo, useCallback, useEffect, useRef } from "react";
import { AlertCircle } from "lucide-react";
import { AgentCatStatusMark } from "@/components/icons";
import { AgentActivityPanel } from "@/components/agent/agentActivityPanel";
import { AgentMarkdown } from "@/components/agent/agentMarkdown";
import { AgentPlanCard } from "@/components/agent/agentPlanCard";
import { AgentQuestionCard } from "@/components/agent/agentQuestionCard";
import { AgentToolPart } from "@/components/agent/agentToolPart";
import { AgentUserMessage } from "@/components/agent/agentUserMessage";
import { AgentGenerativeUiCard } from "@/components/agent/generativeUi/agentGenerativeUiCard";
import type { GenerativeUiFormAction } from "@/components/agent/generativeUi/generativeUiForm";
import {
  generativeUiResultFromPart,
  generativeUiSubmissionText,
} from "@/components/agent/generativeUi/generativeUiSubmission";
import { cn } from "@/components/utils";
import { Button } from "@/components/ui/button";
import type {
  AnswerQuestionActionInput,
  SubmitGenerativeUiActionInput,
} from "@/controllers/effects/useAgentEffect";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type {
  AgentMessage,
  AgentMessagePart,
  AgentPlanPart,
  AgentReasoningPart,
  AgentToolPart as AgentToolPartModel,
} from "@/models/agentContracts";
import { parseGenerativeUiInput } from "@craftingtable/agent-protocol";

function userFacingAgentErrorMessage(message: string, code: string) {
  switch (code) {
    case "RUNTIME_MAX_STEPS":
      return "本次请求需要的处理步骤过多，请重试或拆分请求";
    case "RUNTIME_MAX_TOOL_CALLS":
      return "本次请求需要的工具调用过多，请重试或拆分请求";
    default:
      return message;
  }
}

function supersededGenerativeUiFailureIds(parts: AgentMessagePart[]) {
  const hidden = new Set<string>();
  parts.forEach((part, index) => {
    if (
      part.type !== "tool" ||
      part.content.toolName !== "render_ui" ||
      part.status !== "failed"
    ) {
      return;
    }
    const hasLaterSuccess = parts.slice(index + 1).some(
      (candidate) =>
        candidate.type === "tool" &&
        candidate.content.toolName === "render_ui" &&
        candidate.status !== "failed" &&
        candidate.status !== "cancelled" &&
        candidate.status !== "interrupted" &&
        parseGenerativeUiInput(candidate.content.arguments) !== null,
    );
    if (hasLaterSuccess) {
      hidden.add(part.id);
    }
  });
  return hidden;
}

function visibleMessageParts(
  message: AgentMessage,
  parts: AgentMessagePart[],
) {
  const needsRunFilter =
    Boolean(message.activeRunId) &&
    parts.some(
      (part) => part.runId && part.runId !== message.activeRunId,
    );
  const scopedParts = needsRunFilter
    ? parts.filter(
        (part) => !part.runId || part.runId === message.activeRunId,
      )
    : parts;
  const supersededFailureIds = supersededGenerativeUiFailureIds(scopedParts);
  return supersededFailureIds.size > 0
    ? scopedParts.filter((part) => !supersededFailureIds.has(part.id))
    : scopedParts;
}

function submittedGenerativeUiText(part: AgentMessagePart) {
  if (part.type !== "tool" || part.content.toolName !== "render_ui") {
    return null;
  }
  const input = parseGenerativeUiInput(part.content.arguments);
  if (!input) {
    return null;
  }
  const result = generativeUiResultFromPart(part as AgentToolPartModel);
  return result ? generativeUiSubmissionText(input, result) : null;
}

type AgentMessageRenderItem =
  | {
      kind: "message";
      key: string;
      message: AgentMessage;
      parts: AgentMessagePart[];
      isLastAssistantSegment: boolean;
    }
  | {
      kind: "submitted-user";
      key: string;
      text: string;
    };

function messageRenderItems(
  message: AgentMessage,
  parts: AgentMessagePart[],
): AgentMessageRenderItem[] {
  const visibleParts = visibleMessageParts(message, parts);
  const submissionTexts = new Map<string, string>();
  for (const part of visibleParts) {
    const text = submittedGenerativeUiText(part);
    if (text) {
      submissionTexts.set(part.id, text);
    }
  }
  if (
    message.role === "user" ||
    visibleParts.length === 0 ||
    submissionTexts.size === 0
  ) {
    return [
      {
        kind: "message",
        key: `${message.id}:message`,
        message,
        parts: visibleParts,
        isLastAssistantSegment: message.role === "assistant",
      },
    ];
  }

  const items: AgentMessageRenderItem[] = [];
  let segmentKey = `${message.id}:assistant:start`;
  let segmentParts: AgentMessagePart[] = [];
  for (const part of visibleParts) {
    segmentParts.push(part);
    const submissionText = submissionTexts.get(part.id);
    if (!submissionText) {
      continue;
    }
    items.push({
      kind: "message",
      key: segmentKey,
      message,
      parts: segmentParts,
      isLastAssistantSegment: false,
    });
    items.push({
      kind: "submitted-user",
      key: `${message.id}:submitted-user:${part.id}`,
      text: submissionText,
    });
    segmentParts = [];
    segmentKey = `${message.id}:assistant:after:${part.id}`;
  }
  if (segmentParts.length > 0) {
    items.push({
      kind: "message",
      key: segmentKey,
      message,
      parts: segmentParts,
      isLastAssistantSegment: false,
    });
  }

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind === "message") {
      item.isLastAssistantSegment = true;
      break;
    }
  }
  return items;
}

function isOrdinaryToolPart(
  part: AgentMessagePart,
): part is AgentToolPartModel {
  return (
    part.type === "tool" &&
    part.content.toolName !== "ask_question" &&
    part.content.toolName !== "render_ui"
  );
}

function isPlanPart(part: AgentMessagePart): part is AgentPlanPart {
  return part.type === "plan";
}

function planAnnouncement(parts: AgentMessagePart[]) {
  const steps = parts
    .filter(isPlanPart)
    .flatMap((part) => part.content.plan.steps);
  if (steps.length === 0) {
    return null;
  }
  if (steps.some((step) => step.status === "in_progress")) {
    return "Agent 正在执行计划";
  }
  if (steps.some((step) => step.status === "pending")) {
    return "Agent 正在规划任务";
  }
  return "Agent 正在汇总结果";
}

function MessageBody({
  message,
  parts,
  sessionId,
  onAnswerQuestion,
  onSubmitGenerativeUi,
  onSendPrompt,
  canSendPrompt,
  canSubmitGenerativeUi,
}: {
  message: AgentMessage;
  parts: AgentMessagePart[];
  sessionId: string;
  onAnswerQuestion?: (input: AnswerQuestionActionInput) => void;
  onSubmitGenerativeUi?: (input: SubmitGenerativeUiActionInput) => void;
  onSendPrompt?: (prompt: string) => void;
  canSendPrompt: boolean;
  canSubmitGenerativeUi: boolean;
}) {
  const reasoningParts = parts.filter(
    (part): part is AgentReasoningPart =>
      part.type === "reasoning" && part.content.text.length > 0,
  );
  const planParts = parts.filter(isPlanPart);
  const toolParts = parts.filter(isOrdinaryToolPart);
  const remainingParts: AgentMessagePart[] = parts.filter(
    (part) =>
      part.type !== "reasoning" &&
      part.type !== "plan" &&
      !isOrdinaryToolPart(part),
  );
  const answerStarted = parts.some(
    (part) => part.type === "text" && part.content.text.length > 0,
  );

  if (
    reasoningParts.length === 0 &&
    planParts.length === 0 &&
    toolParts.length === 0 &&
    remainingParts.length === 0
  ) {
    return (
      <p className="animate-pulse text-sm leading-6 text-textSecondary motion-reduce:animate-none">
        正在思考…
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {planParts.map((part) => (
        <AgentPlanCard key={part.id} part={part} />
      ))}
      {(reasoningParts.length > 0 || toolParts.length > 0) && (
        <AgentActivityPanel
          reasoningParts={reasoningParts}
          toolParts={toolParts}
          streaming={message.status === "streaming"}
          answerStarted={answerStarted}
        />
      )}
      {remainingParts.map((part) => (
        part.type === "plan" ? null : part.type === "tool" ? (
          part.content.toolName === "ask_question" ? (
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
          ) : part.content.toolName === "render_ui" ? (
            <AgentGenerativeUiCard
              key={part.id}
              part={part}
              actionsEnabled={canSendPrompt}
              onSendPrompt={onSendPrompt}
              formEnabled={canSubmitGenerativeUi}
              onSubmit={
                onSubmitGenerativeUi &&
                part.runId &&
                part.content.invocationId &&
                part.status === "streaming"
                  ? (action: GenerativeUiFormAction) =>
                      onSubmitGenerativeUi({
                        sessionId,
                        runId: part.runId!,
                        invocationId: part.content.invocationId,
                        ...action,
                      })
                  : undefined
              }
            />
          ) : (
            <AgentToolPart key={part.id} part={part} />
          )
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
              {userFacingAgentErrorMessage(
                part.content.error.message,
                part.content.error.code,
              )}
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
        )
      ))}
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
  onSubmitGenerativeUi,
  onSendPrompt,
  canSendPrompt,
  canSubmitGenerativeUi,
}: {
  message: AgentMessage;
  parts: AgentMessagePart[];
  sessionId: string;
  canRetry: boolean;
  onRetry?: () => void;
  onAnswerQuestion?: (input: AnswerQuestionActionInput) => void;
  onSubmitGenerativeUi?: (input: SubmitGenerativeUiActionInput) => void;
  onSendPrompt?: (prompt: string) => void;
  canSendPrompt: boolean;
  canSubmitGenerativeUi: boolean;
}) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <AgentUserMessage>
        <MessageBody
          message={message}
          parts={parts}
          sessionId={sessionId}
          onAnswerQuestion={onAnswerQuestion}
          onSubmitGenerativeUi={onSubmitGenerativeUi}
          onSendPrompt={onSendPrompt}
          canSendPrompt={canSendPrompt}
          canSubmitGenerativeUi={canSubmitGenerativeUi}
        />
      </AgentUserMessage>
    );
  }

  return (
    <article
      aria-label={isUser ? "你的消息" : "Agent 消息"}
      className="flex min-w-0 flex-col gap-1.5"
    >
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
      <div
        className={cn(
          "min-w-0 max-w-full px-3.5 py-1 text-textPrimary min-[768px]:pr-10",
          message.status === "failed" && "text-destructive",
        )}
      >
        <MessageBody
          message={message}
          parts={parts}
          sessionId={sessionId}
          onAnswerQuestion={onAnswerQuestion}
          onSubmitGenerativeUi={onSubmitGenerativeUi}
          onSendPrompt={onSendPrompt}
          canSendPrompt={canSendPrompt}
          canSubmitGenerativeUi={canSubmitGenerativeUi}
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
    const isWaitingForForm = visibleParts.some((part) => {
      if (part.type !== "tool" || part.status !== "streaming") {
        return false;
      }
      if (part.content.toolName !== "render_ui") {
        return false;
      }
      return parseGenerativeUiInput(part.content.arguments)?.mode === "form";
    });
    if (isWaitingForForm) {
      return "Agent 正在等待你填写表单";
    }
    const planState = planAnnouncement(visibleParts);
    if (planState) {
      return planState;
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
  onSubmitGenerativeUi,
  onSendPrompt,
}: {
  sessionId: string;
  onRetry?: () => void;
  onAnswerQuestion?: (input: AnswerQuestionActionInput) => void;
  onSubmitGenerativeUi?: (input: SubmitGenerativeUiActionInput) => void;
  onSendPrompt?: (prompt: string) => void;
}) {
  const messages = useAgentStore(
    (state) => state.messagesBySessionId[sessionId] ?? [],
  );
  const partsByMessageId = useAgentStore((state) => state.partsByMessageId);
  const sendPhase = useAgentStore((state) => state.sendPhase);
  const liveRun = useAgentStore((state) => state.liveRun);
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);
  const isIdle = sendPhase === "idle" && liveRun === null;
  const canSubmitGenerativeUi =
    liveRun !== null && liveRun.sessionId === sessionId;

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
          const visibleParts = visibleMessageParts(message, messageParts);
          const hasNonRetryableError = visibleParts.some(
            (part) =>
              part.type === "error" && !part.content.error.retryable,
          );
          const canRetryMessage = Boolean(
            onRetry &&
              message.id === messages.at(-1)?.id &&
              message.role === "assistant" &&
              (message.status === "failed" ||
                message.status === "cancelled" ||
                message.status === "interrupted") &&
              !hasNonRetryableError,
          );
          return messageRenderItems(message, messageParts).map((item) =>
            item.kind === "submitted-user" ? (
              <AgentUserMessage key={item.key}>
                <p className="whitespace-pre-wrap break-words text-sm leading-6">
                  {item.text}
                </p>
              </AgentUserMessage>
            ) : (
              <AgentMessageItem
                key={item.key}
                message={item.message}
                parts={item.parts}
                sessionId={sessionId}
                canRetry={
                  canRetryMessage && item.isLastAssistantSegment
                }
                onRetry={onRetry}
                onAnswerQuestion={onAnswerQuestion}
                onSubmitGenerativeUi={onSubmitGenerativeUi}
                onSendPrompt={onSendPrompt}
                canSendPrompt={isIdle}
                canSubmitGenerativeUi={canSubmitGenerativeUi}
              />
            ),
          );
        })}
      </div>
    </div>
  );
}
