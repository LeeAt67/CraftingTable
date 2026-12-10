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
});
