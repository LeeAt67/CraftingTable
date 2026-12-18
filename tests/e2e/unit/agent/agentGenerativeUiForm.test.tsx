import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentGenerativeUiCard } from "@/components/agent/generativeUi/agentGenerativeUiCard";
import { GenerativeUiForm } from "@/components/agent/generativeUi/generativeUiForm";
import type { GenerativeUiInput } from "@craftingtable/agent-protocol";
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

const formDocument = {
  version: "1",
  mode: "form",
  title: "创建周报",
  description: "填写后继续当前 Agent 运行",
  fields: [
    {
      type: "text",
      id: "topic",
      label: "主题",
      required: true,
      maxLength: 50,
    },
    {
      type: "textarea",
      id: "notes",
      label: "备注",
      maxLength: 500,
    },
    {
      type: "number",
      id: "days",
      label: "天数",
      required: true,
      min: 1,
      max: 7,
    },
    {
      type: "date",
      id: "start",
      label: "开始日期",
      required: true,
    },
    {
      type: "select",
      id: "channel",
      label: "渠道",
      required: true,
      options: [
        { id: "web", label: "网页" },
        { id: "email", label: "邮件" },
      ],
    },
    {
      type: "multiselect",
      id: "topics",
      label: "关注主题",
      required: true,
      options: [
        { id: "work", label: "工作" },
        { id: "life", label: "生活" },
      ],
    },
    {
      type: "toggle",
      id: "notify",
      label: "通知",
    },
  ],
  submitLabel: "创建周报",
  skipLabel: "稍后填写",
  allowSkip: true,
} satisfies GenerativeUiInput;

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

function formPart(
  options: {
    status?: AgentMessagePartStatus;
    result?: AgentToolResult | null;
    invocationId?: string;
    runId?: string;
    argumentsValue?: unknown;
  } = {},
): AgentToolPart {
  return {
    id: "generative-ui-form-part",
    messageId: "assistant-1",
    ...(options.runId === undefined ? { runId: "run-1" } : { runId: options.runId }),
    index: 0,
    type: "tool",
    status: options.status ?? "streaming",
    content: {
      type: "tool",
      invocationId: options.invocationId ?? "tool-ui-1",
      providerCallId: "provider-call-1",
      toolName: "render_ui",
      toolVersion: "1.0.0",
      arguments: options.argumentsValue ?? formDocument,
      result: options.result ?? null,
      truncated: false,
    },
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  };
}

async function fillRequiredFields() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("主题"), " 周报 ");
  await user.type(screen.getByLabelText("天数"), "3");
  await user.type(screen.getByLabelText("开始日期"), "2026-12-17");
  await user.selectOptions(screen.getByLabelText("渠道"), "email");
  await user.click(screen.getByRole("checkbox", { name: "工作" }));
  return user;
}

