import { FilePlus2, FolderPlus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  DocNodeDialog,
  type DocDialogState,
} from "@/components/docs/docNodeDialog";
import {
  DocTree,
  buildTree,
  type DocNodeAction,
} from "@/components/docs/docTree";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/utils";
import { useDocsEffect } from "@/controllers/effects/useDocsEffect";
import { useDocsStore } from "@/controllers/stores/docsStore";
import type { DocNodeSummary } from "@/models/docContracts";
import { SEARCH_NOTICE_TEXT } from "@/models/knowledgeContracts";

export { buildTree };

export function DocSidebar({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const { nodeId } = useParams();
  const effect = useDocsEffect();
  const nodes = useDocsStore((state) => state.nodes);
  const treePhase = useDocsStore((state) => state.phase);
  const treeError = useDocsStore((state) => state.errorMessage);
  const searchQuery = useDocsStore((state) => state.searchQuery);
  const searchResults = useDocsStore((state) => state.searchResults);
  const searchPhase = useDocsStore((state) => state.searchPhase);
  const searchNotices = useDocsStore((state) => state.searchNotices);
  const knowledgeStatus = useDocsStore((state) => state.knowledgeStatus);
  const knowledgeRetryPhase = useDocsStore(
    (state) => state.knowledgeRetryPhase,
  );
  const [dialog, setDialog] = useState<DocDialogState>({ type: "none" });

  useEffect(() => {
    // 已有数据时不重复请求；加载失败后允许在重新挂载时自动重试。
    const { phase } = useDocsStore.getState();
    if (phase === "idle" || phase === "error") {
      void effect.loadTree();
    }
    if (useDocsStore.getState().knowledgeStatusPhase === "idle") {
      void effect.loadKnowledgeStatus();
    }
  }, [effect]);

  const create = async (kind: "folder" | "document") => {
    const node = await effect.createNode(kind, null);
    if (node) {
      void effect.loadTree();
      if (kind === "document" || !embedded) {
        navigate(`/docs/${node.id}`);
      }
    }
  };

  const filtering = searchQuery.trim().length > 0;

  const handleAction = (action: DocNodeAction, node: DocNodeSummary) => {
    setDialog({ type: action, node });
  };

  const Container = embedded ? "section" : "aside";

  return (
    <Container
      aria-label="文档目录"
      role={embedded ? "region" : undefined}
      className={cn(
        "flex min-h-0 flex-col",
        embedded
          ? "mx-auto min-h-full w-full max-w-[1080px] px-4 py-8 min-[768px]:px-8 min-[768px]:py-10"
          : "h-full w-[88px] shrink-0 border-r border-border bg-surfaceSubtle px-2 py-4 min-[461px]:w-[104px] min-[768px]:w-[220px] min-[768px]:px-3 min-[1280px]:w-[260px]",
      )}
    >
      {embedded ? (
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-textPrimary min-[768px]:text-2xl">
              你的文档，都在这里
            </h1>
            <p className="mt-2 text-sm text-textSecondary">
              搜索、文件夹和 Markdown 笔记集中管理，内容会自动保存。
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              aria-label="新建文件夹"
              onClick={() => void create("folder")}
              className="h-9 bg-surface"
            >
              <FolderPlus aria-hidden="true" size={15} />
              新建文件夹
            </Button>
            <Button
              type="button"
              aria-label="新建文档"
              onClick={() => void create("document")}
              className="h-9"
            >
              <FilePlus2 aria-hidden="true" size={15} />
              新建文档
            </Button>
          </div>
        </header>
      ) : (
        <div className="mb-2 flex items-center justify-between px-0.5">
          <p className="text-xs font-medium text-textPrimary">文档目录</p>
        </div>
      )}

      <div
        className={cn(
          "relative",
          embedded && "mt-6",
          !embedded && "hidden min-[768px]:block",
        )}
      >
        <Search
          aria-hidden="true"
          size={14}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-textSecondary"
        />
        <Input
          aria-label="搜索文档"
          value={searchQuery}
          onChange={(event) => effect.search(event.target.value)}
          placeholder={embedded ? "搜索标题或内容" : "搜索文档"}
          className={cn(
            "rounded-lg bg-surfaceSubtle pl-8 shadow-none focus-visible:bg-surface",
            embedded ? "h-10 text-sm" : "h-8",
          )}
        />
      </div>

      {knowledgeStatus && (
        <div
          className={cn(
            "mt-2 space-y-1 rounded-md px-2 py-1.5 text-[11px] text-textSecondary",
            !embedded && "hidden min-[768px]:block",
          )}
          aria-live="polite"
        >
          {knowledgeStatus.sources.pending +
            knowledgeStatus.sources.processing >
            0 && <p role="status">索引更新中</p>}
          {knowledgeStatus.sources.failed > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-destructive">
                {knowledgeStatus.sources.failed} 篇文档索引失败
              </span>
              <button
                type="button"
                aria-label="重试文档索引"
                disabled={knowledgeRetryPhase === "loading"}
                onClick={() => void effect.retryKnowledge("index")}
                className="shrink-0 rounded px-1 text-brand underline-offset-2 hover:underline disabled:opacity-50"
              >
                重试
              </button>
            </div>
          )}
          {knowledgeStatus.embedding.failedChunkCount > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-destructive">
                {knowledgeStatus.embedding.failedChunkCount} 个片段向量化失败
              </span>
              <button
                type="button"
                aria-label="重试向量化"
                disabled={knowledgeRetryPhase === "loading"}
                onClick={() => void effect.retryKnowledge("embed")}
                className="shrink-0 rounded px-1 text-brand underline-offset-2 hover:underline disabled:opacity-50"
              >
                重试
              </button>
            </div>
          )}
          {!knowledgeStatus.embedding.configured && (
            <p>关键词检索</p>
          )}
        </div>
      )}

      {embedded ? (
        <div className="mt-3 flex items-center justify-between border-b border-border pb-2">
          <span className="text-xs font-medium text-textPrimary">全部文档</span>
          <span className="text-[11px] text-textSecondary">
            {filtering ? "搜索结果" : `${nodes.length} 项`}
          </span>
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-1 min-[768px]:justify-start">
          <Button
            type="button"
            variant="ghost"
            aria-label="新建文档"
            title="新建文档"
            onClick={() => void create("document")}
            className="h-8 flex-1 justify-center gap-1.5 px-1 text-xs text-textPrimary hover:bg-surfaceSubtle min-[768px]:justify-start min-[768px]:px-2"
          >
            <FilePlus2 aria-hidden="true" size={14} />
            <span className="hidden min-[768px]:inline">新建文档</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-label="新建文件夹"
            title="新建文件夹"
            onClick={() => void create("folder")}
            className="h-8 flex-1 justify-center gap-1.5 px-1 text-xs text-textPrimary hover:bg-surfaceSubtle min-[768px]:justify-start min-[768px]:px-2"
          >
            <FolderPlus aria-hidden="true" size={14} />
            <span className="hidden min-[768px]:inline">新建文件夹</span>
          </Button>
        </div>
      )}

      <nav
        aria-label="文档树"
        className={cn(
          "min-h-0",
          embedded ? "mt-3 min-h-[360px]" : "mt-4 flex-1 overflow-y-auto",
        )}
      >
        {filtering ? (
          <>
            {searchNotices.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="mb-1 space-y-0.5 rounded-md px-2 py-1.5 text-[11px] text-textSecondary"
              >
                {searchNotices.map((notice) => (
                  <p key={notice}>{SEARCH_NOTICE_TEXT[notice]}</p>
                ))}
              </div>
            )}
            <ul className="space-y-0.5" aria-label="搜索结果">
            {searchPhase === "error" && (
              <li
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5"
              >
                <span className="text-xs text-destructive">搜索失败</span>
                <button
                  type="button"
                  onClick={() => effect.search(searchQuery)}
                  className="rounded px-1 text-xs text-brand underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  重试
                </button>
              </li>
            )}
            {searchResults.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/docs/${hit.id}`)}
                  className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-surface"
                >
                  <span className="truncate text-sm text-textPrimary">
                    {hit.title}
                  </span>
                  {hit.path.length > 0 && (
                    <span className="truncate text-[11px] text-textSecondary">
                      {hit.path.join(" / ")}
                    </span>
                  )}
                  {hit.snippet && (
                    <span className="line-clamp-2 text-[11px] leading-4 text-textSecondary">
                      {hit.snippet}
                    </span>
                  )}
                </button>
              </li>
            ))}
            {searchResults.length === 0 &&
              searchPhase !== "error" &&
              searchPhase !== "loading" && (
                <li className="px-2 py-2 text-xs text-textSecondary">
                  没有匹配的文档
                </li>
              )}
            {searchResults.length === 0 && searchPhase === "loading" && (
              <li className="px-2 py-2 text-xs text-textSecondary">搜索中…</li>
            )}
            </ul>
          </>
        ) : treePhase === "error" ? (
          <div
            role="alert"
            className="rounded-md border border-border bg-surface px-2 py-2"
          >
            <p className="text-xs text-destructive">加载文档目录失败</p>
            {treeError && (
              <p className="mt-1 text-[11px] text-textSecondary">{treeError}</p>
            )}
            <button
              type="button"
              onClick={() => void effect.loadTree()}
              className="mt-2 w-full rounded border border-border px-2 py-1 text-xs text-textPrimary hover:bg-surfaceSubtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              重试
            </button>
          </div>
        ) : treePhase === "loading" ? (
          <ul aria-label="目录加载中" className="space-y-1 px-1">
            {[0, 1, 2].map((index) => (
              <li
                key={index}
                className="h-6 animate-pulse rounded bg-surface"
                aria-hidden="true"
              />
            ))}
            <li className="sr-only">目录加载中…</li>
          </ul>
        ) : treePhase === "ready" && nodes.length === 0 ? (
          <div className="grid min-h-[360px] place-items-center px-4 text-center">
            <div className="max-w-sm -translate-y-6">
              <div className="mx-auto grid size-11 place-items-center rounded-xl bg-brandSoft text-brand">
                <FilePlus2 aria-hidden="true" size={20} />
              </div>
              <p className="mt-4 text-sm font-medium text-textPrimary">
                还没有文档
              </p>
              <p className="mt-2 text-sm leading-6 text-textSecondary">
                新建一篇 Markdown 笔记，之后也能在这里创建文件夹整理。
              </p>
              <div className="mt-5 flex items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void create("document")}
                >
                  <FilePlus2 aria-hidden="true" size={14} />
                  新建文档
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void create("folder")}
                >
                  <FolderPlus aria-hidden="true" size={14} />
                  新建文件夹
                </Button>
              </div>
            </div>
          </div>
        ) : nodes.length > 0 ? (
          <div className={cn(embedded && "py-2")}>
            <DocTree
              nodes={nodes}
              activeNodeId={nodeId ?? null}
              onSelect={(node) => navigate(`/docs/${node.id}`)}
              onAction={handleAction}
            />
          </div>
        ) : null}
      </nav>

      <DocNodeDialog
        state={dialog}
        nodes={nodes}
        onClose={() => setDialog({ type: "none" })}
        onRename={effect.renameNode}
        onMove={effect.moveNode}
        onDelete={effect.deleteNode}
      />
    </Container>
  );
}
