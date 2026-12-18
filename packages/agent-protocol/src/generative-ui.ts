import { z } from "zod";

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const shortTextSchema = z.string().trim().min(1).max(120);
const descriptionSchema = z.string().trim().max(300).optional();

const metricSchema = z
  .object({
    id: idSchema,
    label: z.string().trim().min(1).max(80),
    value: z.string().trim().min(1).max(80),
    delta: z.string().trim().max(80).optional(),
  })
  .strict();

const listItemSchema = z
  .object({
    id: idSchema,
    label: z.string().trim().min(1).max(160),
    description: descriptionSchema,
    value: z.string().trim().max(160).optional(),
  })
  .strict();

const chartPointSchema = z
  .object({
    id: idSchema,
    label: z.string().trim().min(1).max(120),
    value: z.number().finite().nonnegative(),
  })
  .strict();

const quizOptionSchema = z
  .object({
    id: idSchema,
    label: z.string().trim().min(1).max(300),
    description: descriptionSchema,
    isCorrect: z.boolean().optional(),
  })
  .strict();

const fieldOptionSchema = z
  .object({
    id: idSchema,
    label: z.string().trim().min(1).max(160),
    description: descriptionSchema,
  })
  .strict();

const tabViewSchema = z
  .object({
    id: idSchema,
    label: shortTextSchema,
    title: shortTextSchema.optional(),
    text: z.string().trim().max(4_000).optional(),
    caption: z.string().trim().max(500).optional(),
    metrics: z.array(metricSchema).min(1).max(4).optional(),
    items: z.array(listItemSchema).min(1).max(8).optional(),
    points: z.array(chartPointSchema).min(2).max(8).optional(),
  })
  .strict()
  .superRefine((view, context) => {
    if (
      !view.text?.trim() &&
      !view.metrics &&
      !view.items &&
      !view.points
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["id"],
        message: "tab views require text, metrics, items, or points",
      });
    }

    assertUniqueIds(view.metrics, context, ["metrics"]);
    assertUniqueIds(view.items, context, ["items"]);
    assertUniqueIds(view.points, context, ["points"]);
  })
  .describe(
    "A complete local tabs view. Each tabs view supports only text, metrics, items, or points; put quiz blocks and their options outside tabs.",
  );

