import { z } from "zod";
import type { AgentToolResult } from "@/models/agentContracts";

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

export const agentQuestionInputSchema = z
  .discriminatedUnion("type", [
    z.object({
      ...questionFields,
      type: z.literal("text"),
    }),
    z.object({
      ...questionFields,
      type: z.literal("single_select"),
      options: z.array(askQuestionOptionSchema).min(2).max(10),
      minSelections: z.number().int().min(1).optional(),
      maxSelections: z.number().int().min(1).optional(),
    }),
    z.object({
      ...questionFields,
      type: z.literal("multi_select"),
      options: z.array(askQuestionOptionSchema).min(2).max(10),
      minSelections: z.number().int().min(1).optional(),
      maxSelections: z.number().int().min(1).optional(),
    }),
  ])
  .superRefine((value, context) => {
    if (value.type === "text") {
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

export type AgentQuestionInput = z.infer<typeof agentQuestionInputSchema>;

export type AgentQuestionRequestAnswer = {
  selectedOptionIds: string[];
  text?: string;
};

export type AnswerAgentQuestionRequest = {
  sessionId: string;
  runId: string;
  invocationId: string;
  clientRequestId: string;
  action: "answer" | "skip";
  answer?: AgentQuestionRequestAnswer;
};

const agentQuestionAnswerSchema = z.object({
  selectedOptionIds: z.array(z.string()).max(10),
  selectedOptions: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        label: z.string().min(1).max(120),
      }),
    )
    .max(10),
  text: z.string().min(1).max(4_000).optional(),
});

export type AgentQuestionAnswer = z.infer<typeof agentQuestionAnswerSchema>;

export const agentQuestionResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("answered"),
    answer: agentQuestionAnswerSchema,
  }),
  z.object({
    status: z.literal("skipped"),
  }),
]);

export type AgentQuestionResult = z.infer<typeof agentQuestionResultSchema>;

export function askQuestionInput(value: unknown): AgentQuestionInput | null {
  const parsed = agentQuestionInputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function askQuestionResult(
  result: AgentToolResult | null,
): AgentQuestionResult | null {
  const value = result?.content?.find((block) => block.type === "json")?.json;
  const parsed = agentQuestionResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
