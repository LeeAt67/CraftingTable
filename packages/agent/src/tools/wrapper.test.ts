import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ToolAuditEvent } from "../host/audit";
import { authorizeTool } from "../host/policy";
import {
  defineBusinessTool,
  type GovernedToolResult,
} from "./wrapper";

const callOptions = {
  toolCallId: "call-1",
  messages: [],
  context: { runId: "run-1" },
} as never;

async function execute(
  businessTool: {
    execute?: (
      input: never,
      options: never,
    ) => AsyncIterable<GovernedToolResult> | PromiseLike<GovernedToolResult> | GovernedToolResult;
  },
  input: unknown,
): Promise<GovernedToolResult> {
  const result = await businessTool.execute!(
    input as never,
    callOptions,
  );
  if (
    typeof result !== "object" ||
    result === null ||
    !("truncated" in result)
  ) {
    throw new Error("Expected one governed tool result");
  }
  return result;
}

describe("business tool wrapper", () => {
  it("denies a tool before invoking its handler", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const businessTool = defineBusinessTool({
      name: "delete_task",
      version: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      description: "Delete a task.",
      inputSchema: z.object({ taskId: z.string() }),
      authorize: async () => false,
      execute: handler,
    });

    const result = await execute(businessTool, { taskId: "task-1" });

    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      error: { code: "PERMISSION_DENIED" },
      truncated: false,
    });
  });

  it("returns TOOL_TIMEOUT when execution exceeds the configured deadline", async () => {
    const businessTool = defineBusinessTool({
      name: "slow_lookup",
      version: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      description: "Run a slow lookup.",
      inputSchema: z.object({}),
      timeoutMs: 5,
      execute: async () => new Promise(() => {}),
    });

    const result = await execute(businessTool, {});

    expect(result.error?.code).toBe("TOOL_TIMEOUT");
  });

  it("truncates encoded output at the configured UTF-8 byte limit", async () => {
    const businessTool = defineBusinessTool({
      name: "large_result",
      version: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      description: "Return a large result.",
      inputSchema: z.object({}),
      maxResultBytes: 8,
      execute: async () => "abcdefghijklmnop",
    });

    const result = await execute(businessTool, {});

    expect(result).toMatchObject({
      truncated: true,
      encodedBytes: 8,
      error: { code: "TOOL_RESULT_TRUNCATED" },
    });
  });

  it("does not split a multibyte UTF-8 character while truncating", async () => {
    const businessTool = defineBusinessTool({
      name: "unicode_result",
      version: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      description: "Return a Unicode result.",
      inputSchema: z.object({}),
      maxResultBytes: 5,
      execute: async () => "你好",
    });

    const result = await execute(businessTool, {});

    expect(result.output).not.toContain("\uFFFD");
    expect(result.encodedBytes).toBeLessThanOrEqual(5);
  });

  it("audits before and after execution in order", async () => {
    const auditEvents: ToolAuditEvent[] = [];
    const businessTool = defineBusinessTool({
      name: "today_search",
      version: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      description: "Search today tasks.",
      inputSchema: z.object({ query: z.string() }),
      audit: async (event) => {
        auditEvents.push(event);
      },
      execute: async ({ query }) => ({ query }),
    });

    await execute(businessTool, { query: "review" });

    expect(auditEvents.map((event) => event.phase)).toEqual([
      "before",
      "after",
    ]);
    expect(auditEvents[0].arguments).toEqual({ query: "review" });
  });

  it("maps handler failures to a stable tool error", async () => {
    const businessTool = defineBusinessTool({
      name: "today_search",
      version: "1.0.0",
      skillName: "today",
      skillVersion: "1.0.0",
      description: "Search today tasks.",
      inputSchema: z.object({}),
      execute: async () => {
        throw new Error("database unavailable");
      },
    });

    const result = await execute(businessTool, {});

    expect(result.error).toEqual({
      code: "TOOL_EXECUTION_FAILED",
      message: "database unavailable",
    });
  });

  it("rejects a tool that is not active in the current run", async () => {
    const result = await authorizeTool({
      toolName: "today_search",
      activeTools: ["skill_load"],
    });

    expect(result?.code).toBe("TOOL_NOT_FOUND");
  });
});
