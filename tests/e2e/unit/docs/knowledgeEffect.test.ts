import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDocsEffect } from "@/controllers/effects/useDocsEffect";
import { initialDocsState, useDocsStore } from "@/controllers/stores/docsStore";
import type {
  DocsModel,
  DocSearchHit,
} from "@/models/docContracts";
import type {
  KnowledgeModel,
  KnowledgeSearchResult,
  KnowledgeStatus,
} from "@/models/knowledgeContracts";
import { KnowledgeUnavailableError } from "@/models/apiKnowledgeModel";

const titleHit: DocSearchHit = {
  id: "doc-title",
  kind: "document",
  title: "标题命中",
  parentId: null,
  path: [],
  updatedAt: "2026-12-18T00:00:00Z",
};

function docsModel(overrides: Partial<DocsModel> = {}): DocsModel {
  return {
    listTree: vi.fn().mockResolvedValue([]),
    getNode: vi.fn().mockRejectedValue(new Error("unused")),
    createNode: vi.fn().mockRejectedValue(new Error("unused")),
    renameNode: vi.fn().mockRejectedValue(new Error("unused")),
    moveNode: vi.fn().mockRejectedValue(new Error("unused")),
    saveContent: vi.fn().mockRejectedValue(new Error("unused")),
    deleteNode: vi.fn().mockRejectedValue(new Error("unused")),
    search: vi.fn().mockResolvedValue({ items: [titleHit], nextCursor: null }),
    ...overrides,
  };
}

function knowledgeResult(
  overrides: Partial<KnowledgeSearchResult> = {},
): KnowledgeSearchResult {
  return {
    query: "部署",
    requestedMode: "hybrid",
    retrievalMode: "hybrid",
    items: [],
    coverage: {
      state: "complete",
      pendingCount: 0,
      failedCount: 0,
      semantic: {
        state: "complete",
        coveredChunkCount: 1,
        eligibleChunkCount: 1,
        pendingCount: 0,
        failedCount: 0,
      },
    },
    warnings: [],
    lowConfidence: true,
    ...overrides,
  };
}

function knowledgeModel(
  overrides: Partial<KnowledgeModel> = {},
): KnowledgeModel {
  return {
    search: vi.fn().mockResolvedValue(knowledgeResult()),
    status: vi.fn().mockResolvedValue(status()),
    sync: vi.fn().mockResolvedValue({ accepted: 1 }),
    retry: vi.fn().mockResolvedValue({ accepted: 1 }),
    ...overrides,
  };
}

function status(overrides: Partial<KnowledgeStatus> = {}): KnowledgeStatus {
  return {
    service: "ok",
    indexVersion: "1",
    chunkerVersion: "1",
    retrievalVersion: "1",
    sources: { pending: 0, processing: 0, ready: 1, failed: 0, deleted: 0 },
    jobs: { queued: 0, running: 0, failed: 0 },
    embedding: {
      id: "profile-1",
      provider: "none",
      model: "",
      dimensions: 0,
      configured: false,
      coveredChunkCount: 0,
      eligibleChunkCount: 1,
      pendingChunkCount: 0,
      failedChunkCount: 0,
    },
    connectors: [],
    worker: { lastHeartbeatAt: null, activeJobs: 0 },
    ...overrides,
  };
}

