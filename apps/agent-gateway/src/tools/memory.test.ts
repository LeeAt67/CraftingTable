import { toModelToolDefinition } from "@craftingtable/agent-core";
import { describe, expect, it, vi } from "vitest";
import { createMemoryTools } from "./memory";

describe("memory tools", () => {
  it("exposes flat schemas without session or run ownership fields", () => {
    const tools = createMemoryTools({
      write: vi.fn(),
      search: vi.fn(),
      delete: vi.fn(),
    });

    for (const tool of tools) {
      const schema = JSON.stringify(toModelToolDefinition(tool).inputSchema);
      expect(schema).not.toContain("anyOf");
      expect(schema).not.toContain("oneOf");
      expect(schema).not.toContain("sessionId");
      expect(schema).not.toContain("runId");
    }
    expect(tools.map((tool) => tool.name)).toEqual([
      "memory_write",
      "memory_search",
      "memory_delete",
    ]);
  });

  it("injects session and run ownership from ToolContext", async () => {
    const client = {
      write: vi.fn(async () => ({
        id: "memory-1",
        sessionId: "session-1",
        kind: "preference" as const,
        content: "Prefer concise answers.",
        contentHash: "hash-1",
        createdAt: "2026-12-29T00:00:00Z",
        updatedAt: "2026-12-29T00:00:00Z",
      })),
      search: vi.fn(async () => []),
      delete: vi.fn(async () => undefined),
    };
    const tools = createMemoryTools(client);
    const write = tools.find((tool) => tool.name === "memory_write")!;
    const search = tools.find((tool) => tool.name === "memory_search")!;
    const remove = tools.find((tool) => tool.name === "memory_delete")!;
    const context = {
      sessionId: "session-1",
      runId: "run-1",
      permissions: [],
    };
    const signal = new AbortController().signal;

    await write.execute(
      {
        kind: "preference",
        content: "Prefer concise answers.",
        key: "response-style",
      },
      context,
      signal,
    );
    await search.execute({ query: "concise" }, context, signal);
    await remove.execute({ id: "memory-1" }, context, signal);

    expect(client.write).toHaveBeenCalledWith({
      sessionId: "session-1",
      runId: "run-1",
      kind: "preference",
      content: "Prefer concise answers.",
      key: "response-style",
    });
    expect(client.search).toHaveBeenCalledWith({
      sessionId: "session-1",
      query: "concise",
      limit: 5,
    });
    expect(client.delete).toHaveBeenCalledWith({
      sessionId: "session-1",
      id: "memory-1",
    });
  });
});
