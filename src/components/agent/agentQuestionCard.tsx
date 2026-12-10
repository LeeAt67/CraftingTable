import { useId, useState } from "react";
import { AgentToolPart } from "@/components/agent/agentToolPart";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type {
  AgentMessagePartStatus,
  AgentToolPart as AgentToolPartModel,
} from "@/models/agentContracts";
import {
  askQuestionInput,
  askQuestionResult,
  type AgentQuestionInput,
  type AgentQuestionResult,
  type AgentQuestionRequestAnswer,
} from "@/models/agentQuestion";

export type QuestionAnswerAction =
  | { action: "answer"; answer: AgentQuestionRequestAnswer }
  | { action: "skip"; answer?: never };

function selectionBounds(question: AgentQuestionInput) {
  if (question.type === "single_select") {
    return { min: 1, max: 1 };
  }
  if (question.type === "multi_select") {
    return {
      min: question.minSelections ?? 1,
      max: question.maxSelections ?? question.options.length,
    };
  }
  return null;
}

function validationMessage(
  question: AgentQuestionInput,
  selectedCount: number,
  text: string,
) {
  if (question.type === "text") {
    if (text.trim().length === 0) {
      return "请输入回答。";
    }
    if (text.trim().length > 4_000) {
      return "回答不能超过 4000 个字符。";
    }
    return "";
  }

  const bounds = selectionBounds(question)!;
  if (question.type === "single_select" && selectedCount !== 1) {
    return "请选择一个选项。";
  }
  if (selectedCount < bounds.min) {
    return `请至少选择 ${bounds.min} 个选项。`;
  }
  if (selectedCount > bounds.max) {
    return `最多选择 ${bounds.max} 个选项。`;
  }
  return "";
}

function QuestionSummary({
  question,
  result,
}: {
  question: AgentQuestionInput;
  result: Extract<AgentQuestionResult, { status: "answered" }>;
}) {
  const { answer } = result;
  const hasOptions = answer.selectedOptions.length > 0;

  return (
    <section
      aria-label="问题回答摘要"
      className="min-h-20 min-w-0 rounded-lg border border-border/80 bg-surface/60 p-3"
    >
      <p className="text-xs font-medium text-textSecondary">
        {hasOptions ? "你的选择" : "你的回答"}
      </p>
      {hasOptions && (
        <ul className="mt-2 flex min-h-6 list-disc flex-wrap gap-x-4 gap-y-1 pl-5 text-sm leading-6 text-textPrimary">
          {answer.selectedOptions.map((option) => (
            <li key={option.id} className="min-w-0 break-words">
              {option.label}
            </li>
          ))}
        </ul>
      )}
      {answer.text && (
        <div className="mt-2 min-w-0">
          <p className="text-xs font-medium text-textSecondary">
            {question.type === "text" ? "回答内容" : "其他补充"}
          </p>
          <p className="mt-1 min-h-6 whitespace-pre-wrap break-words text-sm leading-6 text-textPrimary">
            {answer.text}
          </p>
        </div>
      )}
      <p className="mt-2 text-xs text-textSecondary">已完成</p>
    </section>
  );
}

function unavailableCopy(status: AgentMessagePartStatus) {
  if (status === "failed") {
    return "问题执行失败，无法继续回答。";
  }
  if (status === "interrupted") {
    return "问题已中断，无法继续回答。";
  }
  if (status === "cancelled") {
    return "问题已取消，无法继续回答。";
  }
  return "问题状态已失效，无法继续回答。";
}

function QuestionUnavailable({ part }: { part: AgentToolPartModel }) {
  const errorMessage = part.content.result?.error?.message;

  return (
    <section
      aria-label="问题不可用"
      className="min-h-20 min-w-0 rounded-lg border border-border/80 bg-surface/60 p-3"
    >
      <p className="text-sm leading-6 text-textSecondary">
        {unavailableCopy(part.status)}
      </p>
      {errorMessage && (
        <p
          role="alert"
          aria-live="polite"
          className="mt-2 min-h-6 whitespace-pre-wrap break-words text-sm leading-6 text-destructive"
        >
          {errorMessage}
        </p>
      )}
    </section>
  );
}