const blockCandidateSchema = z
  .object({
    kind: z.enum([
      "text",
      "metric",
      "list",
      "comparison",
      "bar_chart",
      "quiz",
      "tabs",
    ]),
    id: idSchema,
    title: shortTextSchema.optional(),
    text: z
      .string()
      .trim()
      .max(4_000)
      .optional()
      .describe("Allowed only for text blocks and tabs views."),
    caption: z.string().trim().max(500).optional(),
    metrics: z
      .array(metricSchema)
      .max(4)
      .optional()
      .describe("Allowed only for metric blocks and tabs views."),
    items: z
      .array(listItemSchema)
      .max(8)
      .optional()
      .describe(
        "List and comparison blocks use items only. Tabs views may also use items.",
      ),
    points: z
      .array(chartPointSchema)
      .max(8)
      .optional()
      .describe("Allowed only for bar_chart blocks and tabs views."),
    options: z
      .array(quizOptionSchema)
      .max(6)
      .optional()
      .describe(
        "Quiz options are allowed only on quiz blocks, never inside tabs views.",
      ),
    views: z
      .array(tabViewSchema)
      .min(2)
      .max(8)
      .optional()
      .describe("Allowed only for tabs blocks."),
  })
  .strict()
  .superRefine((block, context) => {
    const allowedKeys: Record<
      GenerativeUiBlock["kind"],
      ReadonlySet<keyof typeof block>
    > = {
      text: new Set(["kind", "id", "title", "text", "caption"]),
      metric: new Set(["kind", "id", "title", "metrics", "caption"]),
      list: new Set(["kind", "id", "title", "items", "caption"]),
      comparison: new Set(["kind", "id", "title", "items", "caption"]),
      bar_chart: new Set(["kind", "id", "title", "points", "caption"]),
      quiz: new Set(["kind", "id", "title", "text", "options", "caption"]),
      tabs: new Set(["kind", "id", "title", "views", "caption"]),
    };
    for (const key of Object.keys(block) as Array<keyof typeof block>) {
      if (!allowedKeys[block.kind].has(key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is not supported for ${block.kind} blocks`,
        });
      }
    }

    if (block.kind === "text" && !block.text?.trim()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["text"],
        message: "text blocks require text",
      });
    }
    if (
      block.kind === "metric" &&
      (!block.metrics || block.metrics.length < 1)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["metrics"],
        message: "metric blocks require 1 to 4 metrics",
      });
    }
    if (
      (block.kind === "list" || block.kind === "comparison") &&
      (!block.items || block.items.length < 1)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: `${block.kind} blocks require 1 to 8 items`,
      });
    }
    if (
      block.kind === "bar_chart" &&
      (!block.points || block.points.length < 2)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["points"],
        message: "bar chart blocks require 2 to 8 points",
      });
    }
    if (block.kind === "quiz") {
      if (!block.options || block.options.length < 2) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: "quiz blocks require 2 to 6 options",
        });
      } else if (
        block.options.filter((option) => option.isCorrect === true).length !== 1
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: "quiz blocks require exactly one correct option",
        });
      }
    }
    if (block.kind === "tabs" && (!block.views || block.views.length < 2)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["views"],
        message: "tabs blocks require 2 to 8 views",
      });
    }

    assertUniqueIds(block.metrics, context, ["metrics"]);
    assertUniqueIds(block.items, context, ["items"]);
    assertUniqueIds(block.points, context, ["points"]);
    assertUniqueIds(block.options, context, ["options"]);
    assertUniqueIds(block.views, context, ["views"]);
  })
  .describe(
    "Use only the matching content property. Text blocks use text. Metric blocks use metrics. List blocks use items. Comparison blocks use items only. Bar_chart blocks use points. Quiz blocks use options and require exactly one option with isCorrect=true. Tabs blocks use views. Never place options inside a tabs view.",
  );

const fieldCandidateSchema = z
  .object({
    type: z.enum([
      "text",
      "textarea",
      "number",
      "date",
      "select",
      "multiselect",
      "toggle",
    ]),
    id: idSchema,
    label: z.string().trim().min(1).max(160),
    description: descriptionSchema,
    placeholder: z.string().trim().max(200).optional(),
    required: z.boolean().optional(),
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().positive().optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    minSelections: z.number().int().nonnegative().optional(),
    maxSelections: z.number().int().positive().optional(),
    options: z.array(fieldOptionSchema).min(2).max(10).optional(),
  })
  .strict()
  .superRefine((field, context) => {
    const stringField = field.type === "text" || field.type === "textarea";
    const numberField = field.type === "number";
    const choiceField =
      field.type === "select" || field.type === "multiselect";
    const irrelevantKeys: Array<keyof typeof field> = [];
    if (!stringField) {
      irrelevantKeys.push("minLength", "maxLength");
    }
    if (!numberField) {
      irrelevantKeys.push("min", "max");
    }
    if (field.type !== "multiselect") {
      irrelevantKeys.push("minSelections", "maxSelections");
    }
    if (!choiceField) {
      irrelevantKeys.push("options");
    }
    for (const key of irrelevantKeys) {
      if (field[key] !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is not supported for ${field.type} fields`,
        });
      }
    }

    if (choiceField && (!field.options || field.options.length < 2)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: `${field.type} fields require 2 to 10 options`,
      });
    }
    assertUniqueIds(field.options, context, ["options"]);

    if (
      field.minLength !== undefined &&
      field.maxLength !== undefined &&
      field.minLength > field.maxLength
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["minLength"],
        message: "minLength cannot exceed maxLength",
      });
    }
    if (
      field.min !== undefined &&
      field.max !== undefined &&
      field.min > field.max
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["min"],
        message: "min cannot exceed max",
      });
    }
    if (field.maxSelections !== undefined) {
      const optionCount = field.options?.length ?? 0;
      const minSelections = field.minSelections ?? 0;
      if (
        minSelections > field.maxSelections ||
        field.maxSelections > optionCount
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["minSelections"],
          message: "invalid multiselect bounds",
        });
      }
    }
  });

const actionCandidateSchema = z
  .object({
    kind: z.literal("send_prompt"),
    id: idSchema,
    label: z.string().trim().min(1).max(40),
    prompt: z.string().trim().min(1).max(4_000),
    style: z.enum(["primary", "secondary"]).optional(),
  })
  .strict();

