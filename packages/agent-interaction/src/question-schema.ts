import { z } from "zod";

export const askQuestionOptionSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional(),
});

const questionFields = {
  question: z.string().trim().min(1).max(500),
  allowCustom: z.boolean().default(true),
  placeholder: z.string().trim().max(200).optional(),
};

const askQuestionObjectSchema = z
  .object({
    ...questionFields,
    type: z.enum(["text", "single_select", "multi_select"]),
    options: z.array(askQuestionOptionSchema).min(2).max(10).optional(),
    minSelections: z.number().int().min(1).optional(),
    maxSelections: z.number().int().min(1).optional(),
  })
  .superRefine((value, context) => {
    if (value.type === "text") {
      return;
    }
    if (!value.options) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "select questions require options",
      });
      return;
    }
    const ids = value.options.map((option) => option.id);
    const labels = value.options.map((option) => option.label);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "option ids must be unique",
      });
    }
    if (new Set(labels).size !== labels.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "option labels must be unique",
      });
    }
    if (value.type === "multi_select") {
      const optionCount = value.options.length;
      const min = value.minSelections ?? 1;
      const max = value.maxSelections ?? optionCount;
      if (min > max || max > optionCount) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["minSelections"],
          message: "invalid selection bounds",
        });
      }
    }
  });

export const askQuestionInputSchema = z.preprocess((input) => {
  if (
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    (input as { type?: unknown }).type === "text"
  ) {
    const {
      options: _options,
      minSelections: _minSelections,
      maxSelections: _maxSelections,
      ...textQuestion
    } = input as Record<string, unknown>;
    return textQuestion;
  }
  return input;
}, askQuestionObjectSchema);

export const answerQuestionRequestSchema = z
  .object({
    sessionId: z.string().min(1),
    runId: z.string().min(1),
    invocationId: z.string().min(1),
    clientRequestId: z.string().min(1),
    action: z.enum(["answer", "skip"]),
    answer: z
      .object({
        selectedOptionIds: z.array(z.string()).max(10),
        text: z.string().trim().max(4_000).optional(),
      })
      .optional(),
  })
  .superRefine((value, context) => {
    if (value.action === "answer" && !value.answer) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["answer"],
        message: "answer is required",
      });
    }
  });

export type AskQuestionInput = z.infer<typeof askQuestionInputSchema>;
export type AnswerQuestionRequest = z.infer<
  typeof answerQuestionRequestSchema
>;
export type AskQuestionResult =
  | {
      status: "answered";
      answer: {
        selectedOptionIds: string[];
        selectedOptions: Array<{ id: string; label: string }>;
        text?: string;
      };
    }
  | { status: "skipped" };

export class QuestionAnswerValidationError extends Error {}

export function normalizeQuestionAnswer(
  question: AskQuestionInput,
  request: AnswerQuestionRequest,
): AskQuestionResult {
  if (request.action === "skip") {
    return { status: "skipped" };
  }
  const answer = request.answer!;
  const ids = answer.selectedOptionIds;
  const text = answer.text?.trim() || undefined;
  if (new Set(ids).size !== ids.length) {
    throw new QuestionAnswerValidationError("选项不能重复");
  }
  if (question.type === "text") {
    if (ids.length > 0 || !text || text.length > 4_000) {
      throw new QuestionAnswerValidationError("文本答案无效");
    }
    return {
      status: "answered",
      answer: { selectedOptionIds: [], selectedOptions: [], text },
    };
  }
  const options = question.options ?? [];
  const selectedOptions = ids.map((id) => options.find((item) => item.id === id));
  if (selectedOptions.some((option) => option === undefined)) {
    throw new QuestionAnswerValidationError("选项不存在");
  }
  if (question.type === "single_select" && ids.length !== 1) {
    throw new QuestionAnswerValidationError("单选必须选择一个选项");
  }
  if (question.type === "multi_select") {
    const min = question.minSelections ?? 1;
    const max = question.maxSelections ?? options.length;
    if (ids.length < min || ids.length > max) {
      throw new QuestionAnswerValidationError("选择数量超出限制");
    }
  }
  if (text && question.allowCustom === false) {
    throw new QuestionAnswerValidationError("当前问题不允许自定义答案");
  }
  return {
    status: "answered",
    answer: {
      selectedOptionIds: ids,
      selectedOptions: selectedOptions as Array<{ id: string; label: string }>,
      ...(text ? { text } : {}),
    },
  };
}