export function AgentQuestionCard({
  part,
  onAnswer,
}: {
  part: AgentToolPartModel;
  onAnswer?: (input: QuestionAnswerAction) => void;
}) {
  const question = askQuestionInput(part.content.arguments);
  const result = askQuestionResult(part.content.result);
  const invocationId = part.content.invocationId?.trim();
  const submission = useAgentStore(
    (state) =>
      invocationId
        ? state.questionSubmissionsByInvocationId[invocationId]
        : undefined,
  );
  const controlId = useId();
  const [selectedOptionIds, setSelectedOptionIds] = useState<string[]>([]);
  const [text, setText] = useState("");

  if (!question) {
    return <AgentToolPart part={part} />;
  }
  if (result?.status === "answered") {
    return <QuestionSummary question={question} result={result} />;
  }
  if (result?.status === "skipped") {
    return (
      <p
        role="status"
        className="min-h-20 min-w-0 rounded-lg border border-border/80 bg-surface/60 px-3 py-4 text-sm leading-6 text-textSecondary"
      >
        已跳过
      </p>
    );
  }
  if (part.status !== "streaming") {
    return <QuestionUnavailable part={part} />;
  }

  const currentQuestion = question;
  const hasTarget = Boolean(
    onAnswer && part.runId?.trim().length && invocationId,
  );
  const isSubmitting = submission?.phase === "submitting";
  const isAccepted = submission?.phase === "accepted";
  const isStale = !hasTarget;
  const controlsDisabled = isStale || isSubmitting || isAccepted;
  const selectedCount = selectedOptionIds.length;
  const bounds = selectionBounds(question);
  const validation = validationMessage(question, selectedCount, text);
  const canSubmit =
    hasTarget &&
    !isSubmitting &&
    !isAccepted &&
    validation.length === 0;
  const selectionLabel =
    question.type === "multi_select" ? "可多选" : "请选择一项";
  const validationId = `${controlId}-validation`;

  function toggleOption(optionId: string) {
    if (currentQuestion.type === "single_select") {
      setSelectedOptionIds([optionId]);
      return;
    }
    setSelectedOptionIds((current) => {
      if (current.includes(optionId)) {
        return current.filter((id) => id !== optionId);
      }
      if (bounds && current.length >= bounds.max) {
        return current;
      }
      return [...current, optionId];
    });
  }

  function submitAnswer() {
    if (!canSubmit || !onAnswer) {
      return;
    }
    const trimmedText = text.trim();
    onAnswer({
      action: "answer",
      answer: {
        selectedOptionIds:
          currentQuestion.type === "text" ? [] : selectedOptionIds,
        ...(trimmedText ? { text: trimmedText } : {}),
      },
    });
  }

  return (
    <section
      aria-labelledby={`${controlId}-title`}
      aria-busy={isSubmitting || isAccepted}
      className="min-h-44 min-w-0 rounded-lg border border-border/80 bg-surface/60 p-3"
    >
      <h3
        id={`${controlId}-title`}
        className="min-h-6 break-words text-sm font-semibold leading-6 text-textPrimary"
      >
        需要你的回答
      </h3>
      <p className="mt-1 min-h-6 whitespace-pre-wrap break-words text-sm leading-6 text-textPrimary">
        {question.question}
      </p>

      {question.type === "text" ? (
        <div className="mt-3 min-w-0">
          <label
            htmlFor={`${controlId}-text`}
            className="mb-1.5 block text-xs font-medium text-textSecondary"
          >
            回答
          </label>
          <textarea
            id={`${controlId}-text`}
            value={text}
            maxLength={4_000}
            placeholder={question.placeholder ?? "请输入回答"}
            aria-describedby={validationId}
            aria-invalid={text.length > 0 && validation.length > 0}
            disabled={controlsDisabled}
            onChange={(event) => setText(event.target.value)}
            className="min-h-24 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-6 text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
      ) : (
        <fieldset
          disabled={controlsDisabled}
          className="mt-3 min-w-0 space-y-2"
        >
          <legend className="mb-1.5 text-xs font-medium text-textSecondary">
            {selectionLabel}
          </legend>
          {question.options.map((option) => {
            const checked = selectedOptionIds.includes(option.id);
            const atMaximum = Boolean(
              bounds &&
                question.type === "multi_select" &&
                !checked &&
                selectedCount >= bounds.max,
            );
            return (
              <label
                key={option.id}
                htmlFor={`${controlId}-option-${option.id}`}
                className={cn(
                  "flex min-h-11 min-w-0 cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition-colors",
                  checked
                    ? "border-brand/60 bg-brandSoft/60"
                    : "border-border/70 bg-background/40",
                  (controlsDisabled || atMaximum) &&
                    "cursor-not-allowed opacity-60",
                )}
              >
                <input
                  id={`${controlId}-option-${option.id}`}
                  type={
                    question.type === "single_select" ? "radio" : "checkbox"
                  }
                  name={
                    question.type === "single_select"
                      ? `${controlId}-choice`
                      : undefined
                  }
                  value={option.id}
                  checked={checked}
                  disabled={controlsDisabled || atMaximum}
                  onChange={() => toggleOption(option.id)}
                  className="mt-1 size-4 shrink-0 accent-brand"
                />
                <span className="min-w-0 flex-1 break-words text-sm leading-5 text-textPrimary">
                  {option.label}
                  {option.description && (
                    <span className="mt-0.5 block text-xs leading-5 text-textSecondary">
                      {option.description}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {question.type === "multi_select" && bounds && (
        <p
          aria-live="polite"
          className="mt-2 min-h-5 text-xs leading-5 text-textSecondary"
        >
          已选择 {selectedCount} 个，需选择 {bounds.min}–{bounds.max} 个
        </p>
      )}

      {question.type !== "text" && question.allowCustom && (
        <div className="mt-3 min-w-0">
          <label
            htmlFor={`${controlId}-custom`}
            className="mb-1.5 block text-xs font-medium text-textSecondary"
          >
            其他补充
          </label>
          <textarea
            id={`${controlId}-custom`}
            value={text}
            maxLength={4_000}
            placeholder={question.placeholder ?? "可选填其他内容"}
            disabled={controlsDisabled}
            onChange={(event) => setText(event.target.value)}
            className="min-h-20 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-6 text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
      )}

      <p
        id={validationId}
        aria-live="polite"
        className="mt-2 min-h-5 break-words text-xs leading-5 text-textSecondary"
      >
        {validation}
      </p>

      {isSubmitting && (
        <p aria-live="polite" className="min-h-5 text-xs text-textSecondary">
          正在提交回答…
        </p>
      )}
      {isAccepted && (
        <p aria-live="polite" className="min-h-5 text-xs text-textSecondary">
          回答已提交，正在等待 Agent…
        </p>
      )}
      {isStale && (
        <p aria-live="polite" className="min-h-5 text-xs text-destructive">
          问题状态已失效，无法继续回答。
        </p>
      )}
      {submission?.phase === "error" && submission.error && (
        <p
          role="alert"
          aria-live="polite"
          className="mt-2 min-h-5 whitespace-pre-wrap break-words text-xs leading-5 text-destructive"
        >
          {submission.error.message}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!canSubmit}
          onClick={submitAnswer}
          className="min-h-8 whitespace-normal"
        >
          提交回答
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={controlsDisabled}
          onClick={() => onAnswer?.({ action: "skip" })}
          className="min-h-8 whitespace-normal"
        >
          跳过
        </Button>
      </div>
    </section>
  );
}
