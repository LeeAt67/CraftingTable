import { describe, expect, it } from "vitest";
import { z } from "zod";
import { normalizeToolInput } from "./tool-input";

const schema = z.object({
  allowCustom: z.boolean().default(true),
  options: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
      }),
    )
    .optional(),
  maxSelections: z.number().int().optional(),
});

describe("normalizeToolInput", () => {
  it("repairs stringified booleans, arrays, and objects once", () => {
    const result = normalizeToolInput({
      schema,
      value: {
        allowCustom: "true",
        options: "[{\"id\":\"work\",\"label\":\"工作相关\"}]",
        maxSelections: "2",
      },
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        allowCustom: true,
        options: [{ id: "work", label: "工作相关" }],
        maxSelections: 2,
      },
      repairedPaths: ["allowCustom", "maxSelections", "options"],
    });
  });

  it("parses a whole argument value encoded as an object string", () => {
    expect(
      normalizeToolInput({
        schema,
        value:
          "{\"allowCustom\":\"false\",\"options\":\"[{\\\"id\\\":\\\"personal\\\",\\\"label\\\":\\\"个人\\\"}]\"}",
      }),
    ).toMatchObject({
      ok: true,
      value: {
        allowCustom: false,
        options: [{ id: "personal", label: "个人" }],
      },
    });
  });

  it("does not coerce enum or arbitrary text", () => {
    const enumSchema = z.object({
      type: z.enum(["text", "single_select"]),
    });
    expect(
      normalizeToolInput({
        schema: enumSchema,
        value: { type: "single_select" },
      }),
    ).toMatchObject({ ok: true, repairedPaths: [] });
    expect(
      normalizeToolInput({
        schema: enumSchema,
        value: { type: true },
      }),
    ).toMatchObject({ ok: false });
  });

  it("does not coerce non-decimal number strings", () => {
    const numberSchema = z.object({
      maxSelections: z.number(),
    });

    expect(
      normalizeToolInput({
        schema: numberSchema,
        value: { maxSelections: "0x10" },
      }),
    ).toMatchObject({ ok: false });
    expect(
      normalizeToolInput({
        schema: numberSchema,
        value: { maxSelections: "1e2" },
      }),
    ).toMatchObject({ ok: false });
  });

  it("preserves the original value when a partial repair still fails", () => {
    const result = normalizeToolInput({
      schema: z.object({
        enabled: z.boolean(),
        count: z.number(),
      }),
      value: {
        enabled: "true",
        count: "not-a-number",
      },
    });

    expect(result).toMatchObject({
      ok: false,
      value: {
        enabled: "true",
        count: "not-a-number",
      },
    });
  });
});
