import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentQuestionCard } from "@/components/agent/agentQuestionCard";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import type {
  AgentMessagePartStatus,
  AgentToolError,
  AgentToolPart,
  AgentToolResult,
} from "@/models/agentContracts";
import type { AgentQuestionInput } from "@/models/agentQuestion";

const singleSelectQuestion: AgentQuestionInput = {
  type: "single_select",
  question: "什么时候发布？",
  allowCustom: true,
  options: [
    { id: "now", label: "立即" },
    { id: "later", label: "稍后" },
  ],
};

function toolResult(
  json: unknown,
  error?: AgentToolError,
): AgentToolResult {
  return {
    content: [{ type: "json", json }],
    isError: Boolean(error),
    error,
    truncated: false,
    encodedBytes: 0,
  };
}

function questionPart(
  question: AgentQuestionInput = singleSelectQuestion,
  options: {
    status?: AgentMessagePartStatus;
    result?: AgentToolResult | null;
    invocationId?: string;
    runId?: string;
  } = {},
): AgentToolPart {
  return {
    id: "question-part-1",
    messageId: "assistant-1",
    ...(options.runId === undefined ? { runId: "run-1" } : { runId: options.runId }),
    index: 0,
    type: "tool",
    status: options.status ?? "streaming",
    content: {
      type: "tool",
      invocationId: options.invocationId ?? "tool-1",
      providerCallId: "provider-call-1",
      toolName: "ask_question",
      toolVersion: "1.0.0",
      arguments: question,
      result: options.result ?? null,
      truncated: false,
    },
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  };
}

function answeredQuestionPart(): AgentToolPart {
  return questionPart(singleSelectQuestion, {
    status: "complete",
    result: toolResult({
      status: "answered",
      answer: {
        selectedOptionIds: ["now"],
        selectedOptions: [{ id: "now", label: "立即发布" }],
      },
    }),
  });
}

