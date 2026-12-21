import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiKnowledgeModel,
  KnowledgeUnavailableError,
} from "@/models/apiKnowledgeModel";

function mockFetch(body: unknown, status = 200) {
  const spy = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiKnowledgeModel", () => {
  it("posts hybrid search and decodes results", async () => {
    const spy = mockFetch({
      data: {
        query: "部署",
        requestedMode: "hybrid",
        retrievalMode: "text",
        items: [
          {
            chunkId: "chunk-1",
            connectorId: "documents",
            sourceKind: "document",
            externalId: "doc-1",
            title: "部署记录",
            path: [{ id: "folder-1", title: "工作" }],
            mimeType: "text/markdown",
            headingPath: ["发布"],
            snippet: "部署前检查端口",
            content: "部署前检查端口",
            sourceRevision: "rev-1",
            sourceUpdatedAt: "2026-12-18T01:00:00Z",
            indexedAt: "2026-12-18T01:01:00Z",
            stale: false,
          },
        ],
        coverage: {
          state: "partial",
          pendingCount: 1,
          failedCount: 0,
          semantic: {
            state: "disabled",
            coveredChunkCount: 0,
            eligibleChunkCount: 1,
            pendingCount: 0,
            failedCount: 0,
          },
        },
        warnings: [],
        lowConfidence: true,
      },
    });

    const result = await apiKnowledgeModel.search({
      query: "部署",
      mode: "hybrid",
      limit: 20,
    });

    expect(spy.mock.calls[0][0]).toBe("/api/v1/knowledge/search");
    expect(JSON.parse(spy.mock.calls[0][1].body as string)).toEqual({
      query: "部署",
      mode: "hybrid",
      limit: 20,
    });
    expect(result.items[0].externalId).toBe("doc-1");
    expect(result.coverage.semantic.state).toBe("disabled");
    expect(result.lowConfidence).toBe(true);
  });

  it("maps 503 and network failures to a discriminable unavailable error", async () => {
    mockFetch(
      {
        error: {
          code: "KNOWLEDGE_UNAVAILABLE",
          message: "知识服务暂时不可用",
          retryable: true,
        },
      },
      503,
    );

    await expect(
      apiKnowledgeModel.search({ query: "部署" }),
    ).rejects.toBeInstanceOf(KnowledgeUnavailableError);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    await expect(apiKnowledgeModel.status()).rejects.toBeInstanceOf(
      KnowledgeUnavailableError,
    );
  });

  it("loads status and posts retry scope", async () => {
    mockFetch({
      data: {
        sources: { pending: 0, processing: 0, ready: 1, failed: 1, deleted: 0 },
        embedding: { failedChunkCount: 0 },
      },
    });
    const status = await apiKnowledgeModel.status();
    expect(status.sources.failed).toBe(1);

    const retryFetch = mockFetch({ data: { accepted: 1 } }, 202);
    const accepted = await apiKnowledgeModel.retry({ kind: "index" });
    expect(accepted.accepted).toBe(1);
    expect(retryFetch.mock.calls[0][0]).toBe("/api/v1/knowledge/retry");
    expect(JSON.parse(retryFetch.mock.calls[0][1].body as string)).toEqual({
      kind: "index",
    });
  });
});
