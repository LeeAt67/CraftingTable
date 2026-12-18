import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AGENT_PROTOCOL_VERSION,
  ToolInvocationRecordSchema,
  parseProductPart,
} from "./index";

const sourceDir = dirname(fileURLToPath(import.meta.url));

describe("agent protocol", () => {
  it("exposes the initial protocol version", () => {
    expect(AGENT_PROTOCOL_VERSION).toBe("1.0");
  });

  it("parses a known CraftingTable tool part", () => {
    const parsed = parseProductPart({
      type: "data-craftingtable-tool",
      data: {
        invocationId: "invocation-1",
        runId: "run-1",
        toolCallId: "call-1",
        toolName: "today_search",
        skillName: "today",
        skillVersion: "1.0.0",
        status: "running",
      },
    });

    expect(parsed.kind).toBe("known");
    if (parsed.kind === "known") {
      expect(parsed.value.type).toBe("data-craftingtable-tool");
    }
  });

  it("keeps unknown product parts non-fatal", () => {
    expect(
      parseProductPart({
        type: "data-future-feature",
        data: {},
      }),
    ).toEqual({
      kind: "unknown",
      type: "data-future-feature",
    });
  });

  it("returns a protocol error for malformed known parts", () => {
    const parsed = parseProductPart({
      type: "data-craftingtable-tool",
      data: {},
    });

    expect(parsed.kind).toBe("invalid");
    if (parsed.kind === "invalid") {
      expect(parsed.error.code).toBe("PROTOCOL_INVALID_PRODUCT_PART");
      expect(parsed.error.retryable).toBe(false);
    }
  });

  it("validates durable tool invocation audit records", () => {
    const invocation = {
      id: "invocation-1",
      runId: "run-1",
      providerCallId: "call-1",
      toolName: "today_search",
      toolVersion: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      arguments: { query: "评审" },
      result: { events: [] },
      status: "completed",
      isError: false,
      truncated: false,
      encodedBytes: 13,
      stepIndex: 2,
    };

    expect(ToolInvocationRecordSchema.parse(invocation)).toEqual(invocation);
    expect(() =>
      ToolInvocationRecordSchema.parse({
        ...invocation,
        status: "unknown",
      }),
    ).toThrow();
  });

  it("does not import server or framework-only modules", () => {
    const imports = readdirSync(sourceDir)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .flatMap((file) =>
        readFileSync(join(sourceDir, file), "utf8")
          .split("\n")
          .filter((line) => line.startsWith("import "))
          .map((line) => line.trim()),
      );

    expect(imports.some((line) => line.includes('"ai"'))).toBe(false);
    expect(imports.some((line) => line.includes('"react"'))).toBe(false);
    expect(imports.some((line) => line.includes('"node:'))).toBe(false);
  });
});
