import { useId, useState } from "react";
import { Check, CircleSlash2 } from "lucide-react";
import {
  type GenerativeUiField,
  type GenerativeUiInput,
} from "@craftingtable/agent-protocol";
import { Button } from "@/components/ui/button";
import { useAgentStore } from "@/controllers/stores/agentStore";
import type { AgentToolPart as AgentToolPartModel } from "@/models/agentContracts";
import { generativeUiResultFromPart } from "@/components/agent/generativeUi/generativeUiSubmission";

export type GenerativeUiFormAction =
  | { action: "submit"; values: Record<string, unknown> }
  | { action: "skip" };

type FormValue = string | string[] | boolean;
function initialValue(field: GenerativeUiField): FormValue {
  if (field.type === "multiselect") {
    return [];
  }
  if (field.type === "toggle") {
    return false;
  }
  return "";
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function fieldError(field: GenerativeUiField, value: FormValue): string {
  if (field.type === "toggle") {
    return "";
  }
  if (field.type === "multiselect") {
    const selected = Array.isArray(value) ? value : [];
    const min = field.minSelections ?? 0;
    const max = field.maxSelections ?? (field.options?.length ?? 0);
    if (field.required && selected.length === 0) {
      return `请选择${field.label}`;
    }
    if (selected.length < min) {
      return `${field.label}至少选择 ${min} 项`;
    }
    if (selected.length > max) {
      return `${field.label}最多选择 ${max} 项`;
    }
    return "";
  }

  const text = typeof value === "string" ? value.trim() : "";
  if (!text) {
    return field.required ? `请填写${field.label}` : "";
  }

  if (field.type === "text" || field.type === "textarea") {
    const maxLength = field.maxLength ?? (field.type === "textarea" ? 4_000 : 500);
    const minLength = field.minLength ?? 0;
    if (text.length < minLength || text.length > maxLength) {
      return `${field.label}长度不符合要求`;
    }
  } else if (field.type === "number") {
    const number = Number(text);
    if (!Number.isFinite(number)) {
      return `${field.label}必须是数字`;
    }
    if (field.min !== undefined && number < field.min) {
      return `${field.label}不能小于 ${field.min}`;
    }
    if (field.max !== undefined && number > field.max) {
      return `${field.label}不能大于 ${field.max}`;
    }
  } else if (field.type === "date" && !validDate(text)) {
    return `${field.label}必须是有效日期`;
  } else if (
    field.type === "select" &&
    !field.options?.some((option) => option.id === text)
  ) {
    return `请选择有效的${field.label}`;
  }
  return "";
}

function submittedValue(
  field: GenerativeUiField,
  result: ReturnType<typeof generativeUiResultFromPart>,
): FormValue {
  if (result?.status !== "submitted") {
    return initialValue(field);
  }
  const value = (result.fields ?? []).find(
    (item) => item.id === field.id,
  )?.value;
  if (value === undefined) {
    return initialValue(field);
  }
  if (field.type === "toggle") {
    return value === "是";
  }
  if (field.type === "multiselect") {
    return value
      .split("、")
      .map(
        (label) =>
          field.options?.find((option) => option.label === label)?.id ?? "",
      )
      .filter(Boolean);
  }
  if (field.type === "select") {
    return (
      field.options?.find((option) => option.label === value)?.id ?? value
    );
  }
  return value;
}

function FormUnavailable({
  message,
  errorMessage,
}: {
  message: string;
  errorMessage?: string;
}) {
  return (
    <div
      role={errorMessage ? "alert" : "status"}
      aria-live="polite"
      className="min-w-0 rounded-md bg-surfaceSubtle/60 px-3 py-3"
    >
      <p className="break-words text-sm leading-6 text-textSecondary">
        {message}
      </p>
      {errorMessage && (
        <p className="mt-1 break-words text-xs leading-5 text-destructive">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

export function GenerativeUiForm({
  input,
  part,
  onSubmit,
  enabled = true,
}: {
  input: GenerativeUiInput;
  part: AgentToolPartModel;
  onSubmit?: (action: GenerativeUiFormAction) => void;
  enabled?: boolean;
}) {
  const id = useId();
  const invocationId = part.content.invocationId?.trim();
  const submission = useAgentStore(
    (state) =>
      invocationId
        ? state.uiSubmissionsByInvocationId[invocationId]
        : undefined,
  );
  const fields = input.fields ?? [];
  const result = generativeUiResultFromPart(part);
  const submitted = result?.status === "submitted";
  const [values, setValues] = useState<Record<string, FormValue>>(() =>
    Object.fromEntries(
      fields.map((field) => [field.id, submittedValue(field, result)]),
    ),
  );
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  if (result?.status === "skipped") {
    return null;
  }
  if (part.status === "failed") {
    return (
      <FormUnavailable
        message="表单执行失败，无法提交。"
        errorMessage={part.content.result?.error?.message}
      />
    );
  }
  if (part.status === "cancelled") {
    return <FormUnavailable message="表单已取消，无法继续提交。" />;
  }
  if (part.status === "interrupted") {
    return <FormUnavailable message="表单已中断，无法继续提交。" />;
  }

  const hasTarget =
    enabled &&
    Boolean(onSubmit) &&
    Boolean(invocationId) &&
    Boolean(part.runId?.trim()) &&
    part.status === "streaming" &&
    !submitted;
  const isSubmitting = submission?.phase === "submitting";
  const isAccepted = submission?.phase === "accepted";
  const alreadySubmitted =
    submission?.error?.code === "AGENT_UI_ALREADY_SUBMITTED";
  const controlsDisabled = submitted || !hasTarget || isSubmitting || isAccepted;
  const errors = Object.fromEntries(
    fields.map((field) => [field.id, fieldError(field, values[field.id])]),
  );
  const valid = fields.every((field) => errors[field.id] === "");

  function setFieldValue(fieldId: string, value: FormValue) {
    setValues((current) => ({ ...current, [fieldId]: value }));
  }

  function requestValues(): Record<string, unknown> {
    const resultValues: Record<string, unknown> = {};
    for (const field of fields) {
      const value = values[field.id];
      if (field.type === "multiselect") {
        resultValues[field.id] = value;
      } else if (field.type === "toggle") {
        resultValues[field.id] = value === true;
      } else if (field.type === "number") {
        const text = typeof value === "string" ? value.trim() : "";
        if (text) {
          resultValues[field.id] = Number(text);
        }
      } else {
        const text = typeof value === "string" ? value.trim() : "";
        if (text) {
          resultValues[field.id] = text;
        }
      }
    }
    return resultValues;
  }

  function submit() {
    if (!hasTarget || !valid || isSubmitting || isAccepted) {
      return;
    }
    onSubmit?.({ action: "submit", values: requestValues() });
  }

  return (
    <form
      className="mt-3 min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="min-w-0 space-y-3">
        {fields.map((field) => {
          const controlId = `${id}-${field.id}`;
          const errorId = `${controlId}-error`;
          const value = values[field.id];
          const error = touched[field.id] ? errors[field.id] : "";
          const describedBy = error ? errorId : undefined;
          const commonProps = {
            id: controlId,
            disabled: controlsDisabled,
            "aria-label": field.label,
            "aria-describedby": describedBy,
            "aria-invalid": Boolean(error),
            onBlur: () =>
              setTouched((current) => ({
                ...current,
                [field.id]: true,
              })),
          };

          return (
            <div key={field.id} className="min-w-0">
              {field.type !== "toggle" && field.type !== "multiselect" && (
                <label
                  htmlFor={controlId}
                  className="mb-1 block break-words text-xs font-medium text-textSecondary"
                >
                  {field.label}
                  {field.required && (
                    <span aria-hidden="true" className="ml-1 text-destructive">
                      *
                    </span>
                  )}
                </label>
              )}
              {field.type === "text" && (
                <input
                  {...commonProps}
                  type="text"
                  required={field.required}
                  value={String(value)}
                  placeholder={field.placeholder}
                  minLength={field.minLength}
                  maxLength={field.maxLength ?? 500}
                  onChange={(event) =>
                    setFieldValue(field.id, event.target.value)
                  }
                  className="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
                />
              )}
              {field.type === "textarea" && (
                <textarea
                  {...commonProps}
                  required={field.required}
                  value={String(value)}
                  placeholder={field.placeholder}
                  minLength={field.minLength}
                  maxLength={field.maxLength ?? 4_000}
                  onChange={(event) =>
                    setFieldValue(field.id, event.target.value)
                  }
                  className="min-h-24 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-6 text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
                />
              )}
              {field.type === "number" && (
                <input
                  {...commonProps}
                  type="number"
                  required={field.required}
                  value={String(value)}
                  placeholder={field.placeholder}
                  min={field.min}
                  max={field.max}
                  onChange={(event) =>
                    setFieldValue(field.id, event.target.value)
                  }
                  className="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
                />
              )}
              {field.type === "date" && (
                <input
                  {...commonProps}
                  type="date"
                  required={field.required}
                  value={String(value)}
                  onChange={(event) =>
                    setFieldValue(field.id, event.target.value)
                  }
                  className="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-textPrimary outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
                />
              )}
              {field.type === "select" && (
                <select
                  {...commonProps}
                  required={field.required}
                  value={String(value)}
                  onChange={(event) =>
                    setFieldValue(field.id, event.target.value)
                  }
                  className="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-textPrimary outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">请选择</option>
                  {field.options?.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              )}
              {field.type === "multiselect" && (
                <fieldset
                  disabled={controlsDisabled}
                  aria-label={field.label}
                  aria-required={field.required === true}
                  aria-describedby={describedBy}
                  aria-invalid={Boolean(error)}
                  className="min-w-0"
                >
                  <legend className="mb-1 break-words text-xs font-medium text-textSecondary">
                    {field.label}
                    {field.required && (
                      <span
                        aria-hidden="true"
                        className="ml-1 text-destructive"
                      >
                        *
                      </span>
                    )}
                  </legend>
                  <div className="space-y-2">
                    {field.options?.map((option) => {
                      const selected = Array.isArray(value) ? value : [];
                      const checked = selected.includes(option.id);
                      return (
                        <label
                          key={option.id}
                          htmlFor={`${controlId}-${option.id}`}
                          className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-md border border-border/70 bg-background/35 px-3 py-2.5"
                        >
                          <input
                            id={`${controlId}-${option.id}`}
                            type="checkbox"
                            checked={checked}
                            disabled={controlsDisabled}
                            onBlur={commonProps.onBlur}
                            onChange={() =>
                              setFieldValue(
                                field.id,
                                checked
                                  ? selected.filter((item) => item !== option.id)
                                  : [...selected, option.id],
                              )
                            }
                            className="mt-1 size-4 shrink-0 accent-brand"
                          />
                          <span className="min-w-0 flex-1 break-words text-sm leading-5 text-textPrimary">
                            {option.label}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              {field.type === "toggle" && (
                <label
                  htmlFor={controlId}
                  className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-border/70 bg-background/35 px-3 py-2.5"
                >
                  <input
                    {...commonProps}
                    type="checkbox"
                    checked={value === true}
                    onChange={(event) =>
                      setFieldValue(field.id, event.target.checked)
                    }
                    className="size-4 shrink-0 accent-brand"
                  />
                  <span className="min-w-0 break-words text-sm text-textPrimary">
                    {field.label}
                  </span>
                </label>
              )}
              {field.description && (
                <p className="mt-1 break-words text-xs leading-5 text-textSecondary">
                  {field.description}
                </p>
              )}
              {error && (
                <p
                  id={errorId}
                  aria-live="polite"
                  className="mt-1 break-words text-xs leading-5 text-destructive"
                >
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {!submitted && (
        <div className="mt-3 min-h-5" aria-live="polite">
          {!valid && !isSubmitting && !isAccepted && (
            <p className="text-xs leading-5 text-textSecondary">
              请完成必填项后再提交。
            </p>
          )}
          {isSubmitting && (
            <p className="text-xs leading-5 text-textSecondary">
              正在发送消息…
            </p>
          )}
          {isAccepted && (
            <p className="text-xs leading-5 text-textSecondary">
              {alreadySubmitted
                ? "表单已提交，正在等待最终结果…"
                : "表单已提交，正在等待 Agent…"}
            </p>
          )}
          {!hasTarget && !isSubmitting && !isAccepted && (
            <p className="text-xs leading-5 text-destructive">
              表单状态已失效，无法提交。
            </p>
          )}
          {submission?.phase === "error" && submission.error && (
            <p
              role="alert"
              className="break-words text-xs leading-5 text-destructive"
            >
              {submission.error.message}
            </p>
          )}
        </div>
      )}

      {!submitted && (
        <div className="mt-2 flex min-w-0 flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={!hasTarget || !valid || isSubmitting || isAccepted}
            className="min-h-11 max-w-full whitespace-normal"
          >
            <Check aria-hidden="true" size={15} />
            <span className="break-words">
              {input.submitLabel?.trim() || "提交"}
            </span>
          </Button>
          {input.allowSkip !== false && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!hasTarget || isSubmitting || isAccepted}
              onClick={() => onSubmit?.({ action: "skip" })}
              className="min-h-11 max-w-full whitespace-normal"
            >
              <CircleSlash2 aria-hidden="true" size={15} />
              <span className="break-words">
                {input.skipLabel?.trim() || "跳过"}
              </span>
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