describe("AgentQuestionCard", () => {
  beforeEach(() => {
    resetAgentStore();
  });

  it("submits a single-select answer with trimmed custom text", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <AgentQuestionCard
        part={questionPart()}
        onAnswer={onAnswer}
      />,
    );

    expect(screen.getByRole("group", { name: "请选择一项" })).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "立即" }));
    await user.type(screen.getByLabelText("其他补充"), "  今天 18:00  ");
    await user.click(screen.getByRole("button", { name: "提交回答" }));

    expect(onAnswer).toHaveBeenCalledWith({
      action: "answer",
      answer: { selectedOptionIds: ["now"], text: "今天 18:00" },
    });
  });

  it("renders an answered summary in place", () => {
    render(<AgentQuestionCard part={answeredQuestionPart()} />);

    expect(screen.getByText("你的选择")).toBeVisible();
    expect(screen.getByText("立即发布")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "提交回答" }),
    ).not.toBeInTheDocument();
  });

  it("renders a skipped result in place", () => {
    render(
      <AgentQuestionCard
        part={questionPart(singleSelectQuestion, {
          status: "complete",
          result: toolResult({ status: "skipped" }),
        })}
      />,
    );

    expect(screen.getByText("已跳过")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "提交回答" }),
    ).not.toBeInTheDocument();
  });

  it("enforces multi-select bounds and announces the selected count", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <AgentQuestionCard
        part={questionPart({
          type: "multi_select",
          question: "选择发布渠道",
          allowCustom: false,
          minSelections: 1,
          maxSelections: 2,
          options: [
            { id: "web", label: "站内" },
            { id: "mail", label: "邮件" },
            { id: "push", label: "推送" },
          ],
        })}
        onAnswer={onAnswer}
      />,
    );

    const submit = screen.getByRole("button", { name: "提交回答" });
    expect(submit).toBeDisabled();
    expect(screen.getByText("已选择 0 个，需选择 1–2 个")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    await user.click(screen.getByRole("checkbox", { name: "站内" }));
    expect(submit).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: "邮件" }));

    expect(screen.getByText("已选择 2 个，需选择 1–2 个")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "推送" })).toBeDisabled();

    await user.click(submit);
    expect(onAnswer).toHaveBeenCalledWith({
      action: "answer",
      answer: { selectedOptionIds: ["web", "mail"] },
    });
  });

  it("requires non-whitespace text and submits the trimmed answer", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <AgentQuestionCard
        part={questionPart({
          type: "text",
          question: "补充说明",
          allowCustom: true,
        })}
        onAnswer={onAnswer}
      />,
    );

    const textarea = screen.getByRole("textbox", { name: "回答" });
    const submit = screen.getByRole("button", { name: "提交回答" });
    expect(submit).toBeDisabled();

    await user.type(textarea, "   ");
    expect(submit).toBeDisabled();
    expect(screen.getByText("请输入回答。")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    await user.clear(textarea);
    await user.type(textarea, "  需要补充说明  ");
    await user.click(submit);

    expect(onAnswer).toHaveBeenCalledWith({
      action: "answer",
      answer: { selectedOptionIds: [], text: "需要补充说明" },
    });
  });

  it("submits a skip action without an answer payload", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <AgentQuestionCard
        part={questionPart()}
        onAnswer={onAnswer}
      />,
    );

    await user.click(screen.getByRole("button", { name: "跳过" }));

    expect(onAnswer).toHaveBeenCalledWith({ action: "skip" });
  });

  it("hides custom text when the question disallows it", () => {
    render(
      <AgentQuestionCard
        part={questionPart({
          ...singleSelectQuestion,
          allowCustom: false,
        })}
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("其他补充")).not.toBeInTheDocument();
  });

  it("locks controls while the answer is submitting", () => {
    act(() => {
      useAgentStore.getState().setQuestionSubmission("tool-1", {
        phase: "submitting",
        clientRequestId: "request-1",
      });
    });
    render(
      <AgentQuestionCard
        part={questionPart()}
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.getByText("正在提交回答…")).toBeVisible();
    expect(screen.getByRole("radio", { name: "立即" })).toBeDisabled();
    expect(screen.getByLabelText("其他补充")).toBeDisabled();
    expect(screen.getByRole("button", { name: "提交回答" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "跳过" })).toBeDisabled();
  });

  it("keeps controls and actions locked while the answer is accepted", () => {
    act(() => {
      useAgentStore.getState().setQuestionSubmission("tool-1", {
        phase: "accepted",
        clientRequestId: "request-1",
      });
    });
    const { rerender } = render(
      <AgentQuestionCard
        part={questionPart()}
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.getByText("回答已提交，正在等待 Agent…")).toBeVisible();
    expect(screen.getByRole("radio", { name: "立即" })).toBeDisabled();
    expect(screen.getByLabelText("其他补充")).toBeDisabled();
    expect(screen.getByRole("button", { name: "提交回答" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "跳过" })).toBeDisabled();

    rerender(
      <AgentQuestionCard
        part={questionPart({
          type: "multi_select",
          question: "选择发布渠道",
          allowCustom: true,
          options: [
            { id: "web", label: "站内" },
            { id: "mail", label: "邮件" },
          ],
        })}
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.getByRole("checkbox", { name: "站内" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "邮件" })).toBeDisabled();
    expect(screen.getByLabelText("其他补充")).toBeDisabled();
    expect(screen.getByRole("button", { name: "提交回答" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "跳过" })).toBeDisabled();
  });

  it("keeps an API error inline and allows retry", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    act(() => {
      useAgentStore.getState().setQuestionSubmission("tool-1", {
        phase: "error",
        clientRequestId: "request-1",
        error: {
          code: "AGENT_QUESTION_INVALID_ANSWER",
          kind: "validation",
          message: "当前答案无效",
          retryable: true,
        },
      });
    });
    render(
      <AgentQuestionCard
        part={questionPart()}
        onAnswer={onAnswer}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("当前答案无效");
    await user.click(screen.getByRole("radio", { name: "立即" }));
    await user.click(screen.getByRole("button", { name: "提交回答" }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["failed", "问题执行失败，无法继续回答。"],
    ["cancelled", "问题已取消，无法继续回答。"],
    ["interrupted", "问题已中断，无法继续回答。"],
    ["complete", "问题状态已失效，无法继续回答。"],
  ] as const)("renders the unavailable state for %s parts", (status, copy) => {
    render(
      <AgentQuestionCard
        part={questionPart(singleSelectQuestion, { status })}
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.getByText(copy)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "提交回答" }),
    ).not.toBeInTheDocument();
  });

  it("renders a failed tool error and marks a missing invocation id as stale", () => {
    const error: AgentToolError = {
      code: "AGENT_QUESTION_INVALID_ANSWER",
      kind: "validation",
      message: "问题参数无效",
      retryable: false,
    };
    const { rerender } = render(
      <AgentQuestionCard
        part={questionPart(singleSelectQuestion, {
          status: "failed",
          result: toolResult(null, error),
        })}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("问题参数无效")).toBeVisible();

    rerender(
      <AgentQuestionCard
        part={questionPart(singleSelectQuestion, { invocationId: "" })}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("问题状态已失效，无法继续回答。")).toBeVisible();
    expect(screen.getByRole("radio", { name: "立即" })).toBeDisabled();
  });

  it("renders stale state when the invocation id property is absent", () => {
    const part = questionPart();
    const content = { ...part.content } as Record<string, unknown>;
    delete content.invocationId;
    const malformedPart = { ...part, content } as unknown as AgentToolPart;

    render(<AgentQuestionCard part={malformedPart} onAnswer={vi.fn()} />);

    expect(screen.getByText("问题状态已失效，无法继续回答。")).toBeVisible();
    expect(screen.getByRole("radio", { name: "立即" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "提交回答" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "跳过" })).toBeDisabled();
  });

  it("renders model strings as literal text", () => {
    render(
      <AgentQuestionCard
        part={questionPart({
          ...singleSelectQuestion,
          question: "请选择 <strong>安全</strong>",
          options: [
            { id: "safe", label: "<em>保持纯文本</em>" },
            { id: "other", label: "其他选项" },
          ],
        })}
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.getByText("请选择 <strong>安全</strong>")).toBeVisible();
    expect(screen.getByText("<em>保持纯文本</em>")).toBeVisible();
    expect(screen.queryByRole("strong")).not.toBeInTheDocument();
    expect(screen.queryByRole("emphasis")).not.toBeInTheDocument();
  });
});
