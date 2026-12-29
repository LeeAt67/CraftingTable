import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocSidebar } from "@/components/docs/docSidebar";
import { initialDocsState, useDocsStore } from "@/controllers/stores/docsStore";
import { docsModel } from "@/models/docsModel";
import { knowledgeModel } from "@/models/knowledgeModel";

vi.mock("@/models/docsModel", () => ({
  docsModel: {
    listTree: vi.fn(),
    getNode: vi.fn(),
    createNode: vi.fn(),
    renameNode: vi.fn(),
    moveNode: vi.fn(),
    saveContent: vi.fn(),
    deleteNode: vi.fn(),
    search: vi.fn(),
  },
}));

vi.mock("@/models/knowledgeModel", () => ({
  knowledgeModel: {
    search: vi.fn(),
    status: vi.fn(),
    sync: vi.fn(),
    retry: vi.fn(),
  },
}));

const folder = {
  id: "folder-1",
  parentId: null,
  kind: "folder" as const,
  title: "工作",
  sortOrder: 0,
  createdAt: "2026-12-18T00:00:00Z",
  updatedAt: "2026-12-18T00:00:00Z",
};

function knowledgeStatus(failed = 0) {
  return {
    service: "ok" as const,
    indexVersion: "1",
    chunkerVersion: "1",
    retrievalVersion: "1",
    sources: {
      pending: 0,
      processing: 0,
      ready: 1,
      failed,
      deleted: 0,
    },
    jobs: { queued: 0, running: 0, failed: 0 },
    embedding: {
      id: "",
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
  };
}

beforeEach(() => {
  useDocsStore.setState(initialDocsState, true);
  vi.clearAllMocks();
  vi.mocked(docsModel.listTree).mockResolvedValue([folder]);
  vi.mocked(knowledgeModel.status)
    .mockResolvedValueOnce(knowledgeStatus(1))
    .mockResolvedValue(knowledgeStatus(0));
  vi.mocked(knowledgeModel.retry).mockResolvedValue({ accepted: 1 });
  vi.mocked(knowledgeModel.search).mockResolvedValue({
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
        snippet: "部署前检查端口 <script>alert(1)</script>",
        content: "部署前检查端口 <script>alert(1)</script>",
        sourceRevision: "rev-1",
        sourceUpdatedAt: "2026-12-18T01:00:00Z",
        indexedAt: null,
        stale: false,
      },
    ],
    coverage: {
      state: "complete",
      pendingCount: 0,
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
    lowConfidence: false,
  });
});

describe("DocSidebar knowledge states", () => {
  it("describes embedded search as covering titles and content", () => {
    render(
      <MemoryRouter>
        <DocSidebar embedded />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText("搜索文档")).toHaveAttribute(
      "placeholder",
      "搜索标题或内容",
    );
  });

  it("shows index failures and retries only the index scope", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocSidebar />
      </MemoryRouter>,
    );

    expect(await screen.findByText("1 篇文档索引失败")).toBeInTheDocument();
    expect(screen.getByText("关键词检索")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试文档索引" }));

    expect(knowledgeModel.retry).toHaveBeenCalledWith({ kind: "index" });
    await waitFor(() => {
      expect(screen.queryByText("1 篇文档索引失败")).not.toBeInTheDocument();
    });
  });

  it("renders plain snippet text and retrieval notices", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocSidebar />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText("搜索文档"), "部署");

    const snippet = await screen.findByText(
      "部署前检查端口 <script>alert(1)</script>",
    );
    expect(snippet.tagName).toBe("SPAN");
    expect(snippet.querySelector("script")).toBeNull();
    expect(screen.getByText("当前仅关键词检索")).toBeInTheDocument();
  });
});