describe("GenerativeUiForm", () => {
  beforeEach(resetAgentStore);

  it("renders text, textarea, number, date, select, multiselect, and toggle fields", () => {
    render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("主题")).toHaveAttribute("maxlength", "50");
    expect(screen.getByLabelText("备注")).toHaveAttribute("maxlength", "500");
    expect(screen.getByLabelText("天数")).toHaveAttribute("min", "1");
    expect(screen.getByLabelText("天数")).toHaveAttribute("max", "7");
    expect(screen.getByLabelText("开始日期")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("渠道")).toBeVisible();
    expect(screen.getByRole("group", { name: "关注主题" })).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "通知" })).toBeVisible();
  });

  it("blocks submit until all required values are valid", async () => {
    render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={vi.fn()}
      />,
    );

    const submit = screen.getByRole("button", { name: "创建周报" });
    expect(submit).toBeDisabled();

    await fillRequiredFields();

    expect(submit).toBeEnabled();
  });

  it("submits typed raw values and skip without values", async () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={onSubmit}
      />,
    );
    const user = await fillRequiredFields();
    await user.click(screen.getByRole("checkbox", { name: "通知" }));
    await user.click(screen.getByRole("button", { name: "创建周报" }));

    expect(onSubmit).toHaveBeenCalledWith({
      action: "submit",
      values: {
        topic: "周报",
        days: 3,
        start: "2026-12-17",
        channel: "email",
        topics: ["work"],
        notify: true,
      },
    });

    onSubmit.mockClear();
    rerender(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={onSubmit}
      />,
    );
    await user.click(screen.getByRole("button", { name: "稍后填写" }));
    expect(onSubmit).toHaveBeenCalledWith({ action: "skip" });
  });

  it("locks controls while submitting or accepted", () => {
    act(() => {
      useAgentStore.getState().setUiSubmission("tool-ui-1", {
        phase: "submitting",
        clientRequestId: "request-1",
      });
    });
    const { rerender } = render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("正在发送消息…")).toBeVisible();
    expect(screen.getByLabelText("主题")).toBeDisabled();
    expect(screen.getByRole("button", { name: "创建周报" })).toBeDisabled();

    act(() => {
      useAgentStore.getState().setUiSubmission("tool-ui-1", {
        phase: "accepted",
        clientRequestId: "request-1",
      });
    });
    rerender(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("表单已提交，正在等待 Agent…")).toBeVisible();
    expect(screen.getByRole("button", { name: "创建周报" })).toBeDisabled();
  });

  it("keeps submitted controls read-only without owning the user message", () => {
    const { rerender } = render(
      <AgentGenerativeUiCard
        part={formPart({
          status: "complete",
          result: toolResult({
            status: "submitted",
            fields: [
              { id: "topic", label: "主题", value: "周报" },
              { id: "channel", label: "渠道", value: "邮件" },
              { id: "topics", label: "关注主题", value: "工作" },
              { id: "notify", label: "通知", value: "是" },
            ],
          }),
        })}
      />,
    );

    expect(
      screen.queryByRole("article", { name: "你的消息" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("表单已提交")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "表单提交摘要" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("主题")).toHaveValue("周报");
    expect(screen.getByLabelText("主题")).toBeDisabled();

    rerender(
      <AgentGenerativeUiCard
        part={formPart({
          status: "complete",
          result: toolResult({ status: "skipped" }),
        })}
      />,
    );
    expect(
      screen.queryByRole("article", { name: "你的消息" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("已跳过表单")).not.toBeInTheDocument();
  });

  it("shows failed, stale, and interrupted states", () => {
    const failure = {
      code: "TOOL_EXECUTION_FAILED",
      kind: "tool",
      message: "表单执行失败",
      retryable: false,
    };
    const { rerender } = render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart({
          status: "failed",
          result: toolResult(null, failure),
        })}
      />,
    );
    expect(screen.getByText("表单执行失败")).toBeVisible();

    rerender(
      <GenerativeUiForm
        input={formDocument}
        part={formPart({ runId: "" })}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByText("表单状态已失效，无法提交。")).toBeVisible();

    rerender(
      <GenerativeUiForm
        input={formDocument}
        part={formPart({ status: "interrupted" })}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByText("表单已中断，无法继续提交。")).toBeVisible();
  });

  it("locks the form after AGENT_UI_ALREADY_SUBMITTED and waits for final refresh", () => {
    act(() => {
      useAgentStore.getState().setUiSubmission("tool-ui-1", {
        phase: "accepted",
        clientRequestId: "request-1",
        error: {
          code: "AGENT_UI_ALREADY_SUBMITTED",
          kind: "conflict",
          message: "表单已经提交",
          retryable: false,
        },
      });
    });
    render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByText("表单已提交，正在等待最终结果…"),
    ).toBeVisible();
    expect(screen.getByLabelText("主题")).toBeDisabled();
    expect(screen.getByRole("button", { name: "创建周报" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /重试/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps an API error inline and allows retry", async () => {
    act(() => {
      useAgentStore.getState().setUiSubmission("tool-ui-1", {
        phase: "error",
        clientRequestId: "request-1",
        error: {
          code: "AGENT_UI_INVALID_VALUES",
          kind: "validation",
          message: "表单值无效",
          retryable: true,
        },
      });
    });
    render(
      <GenerativeUiForm
        input={formDocument}
        part={formPart()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("表单值无效");
    expect(screen.getByLabelText("主题")).toBeEnabled();
    expect(screen.getByRole("button", { name: "创建周报" })).toBeDisabled();
  });

  it("routes form mode through AgentGenerativeUiCard", () => {
    render(
      <AgentGenerativeUiCard
        part={formPart()}
        formEnabled
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "创建周报" })).toBeVisible();
    expect(screen.getByLabelText("主题")).toBeVisible();
  });
});
