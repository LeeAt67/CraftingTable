import { describe, expect, it } from "vitest";
import {
  QuestionAnswerValidationError,
  answerQuestionRequestSchema,
  askQuestionInputSchema,
  normalizeQuestionAnswer,
} from "./schema";

const single = askQuestionInputSchema.parse({
  question: "选择发布方式",
  type: "single_select",
  options: [
    { id: "now", label: "立即发布" },
    { id: "later", label: "稍后发布" },
  ],
});

function answerRequest(
  answer: { selectedOptionIds: string[]; text?: string } | undefined,
  action: "answer" | "skip" = "answer",
) {
  return answerQuestionRequestSchema.parse({
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    clientRequestId: "request-1",
    action,
    answer,
  });
}

describe("ask question schema", () => {
  it("rejects provider values encoded as strings", () => {
    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
        allowCustom: "true",
        options: "[{\"id\":\"first\",\"label\":\"第一项\"}]",
      }),
    ).toThrow();
  });

  it("requires at least two unique options for select questions", () => {
    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
      }),
    ).toThrow();

    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
        options: [{ id: "only", label: "唯一" }],
      }),
    ).toThrow();
  });

  it("rejects duplicate option ids and labels", () => {
    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
        options: [
          { id: "same", label: "第一项" },
          { id: "same", label: "第二项" },
        ],
      }),
    ).toThrow();

    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
        options: [
          { id: "first", label: "相同" },
          { id: "second", label: "相同" },
        ],
      }),
    ).toThrow();
  });

  it("requires an answer payload when answering", () => {
    expect(() =>
      answerQuestionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "request-1",
        action: "answer",
      }),
    ).toThrow();
  });

  it("normalizes a valid custom answer against server labels", () => {
    const request = answerRequest({
      selectedOptionIds: ["now"],
      text: "  今天 18:00  ",
    });

    expect(normalizeQuestionAnswer(single, request)).toEqual({
      status: "answered",
      answer: {
        selectedOptionIds: ["now"],
        selectedOptions: [{ id: "now", label: "立即发布" }],
        text: "今天 18:00",
      },
    });
  });

  it("rejects unknown or duplicate option ids", () => {
    expect(() =>
      normalizeQuestionAnswer(
        single,
        answerRequest({ selectedOptionIds: ["now", "now"] }),
      ),
    ).toThrow(QuestionAnswerValidationError);

    expect(() =>
      normalizeQuestionAnswer(
        single,
        answerRequest({ selectedOptionIds: ["missing"] }),
      ),
    ).toThrow(QuestionAnswerValidationError);
  });
});

