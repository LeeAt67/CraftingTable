const sensitiveKeyPattern =
  /(authorization|cookie|password|passwd|secret|api[_-]?key|credential|private[_-]?key)/i;
const usageTokenKeys = new Set([
  "inputTokens",
  "outputTokens",
  "totalTokens",
  "reasoningTokens",
  "maxTokens",
]);

function isSensitiveKey(key: string): boolean {
  if (usageTokenKeys.has(key)) {
    return false;
  }
  return (
    sensitiveKeyPattern.test(key) ||
    /(^|[_-])(access|refresh|auth|session|id)?[_-]?token$/i.test(key)
  );
}

export function redactText(input: string): string {
  return input
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, "[REDACTED_KEY]")
    .replace(
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      "[REDACTED_EMAIL]",
    )
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[REDACTED_PHONE]")
    .replace(/\+\d{8,15}\b/g, "[REDACTED_PHONE]");
}

export function redactValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactValue);
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
    };
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        isSensitiveKey(key) ? "[REDACTED]" : redactValue(item),
      ]),
    );
  }
  return value;
}
