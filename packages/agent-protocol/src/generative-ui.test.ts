import { describe, expect, it } from "vitest";
import {
  GenerativeUiValidationError,
  generativeUiInputSchema,
  normalizeGenerativeUiSubmission,
  parseGenerativeUiInput,
  parseGenerativeUiToolResult,
} from "./generative-ui";

const displayDocument = {
  version: "1" as const,
  mode: "display" as const,
  title: "本月预算",
  description: "收入、支出与结余",
  blocks: [
    {
      kind: "metric" as const,
      id: "metrics",
      title: "核心指标",
      metrics: [
        { id: "income", label: "收入", value: "18000" },
        { id: "balance", label: "结余", value: "8500", delta: "+12%" },
      ],
    },
    {
      kind: "bar_chart" as const,
      id: "chart",
      title: "支出结构",
      points: [
        { id: "housing", label: "住房", value: 5500 },
        { id: "food", label: "餐饮", value: 2800 },
      ],
    },
  ],
};

const localTabsDocument = {
  version: "1" as const,
  mode: "display" as const,
  title: "收入趋势",
  blocks: [
    {
      kind: "tabs" as const,
      id: "income-period",
      title: "按月查看",
      views: [
        {
          id: "may",
          label: "5 月",
          text: "5 月收入稳步增长。",
          metrics: [
            { id: "may-income", label: "收入", value: "¥12.8 万" },
          ],
          points: [
            { id: "may-salary", label: "工资", value: 10 },
            { id: "may-side", label: "副业", value: 2.8 },
          ],
        },
        {
          id: "june",
          label: "6 月",
          text: "6 月副业收入提升。",
          metrics: [
            { id: "june-income", label: "收入", value: "¥14.2 万" },
          ],
          points: [
            { id: "june-salary", label: "工资", value: 10 },
            { id: "june-side", label: "副业", value: 4.2 },
          ],
        },
      ],
    },
  ],
};

const formDocument = {
  version: "1" as const,
  mode: "form" as const,
  title: "创建周报",
  fields: [
    {
      type: "text" as const,
      id: "topic",
      label: "主题",
      required: true,
      maxLength: 50,
    },
    {
      type: "textarea" as const,
      id: "notes",
      label: "备注",
      maxLength: 500,
    },
    {
      type: "number" as const,
      id: "days",
      label: "天数",
      required: true,
      min: 1,
      max: 7,
    },
    {
      type: "date" as const,
      id: "start",
      label: "开始日期",
      required: true,
    },
    {
      type: "select" as const,
      id: "channel",
      label: "渠道",
      required: true,
      options: [
        { id: "web", label: "网页" },
        { id: "email", label: "邮件" },
      ],
    },
    {
      type: "multiselect" as const,
      id: "topics",
      label: "关注主题",
      required: true,
      options: [
        { id: "work", label: "工作" },
        { id: "life", label: "生活" },
      ],
    },
    {
      type: "toggle" as const,
      id: "notify",
      label: "通知",
      required: true,
    },
  ],
  submitLabel: "创建",
  skipLabel: "稍后",
  allowSkip: true,
};