export const generativeUiInputSchema = z
  .object({
    version: z.literal("1"),
    mode: z
      .enum(["display", "form"])
      .describe(
        "display renders blocks and may include actions; form collects fields for the Agent.",
      ),
    title: shortTextSchema,
    description: z.string().trim().max(2_000).optional(),
    blocks: z
      .array(blockCandidateSchema)
      .min(1)
      .max(12)
      .optional()
      .describe(
        "Required in display mode. form mode must omit blocks and actions.",
      ),
    fields: z
      .array(fieldCandidateSchema)
      .min(1)
      .max(12)
      .optional()
      .describe("Required in form mode; omit fields in display mode."),
    actions: z
      .array(actionCandidateSchema)
      .max(4)
      .optional()
      .describe(
        "Allowed only in display mode. form mode must omit blocks and actions.",
      ),
    submitLabel: z.string().trim().min(1).max(40).optional(),
    skipLabel: z.string().trim().min(1).max(40).optional(),
    allowSkip: z.boolean().optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.mode === "display") {
      if (!input.blocks || input.blocks.length < 1) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["blocks"],
          message: "display mode requires 1 to 12 blocks",
        });
      }
      if (input.fields !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fields"],
          message: "display mode cannot include fields",
        });
      }
      if (
        input.submitLabel !== undefined ||
        input.skipLabel !== undefined ||
        input.allowSkip !== undefined
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["mode"],
          message: "display mode cannot include form settings",
        });
      }
    } else {
      if (!input.fields || input.fields.length < 1) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fields"],
          message: "form mode requires 1 to 12 fields",
        });
      }
      if (input.blocks !== undefined || input.actions !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["mode"],
          message: "form mode cannot include blocks or actions",
        });
      }
    }

    assertUniqueIds(input.blocks, context, ["blocks"]);
    assertUniqueIds(input.fields, context, ["fields"]);
    assertUniqueIds(input.actions, context, ["actions"]);
  });

export const generativeUiSubmissionRequestSchema = z
  .object({
    sessionId: z.string().min(1),
    runId: z.string().min(1),
    invocationId: z.string().min(1),
    clientRequestId: z.string().min(1),
    action: z.enum(["submit", "skip"]),
    values: z.record(z.unknown()).optional(),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.action === "submit" && request.values === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["values"],
        message: "values are required when submitting",
      });
    }
  });

const normalizedFieldSchema = z
  .object({
    id: idSchema,
    label: z.string().trim().min(1).max(160),
    value: z.string().max(4_000),
  })
  .strict();

export const generativeUiToolResultSchema = z
  .object({
    status: z.enum(["displayed", "submitted", "skipped"]),
    fields: z.array(normalizedFieldSchema).max(12).optional(),
  })
  .strict()
  .superRefine((result, context) => {
    if (result.status === "submitted" && result.fields === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fields"],
        message: "submitted results require fields",
      });
    }
    if (result.status !== "submitted" && result.fields !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fields"],
        message: `${result.status} results cannot include fields`,
      });
    }
    assertUniqueIds(result.fields, context, ["fields"]);
  });

export type GenerativeUiMetric = z.infer<typeof metricSchema>;
export type GenerativeUiListItem = z.infer<typeof listItemSchema>;
export type GenerativeUiChartPoint = z.infer<typeof chartPointSchema>;
export type GenerativeUiQuizOption = z.infer<typeof quizOptionSchema>;
export type GenerativeUiFieldOption = z.infer<typeof fieldOptionSchema>;
export type GenerativeUiBlock = z.infer<typeof blockCandidateSchema>;
export type GenerativeUiField = z.infer<typeof fieldCandidateSchema>;
export type GenerativeUiAction = z.infer<typeof actionCandidateSchema>;
export type GenerativeUiInput = z.infer<typeof generativeUiInputSchema>;
export type GenerativeUiSubmissionRequest = z.infer<
  typeof generativeUiSubmissionRequestSchema
>;
export type GenerativeUiNormalizedField = z.infer<
  typeof normalizedFieldSchema
>;
export type GenerativeUiToolResult = z.infer<
  typeof generativeUiToolResultSchema
>;

export class GenerativeUiValidationError extends Error {
  readonly code = "AGENT_UI_INVALID_VALUES" as const;

  constructor(message: string) {
    super(message);
    this.name = "GenerativeUiValidationError";
  }
}

function assertUniqueIds(
  values: ReadonlyArray<{ id: string }> | undefined,
  context: z.RefinementCtx,
  path: Array<string | number>,
): void {
  if (!values) {
    return;
  }
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (seen.has(value.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, index, "id"],
        message: "ids must be unique",
      });
    }
    seen.add(value.id);
  });
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function normalizedNumber(value: number): string {
  return Object.is(value, -0) ? "0" : String(value);
}

