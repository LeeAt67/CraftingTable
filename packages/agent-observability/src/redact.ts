const DEFAULT_MAX_BYTES = 16 * 1024;
const REDACTED = "[REDACTED]";
const CIRCULAR = "[Circular]";
const TRUNCATED = "[truncated]";
const textEncoder = new TextEncoder();

const sensitiveKeys = new Set([
  "authorization",
  "cookie",
  "cookies",
  "password",
  "passwd",
  "secret",
  "credential",
  "credentials",
  "proxyauthorization",
  "setcookie",
]);

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizedKey(key);
  return (
    sensitiveKeys.has(normalized) ||
    normalized.endsWith("password") ||
    normalized.endsWith("secret") ||
    normalized.endsWith("token") ||
    normalized.endsWith("apikey") ||
    normalized.endsWith("credential") ||
    normalized.endsWith("credentials")
  );
}

function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = textEncoder.encode(value);
  if (bytes.byteLength <= maxBytes) {
    return value;
  }

  const suffixBytes = textEncoder.encode(TRUNCATED);
  if (suffixBytes.byteLength >= maxBytes) {
    return new TextDecoder().decode(suffixBytes.subarray(0, maxBytes));
  }

  let end = maxBytes - suffixBytes.byteLength;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  while (end > 0) {
    try {
      return decoder.decode(bytes.subarray(0, end)) + TRUNCATED;
    } catch {
      end -= 1;
    }
  }
  return TRUNCATED;
}

function redactValue(
  value: unknown,
  maxBytes: number,
  ancestors: WeakSet<object>,
): unknown {
  if (typeof value === "string") {
    return truncateUtf8(value, maxBytes);
  }
  if (
    value === null ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "undefined") {
    return undefined;
  }
  if (typeof value !== "object") {
    return String(value);
  }
  if (ancestors.has(value)) {
    return CIRCULAR;
  }

  ancestors.add(value);
  try {
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (Array.isArray(value)) {
      return value.map((entry) => redactValue(entry, maxBytes, ancestors));
    }

    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = isSensitiveKey(key)
        ? REDACTED
        : redactValue(entry, maxBytes, ancestors);
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

export function redactTraceValue(
  value: unknown,
  maxBytes = DEFAULT_MAX_BYTES,
): unknown {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("maxBytes must be a non-negative safe integer");
  }
  return redactValue(value, maxBytes, new WeakSet<object>());
}