describe("answer normalization boundaries", () => {
  it("validates question text at the 1, 500, and 501 character boundaries", () => {
    const cases = [
      { length: 1, accepted: true },
      { length: 500, accepted: true },
      { length: 501, accepted: false },
    ];

    for (const { length, accepted } of cases) {
      const parse = () =>
        askQuestionInputSchema.parse({
          question: "q".repeat(length),
          type: "text",
        });

      if (accepted) {
        expect(parse).not.toThrow();
      } else {
        expect(parse).toThrow();
      }
    }
  });

  it("validates option contract boundaries", () => {
    const parseWithOption = (option: Record<string, string>) =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
        options: [option, { id: "second", label: "第二项" }],
      });
    const cases = [
      { field: "id", value: "a".repeat(64), accepted: true },
      { field: "id", value: "a".repeat(65), accepted: false },
      { field: "id", value: "invalid id", accepted: false },
      { field: "label", value: "a".repeat(120), accepted: true },
      { field: "label", value: "a".repeat(121), accepted: false },
      { field: "description", value: "a".repeat(300), accepted: true },
      { field: "description", value: "a".repeat(301), accepted: false },
    ];

    for (const { field, value, accepted } of cases) {
      const parse = () =>
        parseWithOption({ id: "first", label: "第一项", [field]: value });

      if (accepted) {
        expect(parse).not.toThrow();
      } else {
        expect(parse).toThrow();
      }
    }
  });

  it("validates placeholder and option count boundaries", () => {
    const parsePlaceholder = (length: number) =>
      askQuestionInputSchema.parse({
        question: "补充说明",
        type: "text",
        placeholder: "p".repeat(length),
      });

    expect(() => parsePlaceholder(200)).not.toThrow();
    expect(() => parsePlaceholder(201)).toThrow();

    for (const { count, accepted } of [
      { count: 2, accepted: true },
      { count: 10, accepted: true },
      { count: 11, accepted: false },
    ]) {
      const parse = () =>
        askQuestionInputSchema.parse({
          question: "选择",
          type: "single_select",
          options: Array.from({ length: count }, (_, index) => ({
            id: `option-${index}`,
            label: `选项 ${index}`,
          })),
        });

      if (accepted) {
        expect(parse).not.toThrow();
      } else {
        expect(parse).toThrow();
      }
    }
  });

  it("ignores options and selection bounds for text questions", () => {
    const question = askQuestionInputSchema.parse({
      question: "补充说明",
      type: "text",
      options: [{ id: "only", label: "唯一" }],
      minSelections: 0,
      maxSelections: 0,
    });

    expect(question).toMatchObject({ type: "text" });
    expect(question).not.toHaveProperty("options");
    expect(question).not.toHaveProperty("minSelections");
    expect(question).not.toHaveProperty("maxSelections");
  });

  it("accepts text answers from 1 through 4000 characters", () => {
    const question = askQuestionInputSchema.parse({
      question: "补充说明",
      type: "text",
    });

    expect(
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: [], text: "a" }),
      ),
    ).toEqual({
      status: "answered",
      answer: { selectedOptionIds: [], selectedOptions: [], text: "a" },
    });
    expect(
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: [], text: "a".repeat(4_000) }),
      ),
    ).toEqual({
      status: "answered",
      answer: {
        selectedOptionIds: [],
        selectedOptions: [],
        text: "a".repeat(4_000),
      },
    });
  });

  it("rejects empty and overlong text answers", () => {
    const question = askQuestionInputSchema.parse({
      question: "补充说明",
      type: "text",
    });

    expect(() =>
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: [], text: "   " }),
      ),
    ).toThrow(QuestionAnswerValidationError);
    expect(() =>
      answerQuestionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "request-1",
        action: "answer",
        answer: { selectedOptionIds: [], text: "a".repeat(4_001) },
      }),
    ).toThrow();
  });

  it("trims answer text before enforcing its length boundary", () => {
    const question = askQuestionInputSchema.parse({
      question: "补充说明",
      type: "text",
    });
    const padded = "  " + "a".repeat(3_999) + "  ";
    const request = answerQuestionRequestSchema.parse({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      clientRequestId: "request-1",
      action: "answer",
      answer: { selectedOptionIds: [], text: padded },
    });

    expect(request.answer?.text).toBe("a".repeat(3_999));
    expect(() => normalizeQuestionAnswer(question, request)).not.toThrow();
    expect(() =>
      answerQuestionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "request-1",
        action: "answer",
        answer: {
          selectedOptionIds: [],
          text: "  " + "a".repeat(4_001) + "  ",
        },
      }),
    ).toThrow();
  });

  it("enforces multi-select minimum and maximum selections", () => {
    const question = askQuestionInputSchema.parse({
      question: "选择发布渠道",
      type: "multi_select",
      minSelections: 2,
      maxSelections: 2,
      options: [
        { id: "web", label: "网页" },
        { id: "app", label: "应用" },
        { id: "email", label: "邮件" },
      ],
    });

    expect(() =>
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: ["web"] }),
      ),
    ).toThrow(QuestionAnswerValidationError);
    expect(() =>
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: ["web", "app", "email"] }),
      ),
    ).toThrow(QuestionAnswerValidationError);
  });

  it("uses multi-select default bounds", () => {
    const question = askQuestionInputSchema.parse({
      question: "选择发布渠道",
      type: "multi_select",
      options: [
        { id: "web", label: "网页" },
        { id: "app", label: "应用" },
      ],
    });

    expect(
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: ["web"] }),
      ).status,
    ).toBe("answered");
    expect(
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: ["web", "app"] }),
      ).status,
    ).toBe("answered");
  });

  it("rejects invalid multi-select bounds", () => {
    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择发布渠道",
        type: "multi_select",
        minSelections: 3,
        maxSelections: 2,
        options: [
          { id: "web", label: "网页" },
          { id: "app", label: "应用" },
        ],
      }),
    ).toThrow();

    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择发布渠道",
        type: "multi_select",
        minSelections: 0,
        options: [
          { id: "web", label: "网页" },
          { id: "app", label: "应用" },
        ],
      }),
    ).toThrow();

    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择发布渠道",
        type: "multi_select",
        maxSelections: 3,
        options: [
          { id: "web", label: "网页" },
          { id: "app", label: "应用" },
        ],
      }),
    ).toThrow();
  });

  it("requires exactly one single-select option", () => {
    expect(() =>
      normalizeQuestionAnswer(
        single,
        answerRequest({ selectedOptionIds: [] }),
      ),
    ).toThrow(QuestionAnswerValidationError);
    expect(() =>
      normalizeQuestionAnswer(
        single,
        answerRequest({ selectedOptionIds: ["now", "later"] }),
      ),
    ).toThrow(QuestionAnswerValidationError);
  });

  it("rejects custom text when allowCustom is false", () => {
    const question = askQuestionInputSchema.parse({
      question: "选择发布方式",
      type: "single_select",
      allowCustom: false,
      options: [
        { id: "now", label: "立即发布" },
        { id: "later", label: "稍后发布" },
      ],
    });

    expect(() =>
      normalizeQuestionAnswer(
        question,
        answerRequest({ selectedOptionIds: ["now"], text: "今天 18:00" }),
      ),
    ).toThrow(QuestionAnswerValidationError);
  });

  it("returns a skipped result", () => {
    expect(
      normalizeQuestionAnswer(single, answerRequest(undefined, "skip")),
    ).toEqual({ status: "skipped" });
  });

  it("preserves non-empty correlation identifiers", () => {
    const long = (prefix: string) => prefix + "x".repeat(201);
    const request = answerQuestionRequestSchema.parse({
      sessionId: " " + long("session") + " ",
      runId: long("run"),
      invocationId: long("invocation"),
      clientRequestId: long("request"),
      action: "skip",
    });

    expect(request.sessionId).toBe(" " + long("session") + " ");
    expect(request.runId).toBe(long("run"));
    expect(request.invocationId).toBe(long("invocation"));
    expect(request.clientRequestId).toBe(long("request"));
  });

  it.each([
    "sessionId",
    "runId",
    "invocationId",
    "clientRequestId",
  ] as const)("rejects an empty %s", (field) => {
    expect(() =>
      answerQuestionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "request-1",
        action: "skip",
        [field]: "",
      }),
    ).toThrow();
  });
});
