import { SkillRegistry } from "@craftingtable/agent-skills";
import { ToolRegistry } from "@craftingtable/agent-tools";
import { describe, expect, it, vi } from "vitest";
import {
  createDocsRuntimeTools,
  DOCS_GET_TOOL_NAME,
  DOCS_LIST_TOOL_NAME,
  registerDocsRuntimeSkill,
} from "./docs";

const signal = new AbortController().signal;
const context = { runId: "run-1", sessionId: "session-1" };

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const summary = {
  id: "doc-1",
  parentId: null,
  kind: "document" as const,
  title: "接口设计",
  sortOrder: 0,
  createdAt: "2026-12-29T00:00:00Z",
  updatedAt: "2026-12-29T00:00:01Z",
};

describe("docs runtime tools", () => {
  it("lists document tree metadata with an explicit limit and no write capability", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
      });
      return jsonResponse({
        data: [
          summary,
          { ...summary, id: "folder-1", kind: "folder", title: "工作" },
        ],
      });
    });
    const tools = createDocsRuntimeTools({
      goAPIURL: "http://127.0.0.1:3001/",
      fetchImpl,
    });
    const listTool = tools.find((tool) => tool.name === DOCS_LIST_TOOL_NAME)!;

    expect(listTool.sideEffect).toBe(false);
    expect(listTool.idempotent).toBe(true);
    const result = (await listTool.execute({ limit: 1 }, context, signal)) as {
      status: string;
      items: Array<Record<string, unknown>>;
      total: number;
      truncated: boolean;
    };
    expect(result.status).toBe("ok");
    expect(result.items).toEqual([summary]);
    expect(result.items[0]).not.toHaveProperty("content");
    expect(result.total).toBe(2);
    expect(result.truncated).toBe(true);
    expect(requests).toEqual([
      { url: "http://127.0.0.1:3001/api/v1/docs/tree", method: "GET" },
    ]);
  });

  it("reads bounded document content with offset continuation and no writes", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
      });
      return jsonResponse({
        data: {
          ...summary,
          content: "0123456789",
        },
      });
    });
    const tools = createDocsRuntimeTools({
      goAPIURL: "http://127.0.0.1:3001",
      fetchImpl,
      maxContentChars: 4,
    });
    const getTool = tools.find((tool) => tool.name === DOCS_GET_TOOL_NAME)!;

    expect(getTool.sideEffect).toBe(false);
    expect(getTool.idempotent).toBe(true);
    const first = (await getTool.execute(
      { id: "doc/1" },
      context,
      signal,
    )) as Record<string, unknown>;
    expect(first).toMatchObject({
      status: "ok",
      content: "0123",
      offset: 0,
      nextOffset: 4,
      totalChars: 10,
      contentTruncated: true,
    });
    expect(first.document).toMatchObject({ id: "doc-1", title: "接口设计" });

    const second = (await getTool.execute(
      { id: "doc/1", offset: 8 },
      context,
      signal,
    )) as Record<string, unknown>;
    expect(second).toMatchObject({
      status: "ok",
      content: "89",
      offset: 8,
      nextOffset: null,
      contentTruncated: false,
    });

    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(requests.map((request) => request.url)).toEqual([
      "http://127.0.0.1:3001/api/v1/docs/item?id=doc%2F1",
      "http://127.0.0.1:3001/api/v1/docs/item?id=doc%2F1",
    ]);
  });

  it("returns structured results for missing nodes, folders, and upstream failures", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("id=missing")) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "文档不存在" } },
          404,
        );
      }
      if (url.includes("id=folder-1")) {
        return jsonResponse({
          data: { ...summary, id: "folder-1", kind: "folder", content: "" },
        });
      }
      return jsonResponse({ error: { code: "INTERNAL" } }, 500);
    });
    const tools = createDocsRuntimeTools({
      goAPIURL: "http://127.0.0.1:3001",
      fetchImpl,
    });
    const getTool = tools.find((tool) => tool.name === DOCS_GET_TOOL_NAME)!;

    await expect(
      getTool.execute({ id: "missing" }, context, signal),
    ).resolves.toMatchObject({ status: "not_found", retryable: false });
    await expect(
      getTool.execute({ id: "folder-1" }, context, signal),
    ).resolves.toMatchObject({ status: "invalid_kind", retryable: false });
    await expect(
      getTool.execute({ id: "broken" }, context, signal),
    ).rejects.toThrow("docs request failed with 500");
  });

  it("registers a read-only docs skill with only the two docs tools", () => {
    const tools = new ToolRegistry(
      createDocsRuntimeTools({
        goAPIURL: "http://127.0.0.1:3001",
        fetchImpl: vi.fn(),
      }),
    );
    const skills = new SkillRegistry();
    registerDocsRuntimeSkill(skills, tools);
    expect(tools.list().map((tool) => tool.name).sort()).toEqual([
      DOCS_GET_TOOL_NAME,
      DOCS_LIST_TOOL_NAME,
    ].sort());
    expect(tools.list().every((tool) => !tool.sideEffect)).toBe(true);
  });
});