function normalizeFieldValue(
  field: GenerativeUiField,
  rawValue: unknown,
): string | undefined {
  const required = field.required === true;
  const emptyRequiredValue = () => {
    throw new GenerativeUiValidationError(`${field.label}为必填项`);
  };

  if (field.type === "toggle") {
    if (rawValue === undefined || rawValue === null) {
      if (required) {
        emptyRequiredValue();
      }
      return undefined;
    }
    if (typeof rawValue !== "boolean") {
      throw new GenerativeUiValidationError(`${field.label}必须是布尔值`);
    }
    return rawValue ? "是" : "否";
  }

  if (field.type === "number") {
    if (rawValue === undefined || rawValue === null || rawValue === "") {
      if (required) {
        emptyRequiredValue();
      }
      return undefined;
    }
    if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
      throw new GenerativeUiValidationError(`${field.label}必须是数字`);
    }
    if (field.min !== undefined && rawValue < field.min) {
      throw new GenerativeUiValidationError(`${field.label}小于最小值`);
    }
    if (field.max !== undefined && rawValue > field.max) {
      throw new GenerativeUiValidationError(`${field.label}大于最大值`);
    }
    return normalizedNumber(rawValue);
  }

  if (field.type === "date") {
    if (rawValue === undefined || rawValue === null || rawValue === "") {
      if (required) {
        emptyRequiredValue();
      }
      return undefined;
    }
    if (typeof rawValue !== "string" || !isIsoDate(rawValue)) {
      throw new GenerativeUiValidationError(`${field.label}必须是有效日期`);
    }
    return rawValue;
  }

  if (field.type === "select") {
    if (rawValue === undefined || rawValue === null || rawValue === "") {
      if (required) {
        emptyRequiredValue();
      }
      return undefined;
    }
    if (typeof rawValue !== "string") {
      throw new GenerativeUiValidationError(`${field.label}选项无效`);
    }
    const option = field.options?.find((candidate) => candidate.id === rawValue);
    if (!option) {
      throw new GenerativeUiValidationError(`${field.label}选项不存在`);
    }
    return option.label;
  }

  if (field.type === "multiselect") {
    if (rawValue === undefined || rawValue === null) {
      if (required) {
        emptyRequiredValue();
      }
      return undefined;
    }
    if (
      !Array.isArray(rawValue) ||
      rawValue.some((value) => typeof value !== "string")
    ) {
      throw new GenerativeUiValidationError(`${field.label}选项无效`);
    }
    const ids = rawValue as string[];
    if (new Set(ids).size !== ids.length) {
      throw new GenerativeUiValidationError(`${field.label}选项不能重复`);
    }
    const options = field.options ?? [];
    if (ids.some((id) => !options.some((option) => option.id === id))) {
      throw new GenerativeUiValidationError(`${field.label}选项不存在`);
    }
    const min = field.minSelections ?? 0;
    const max = field.maxSelections ?? options.length;
    if (ids.length < min || ids.length > max) {
      throw new GenerativeUiValidationError(`${field.label}选择数量超出限制`);
    }
    if (ids.length === 0) {
      if (required) {
        emptyRequiredValue();
      }
      return undefined;
    }
    return ids
      .map((id) => options.find((option) => option.id === id)?.label)
      .join("、");
  }

  if (rawValue === undefined || rawValue === null) {
    if (required) {
      emptyRequiredValue();
    }
    return undefined;
  }
  if (typeof rawValue !== "string") {
    throw new GenerativeUiValidationError(`${field.label}必须是文本`);
  }
  const value = rawValue.trim();
  if (!value) {
    if (required) {
      emptyRequiredValue();
    }
    return undefined;
  }
  const defaultMax = field.type === "textarea" ? 4_000 : 500;
  const maxLength = field.maxLength ?? defaultMax;
  const minLength = field.minLength ?? 0;
  if (value.length < minLength || value.length > maxLength) {
    throw new GenerativeUiValidationError(`${field.label}长度超出限制`);
  }
  return value;
}

export function parseGenerativeUiInput(
  value: unknown,
): GenerativeUiInput | null {
  const result = generativeUiInputSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function parseGenerativeUiToolResult(
  value: unknown,
): GenerativeUiToolResult | null {
  const result = generativeUiToolResultSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function normalizeGenerativeUiSubmission(
  input: GenerativeUiInput,
  request: GenerativeUiSubmissionRequest,
): GenerativeUiToolResult {
  const parsedRequest = generativeUiSubmissionRequestSchema.safeParse(request);
  if (!parsedRequest.success) {
    throw new GenerativeUiValidationError("表单提交请求无效");
  }
  const parsed = parsedRequest.data;
  if (input.mode !== "form") {
    throw new GenerativeUiValidationError("当前 UI 不是表单");
  }
  if (parsed.action === "skip") {
    if (input.allowSkip === false) {
      throw new GenerativeUiValidationError("当前表单不允许跳过");
    }
    return { status: "skipped" };
  }

  const values = parsed.values ?? {};
  const fields = input.fields ?? [];
  const fieldIds = new Set(fields.map((field) => field.id));
  if (Object.keys(values).some((id) => !fieldIds.has(id))) {
    throw new GenerativeUiValidationError("提交包含未知字段");
  }

  const normalizedFields: GenerativeUiNormalizedField[] = [];
  for (const field of fields) {
    const normalized = normalizeFieldValue(field, values[field.id]);
    if (normalized !== undefined) {
      normalizedFields.push({
        id: field.id,
        label: field.label,
        value: normalized,
      });
    }
  }
  return { status: "submitted", fields: normalizedFields };
}