describe("generative ui contract", () => {
  it("parses a display document with metric and chart blocks", () => {
    expect(parseGenerativeUiInput(displayDocument)).toEqual(displayDocument);
  });

  it("parses tabs blocks with locally switchable complete views", () => {
    expect(parseGenerativeUiInput(localTabsDocument)).toEqual(localTabsDocument);
  });

  it("rejects tabs blocks without at least two complete unique views", () => {
    const tabsBlock = localTabsDocument.blocks[0];
    expect(
      parseGenerativeUiInput({
        ...localTabsDocument,
        blocks: [{ ...tabsBlock, views: [tabsBlock.views[0]] }],
      }),
    ).toBeNull();
    expect(
      parseGenerativeUiInput({
        ...localTabsDocument,
        blocks: [
          {
            ...tabsBlock,
            views: [
              tabsBlock.views[0],
              { ...tabsBlock.views[1], id: tabsBlock.views[0].id },
            ],
          },
        ],
      }),
    ).toBeNull();
    expect(
      parseGenerativeUiInput({
        ...localTabsDocument,
        blocks: [
          {
            ...tabsBlock,
            views: [tabsBlock.views[0], { id: "empty", label: "空视图" }],
          },
        ],
      }),
    ).toBeNull();
  });

  it("rejects views on non-tabs blocks", () => {
    expect(
      parseGenerativeUiInput({
        ...displayDocument,
        blocks: [
          {
            ...displayDocument.blocks[0],
            views: localTabsDocument.blocks[0].views,
          },
        ],
      }),
    ).toBeNull();
  });

  it("parses a form document with all supported field types", () => {
    expect(parseGenerativeUiInput(formDocument)).toEqual(formDocument);
  });

  it("rejects fields in display mode and blocks in form mode", () => {
    expect(
      parseGenerativeUiInput({
        ...displayDocument,
        fields: [formDocument.fields[0]],
      }),
    ).toBeNull();
    expect(
      parseGenerativeUiInput({
        ...formDocument,
        blocks: [displayDocument.blocks[0]],
      }),
    ).toBeNull();
  });

  it("requires exactly one correct quiz option", () => {
    expect(
      parseGenerativeUiInput({
        ...displayDocument,
        blocks: [
          {
            kind: "quiz",
            id: "quiz",
            options: [
              { id: "a", label: "A", isCorrect: true },
              { id: "b", label: "B", isCorrect: true },
            ],
          },
        ],
      }),
    ).toBeNull();
  });

  it("normalizes required text, number, date, select, multiselect, and toggle values", () => {
    const input = parseGenerativeUiInput(formDocument);
    expect(input).not.toBeNull();

    expect(
      normalizeGenerativeUiSubmission(input!, {
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "invocation-1",
        clientRequestId: "request-1",
        action: "submit",
        values: {
          topic: " 周报 ",
          days: 3,
          start: "2026-12-17",
          channel: "email",
          topics: ["life", "work"],
          notify: true,
        },
      }),
    ).toEqual({
      status: "submitted",
      fields: [
        { id: "topic", label: "主题", value: "周报" },
        { id: "days", label: "天数", value: "3" },
        { id: "start", label: "开始日期", value: "2026-12-17" },
        { id: "channel", label: "渠道", value: "邮件" },
        { id: "topics", label: "关注主题", value: "生活、工作" },
        { id: "notify", label: "通知", value: "是" },
      ],
    });
  });

  it("rejects unknown fields, invalid option ids, and out-of-range values", () => {
    const input = parseGenerativeUiInput(formDocument);
    expect(input).not.toBeNull();
    const request = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "invocation-1",
      clientRequestId: "request-1",
      action: "submit" as const,
      values: {
        topic: "周报",
        days: 8,
        start: "2026-12-17",
        channel: "email",
        topics: ["work"],
        notify: true,
        unexpected: "blocked",
      },
    };

    expect(() => normalizeGenerativeUiSubmission(input!, request)).toThrow(
      GenerativeUiValidationError,
    );
    expect(() =>
      normalizeGenerativeUiSubmission(input!, {
        ...request,
        values: {
          ...request.values,
          days: 3,
          unexpected: undefined,
          channel: "missing",
        },
      }),
    ).toThrow(GenerativeUiValidationError);
    expect(() =>
      normalizeGenerativeUiSubmission(input!, {
        ...request,
        values: {
          topic: "周报",
          days: 3,
          start: "2026-12-17",
          channel: "email",
          topics: ["work"],
          notify: true,
        },
      }),
    ).not.toThrow();
  });

  it("throws a typed validation error for invalid submissions", () => {
    const input = parseGenerativeUiInput(formDocument);
    expect(input).not.toBeNull();

    try {
      normalizeGenerativeUiSubmission(input!, {
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "invocation-1",
        clientRequestId: "request-1",
        action: "submit",
        values: {},
      });
      throw new Error("expected validation failure");
    } catch (error) {
      expect(error).toBeInstanceOf(GenerativeUiValidationError);
      expect((error as GenerativeUiValidationError).code).toBe(
        "AGENT_UI_INVALID_VALUES",
      );
    }
  });

  it("keeps model-facing defaults optional and emits no union keyword", () => {
    const schema = generativeUiInputSchema;
    expect(schema.safeParse({ ...displayDocument }).success).toBe(true);
    expect(schema.safeParse({ ...formDocument, allowSkip: undefined }).success).toBe(
      true,
    );
    expect(JSON.stringify(schema._def)).not.toContain("ZodDefault");
    expect(JSON.stringify(schema.description ?? "")).not.toContain("anyOf");
  });

  it("parses only the three supported tool result states", () => {
    expect(parseGenerativeUiToolResult({ status: "displayed" })).toEqual({
      status: "displayed",
    });
    expect(parseGenerativeUiToolResult({ status: "skipped" })).toEqual({
      status: "skipped",
    });
    expect(
      parseGenerativeUiToolResult({
        status: "submitted",
        fields: [{ id: "topic", label: "主题", value: "周报" }],
      }),
    ).toEqual({
      status: "submitted",
      fields: [{ id: "topic", label: "主题", value: "周报" }],
    });
    expect(parseGenerativeUiToolResult({ status: "failed" })).toBeNull();
  });
});
