import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ToolRegistry, defineTool, executeTool } from "./index";

const nonAbortedSignal = () => new AbortController().signal;

function searchTool() {
  return defineTool({
    name: "today_search",
    version: "1.0.0",
    description: "Search today tasks.",
    inputSchema: z.object({ query: z.string() }),
    permissions: ["today:read"],
    sideEffect: false,
    idempotent: true,
    execute: async ({ query }, context, signal) => ({
      query,
      runId: context.runId,
      aborted: signal.aborted,
    }),
  });
}

describe("agent tools", () => {
  it("validates input and executes an active authorized tool", async () => {
    const registry = new ToolRegistry().register(searchTool());
    const result = await executeTool({
      registry,
      toolName: "today_search",
      input: { query: "review" },
      context: {
        runId: "run-1",
        permissions: ["today:read"],
      },
      activeTools: ["today_search"],
      signal: nonAbortedSignal(),
    });

    expect(result).toMatchObject({
      isError: false,
      output: {
        query: "review",
        runId: "run-1",
        aborted: false,
      },
      truncated: false,
    });
  });

  it("rejects invalid arguments before invoking the handler", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const registry = new ToolRegistry().register(
      defineTool({
        name: "validated_tool",
        version: "1.0.0",
        description: "Validate input.",
        inputSchema: z.object({ query: z.string() }),
        sideEffect: false,
        idempotent: true,
        execute: handler,
      }),
    );

    const result = await executeTool({
      registry,
      toolName: "validated_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["validated_tool"],
      signal: nonAbortedSignal(),
    });

    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      isError: true,
      error: { code: "TOOL_INVALID_ARGUMENTS" },
    });
  });

  it("does not expose a tool outside the active Skill whitelist", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const registry = new ToolRegistry().register(
      defineTool({
        name: "hidden_tool",
        version: "1.0.0",
        description: "Hidden tool.",
        inputSchema: z.object({}),
        sideEffect: false,
        idempotent: true,
        execute: handler,
      }),
    );

    const result = await executeTool({
      registry,
      toolName: "hidden_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["skill_load"],
      signal: nonAbortedSignal(),
    });

    expect(handler).not.toHaveBeenCalled();
    expect(result.error?.code).toBe("TOOL_NOT_FOUND");
  });

  it("checks permissions before invoking the handler", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const registry = new ToolRegistry().register(
      defineTool({
        name: "protected_tool",
        version: "1.0.0",
        description: "Protected tool.",
        inputSchema: z.object({}),
        permissions: ["today:write"],
        sideEffect: true,
        idempotent: false,
        execute: handler,
      }),
    );

    const result = await executeTool({
      registry,
      toolName: "protected_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["protected_tool"],
      signal: nonAbortedSignal(),
    });

    expect(handler).not.toHaveBeenCalled();
    expect(result.error?.code).toBe("TOOL_PERMISSION_DENIED");
  });

  it("returns TOOL_TIMEOUT and aborts the handler signal", async () => {
    const registry = new ToolRegistry().register(
      defineTool({
        name: "slow_tool",
        version: "1.0.0",
        description: "Slow tool.",
        inputSchema: z.object({}),
        timeoutMs: 5,
        sideEffect: false,
        idempotent: true,
        execute: async (_input, _context, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => reject(signal.reason),
              { once: true },
            );
          }),
      }),
    );

    const result = await executeTool({
      registry,
      toolName: "slow_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["slow_tool"],
      signal: nonAbortedSignal(),
    });

    expect(result.error?.code).toBe("TOOL_TIMEOUT");
  });

  it("does not time out a tool whose timeout is null", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const registry = new ToolRegistry().register(
      defineTool({
        name: "wait_forever",
        version: "1.0.0",
        description: "Wait until answered.",
        inputSchema: z.object({}),
        timeoutMs: null,
        sideEffect: false,
        idempotent: false,
        execute: (_input, _context, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => reject(signal.reason),
              { once: true },
            );
          }),
      }),
    );
    const execution = executeTool({
      registry,
      toolName: "wait_forever",
      input: {},
      context: { runId: "run-1" },
      signal: controller.signal,
    });

    await vi.advanceTimersByTimeAsync(60_000);
    controller.abort(new DOMException("stopped", "AbortError"));
    await expect(execution).resolves.toMatchObject({
      error: { code: "TOOL_CANCELLED" },
    });
    vi.useRealTimers();
  });

  it("returns TOOL_CANCELLED without invoking the handler", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const registry = new ToolRegistry().register(
      defineTool({
        name: "cancelled_tool",
        version: "1.0.0",
        description: "Cancelled tool.",
        inputSchema: z.object({}),
        sideEffect: false,
        idempotent: true,
        execute: handler,
      }),
    );
    const controller = new AbortController();
    controller.abort();

    const result = await executeTool({
      registry,
      toolName: "cancelled_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["cancelled_tool"],
      signal: controller.signal,
    });

    expect(handler).not.toHaveBeenCalled();
    expect(result.error?.code).toBe("TOOL_CANCELLED");
  });

  it("truncates UTF-8 output without splitting a character", async () => {
    const registry = new ToolRegistry().register(
      defineTool({
        name: "unicode_tool",
        version: "1.0.0",
        description: "Return Unicode.",
        inputSchema: z.object({}),
        maxResultBytes: 5,
        sideEffect: false,
        idempotent: true,
        execute: async () => "你好",
      }),
    );

    const result = await executeTool({
      registry,
      toolName: "unicode_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["unicode_tool"],
      signal: nonAbortedSignal(),
    });

    expect(result.truncated).toBe(true);
    expect(result.encodedBytes).toBeLessThanOrEqual(5);
    expect(String(result.output)).not.toContain("\uFFFD");
    expect(result.error?.code).toBe("TOOL_RESULT_TRUNCATED");
  });

  it("rejects duplicate tool names", () => {
    const registry = new ToolRegistry().register(searchTool());

    expect(() => registry.register(searchTool())).toThrow("TOOL_DUPLICATE");
  });

  it("rejects an invalid tool definition at registry ingress", () => {
    expect(() =>
      new ToolRegistry().register({
        ...searchTool(),
        timeoutMs: 0,
      }),
    ).toThrow("TOOL_INVALID_DEFINITION");
  });

  it("maps non-serializable output to a stable error", async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const registry = new ToolRegistry().register(
      defineTool({
        name: "circular_tool",
        version: "1.0.0",
        description: "Return circular data.",
        inputSchema: z.object({}),
        sideEffect: false,
        idempotent: true,
        execute: async () => circular,
      }),
    );

    const result = await executeTool({
      registry,
      toolName: "circular_tool",
      input: {},
      context: { runId: "run-1" },
      activeTools: ["circular_tool"],
      signal: nonAbortedSignal(),
    });

    expect(result.error?.code).toBe("TOOL_RESULT_SERIALIZATION_FAILED");
  });
});