const notify = { success: vi.fn(), error: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  useDocsStore.setState(initialDocsState, true);
  notify.success.mockReset();
  notify.error.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("knowledge search effect", () => {
  it("deduplicates chunks by source and carries retrieval metadata", async () => {
    const knowledge = knowledgeModel({
      search: vi.fn().mockResolvedValue(
        knowledgeResult({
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
              snippet: "最高排序片段",
              content: "最高排序片段",
              sourceRevision: "rev-1",
              sourceUpdatedAt: "2026-12-18T01:00:00Z",
              indexedAt: null,
              stale: true,
            },
            {
              chunkId: "chunk-2",
              connectorId: "documents",
              sourceKind: "document",
              externalId: "doc-1",
              title: "部署记录",
              path: [{ id: "folder-1", title: "工作" }],
              mimeType: "text/markdown",
              headingPath: ["回滚"],
              snippet: "重复来源片段",
              content: "重复来源片段",
              sourceRevision: "rev-1",
              sourceUpdatedAt: "2026-12-18T01:00:00Z",
              indexedAt: null,
              stale: true,
            },
            {
              chunkId: "chunk-3",
              connectorId: "documents",
              sourceKind: "document",
              externalId: "doc-2",
              title: "回滚手册",
              path: [],
              mimeType: "text/markdown",
              headingPath: [],
              snippet: "回滚步骤",
              content: "回滚步骤",
              sourceRevision: "rev-2",
              sourceUpdatedAt: "2026-12-18T02:00:00Z",
              indexedAt: null,
              stale: false,
            },
          ],
          coverage: {
            state: "partial",
            pendingCount: 1,
            failedCount: 0,
            semantic: {
              state: "partial",
              coveredChunkCount: 1,
              eligibleChunkCount: 2,
              pendingCount: 1,
              failedCount: 0,
            },
          },
        }),
      ),
    });
    const effect = createDocsEffect(docsModel(), notify, knowledge);

    effect.search("部署");
    await vi.advanceTimersByTimeAsync(300);
    await Promise.resolve();
    await Promise.resolve();

    const state = useDocsStore.getState();
    expect(state.searchResults).toHaveLength(2);
    expect(state.searchResults[0]).toMatchObject({
      id: "doc-1",
      title: "部署记录",
      path: ["工作"],
      snippet: "最高排序片段",
      stale: true,
      retrievalMode: "text",
      semanticState: "partial",
    });
    expect(state.searchNotices).toEqual([
      "INDEX_PARTIAL",
      "KEYWORD_ONLY",
      "SEMANTIC_PARTIAL",
    ]);
  });

  it("falls back to title search when the knowledge service is unavailable", async () => {
    const docs = docsModel();
    const knowledge = knowledgeModel({
      search: vi.fn().mockRejectedValue(new KnowledgeUnavailableError()),
    });
    const effect = createDocsEffect(docs, notify, knowledge);

    effect.search("部署");
    await vi.advanceTimersByTimeAsync(300);
    await Promise.resolve();
    await Promise.resolve();

    expect(docs.search).toHaveBeenCalledWith({ q: "部署", limit: 20 });
    expect(useDocsStore.getState().searchResults).toEqual([titleHit]);
    expect(useDocsStore.getState().searchNotices).toEqual([
      "TITLE_ONLY_FALLBACK",
    ]);
    expect(notify.error).not.toHaveBeenCalled();
  });

  it("supplements partial empty results with title matches and keeps the warning", async () => {
    const docs = docsModel();
    const knowledge = knowledgeModel({
      search: vi.fn().mockResolvedValue(
        knowledgeResult({
          coverage: {
            state: "partial",
            pendingCount: 2,
            failedCount: 0,
            semantic: {
              state: "complete",
              coveredChunkCount: 1,
              eligibleChunkCount: 1,
              pendingCount: 0,
              failedCount: 0,
            },
          },
        }),
      ),
    });
    const effect = createDocsEffect(docs, notify, knowledge);

    effect.search("部署");
    await vi.advanceTimersByTimeAsync(300);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(docs.search).toHaveBeenCalledTimes(1);
    expect(useDocsStore.getState().searchResults).toEqual([titleHit]);
    expect(useDocsStore.getState().searchNotices).toContain("INDEX_PARTIAL");
  });

  it("does not call title search for complete empty results", async () => {
    const docs = docsModel();
    const knowledge = knowledgeModel({
      search: vi.fn().mockResolvedValue(knowledgeResult()),
    });
    const effect = createDocsEffect(docs, notify, knowledge);

    effect.search("部署");
    await vi.advanceTimersByTimeAsync(300);
    await Promise.resolve();
    await Promise.resolve();

    expect(docs.search).not.toHaveBeenCalled();
    expect(useDocsStore.getState().searchResults).toHaveLength(0);
    expect(useDocsStore.getState().searchPhase).toBe("ready");
  });

  it("drops stale knowledge responses", async () => {
    let resolveFirst: (value: KnowledgeSearchResult) => void = () => undefined;
    const first = new Promise<KnowledgeSearchResult>((resolve) => {
      resolveFirst = resolve;
    });
    const search = vi
      .fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValue(
        knowledgeResult({
          items: [
            {
              chunkId: "chunk-new",
              connectorId: "documents",
              sourceKind: "document",
              externalId: "doc-new",
              title: "新结果",
              path: [],
              mimeType: "text/markdown",
              headingPath: [],
              snippet: "新",
              content: "新",
              sourceRevision: "rev",
              sourceUpdatedAt: "2026-12-18T00:00:00Z",
              indexedAt: null,
              stale: false,
            },
          ],
        }),
      );
    const effect = createDocsEffect(
      docsModel(),
      notify,
      knowledgeModel({ search }),
    );

    effect.search("旧");
    await vi.advanceTimersByTimeAsync(300);
    effect.search("新");
    await vi.advanceTimersByTimeAsync(300);
    await Promise.resolve();
    await Promise.resolve();
    resolveFirst(
      knowledgeResult({
        items: [
          {
            chunkId: "chunk-old",
            connectorId: "documents",
            sourceKind: "document",
            externalId: "doc-old",
            title: "旧结果",
            path: [],
            mimeType: "text/markdown",
            headingPath: [],
            snippet: "旧",
            content: "旧",
            sourceRevision: "rev",
            sourceUpdatedAt: "2026-12-18T00:00:00Z",
            indexedAt: null,
            stale: false,
          },
        ],
      }),
    );
    await Promise.resolve();

    expect(useDocsStore.getState().searchResults[0].id).toBe("doc-new");
  });
});

describe("knowledge status effect", () => {
  it("loads status and retries failed index states", async () => {
    const failedStatus = status({
      sources: { pending: 0, processing: 0, ready: 0, failed: 1, deleted: 0 },
    });
    const healthyStatus = status();
    const knowledge = knowledgeModel({
      status: vi
        .fn()
        .mockResolvedValueOnce(failedStatus)
        .mockResolvedValueOnce(healthyStatus),
    });
    const effect = createDocsEffect(docsModel(), notify, knowledge);

    await effect.loadKnowledgeStatus();
    expect(useDocsStore.getState().knowledgeStatus?.sources.failed).toBe(1);

    await effect.retryKnowledge("index");
    expect(knowledge.retry).toHaveBeenCalledWith({ kind: "index" });
    expect(useDocsStore.getState().knowledgeStatus?.sources.failed).toBe(0);
  });
});
