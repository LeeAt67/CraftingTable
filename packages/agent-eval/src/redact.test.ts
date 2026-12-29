// @vitest-environment node

import { describe, expect, it } from "vitest";
import { redactText, redactValue } from "./redact";

describe("eval redaction", () => {
  it("redacts credentials, bearer tokens, emails and phone numbers", () => {
    const text = redactText(
      "Authorization: Bearer abc123 email test@example.com phone 13800138000 key sk-secret123",
    );
    expect(text).not.toContain("abc123");
    expect(text).not.toContain("test@example.com");
    expect(text).not.toContain("13800138000");
    expect(text).not.toContain("sk-secret123");
  });

  it("redacts sensitive keys recursively without destroying usage counters", () => {
    const value = redactValue({
      authorization: "Bearer abc",
      nested: { apiKey: "secret", note: "email me at a@b.com" },
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
      list: ["13800138000"],
    });

    expect(value).toEqual({
      authorization: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", note: "email me at [REDACTED_EMAIL]" },
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
      list: ["[REDACTED_PHONE]"],
    });
  });
});
