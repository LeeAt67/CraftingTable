import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { useDocsStore } from "@/controllers/stores/docsStore";
import type {
  DocNodeKind,
  DocSearchHit,
  DocsModel,
} from "@/models/docContracts";
import {
  CONTENT_TOO_LONG_MESSAGE,
  MAX_CONTENT_RUNES,
} from "@/models/docContracts";
import { KnowledgeUnavailableError } from "@/models/apiKnowledgeModel";
import { docsModel } from "@/models/docsModel";
import type {
  KnowledgeModel,
  KnowledgeSearchResult,
  SearchNoticeCode,
} from "@/models/knowledgeContracts";
import { knowledgeModel as defaultKnowledgeModel } from "@/models/knowledgeModel";

type Notifier = {
  success: (message: string) => void;
  error: (message: string) => void;
};

const defaultNotifier: Notifier = {
  success: (message) => toast.success(message),
  error: (message) => toast.error(message),
};

const CONTENT_SAVE_DELAY = 400;
const TITLE_SAVE_DELAY = 600;
const SEARCH_DELAY = 300;

/** 把断网等底层异常转换成用户可读的中文提示。 */
function messageOf(error: unknown) {
  if (!(error instanceof Error)) {
    return "操作失败，请重试";
  }
  const raw = error.message.trim();
  if (
    !raw ||
    /failed to fetch|load failed|networkerror|network request failed/i.test(raw)
  ) {
    return "网络异常，请检查服务是否可用后重试";
  }
  return raw;
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function knowledgeNotices(
  result: KnowledgeSearchResult,
): SearchNoticeCode[] {
  const notices: SearchNoticeCode[] = [];
  if (
    result.coverage.state === "partial" ||
    result.items.some((item) => item.stale)
  ) {
    notices.push("INDEX_PARTIAL");
  }
  if (
    result.requestedMode === "hybrid" &&
    result.retrievalMode === "text"
  ) {
    notices.push("KEYWORD_ONLY");
  }
  if (result.coverage.semantic.state === "partial") {
    notices.push("SEMANTIC_PARTIAL");
  }
  return notices;
}

function dedupeKnowledgeHits(
  result: KnowledgeSearchResult,
): DocSearchHit[] {
  const seen = new Set<string>();
  const hits: DocSearchHit[] = [];
  for (const item of result.items) {
    const key = `${item.connectorId}:${item.externalId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    hits.push({
      id: item.externalId,
      kind: "document",
      title: item.title,
      parentId: item.path.at(-1)?.id ?? null,
      path: item.path.map((segment) => segment.title),
      updatedAt: item.sourceUpdatedAt,
      snippet: item.snippet,
      stale: item.stale,
      retrievalMode: result.retrievalMode,
      semanticState: result.coverage.semantic.state,
    });
  }
  return hits;
}

export function createDocsEffect(
  model: DocsModel,
  notify: Notifier = defaultNotifier,
  knowledge: KnowledgeModel = defaultKnowledgeModel,
) {
  let contentTimer: ReturnType<typeof setTimeout> | null = null;
  let titleTimer: ReturnType<typeof setTimeout> | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingSave: { id: string; content: string } | null = null;
  let pendingTitle: { id: string; title: string } | null = null;
  let searchSequence = 0;
  let nodeSequence = 0;
  let saveSequence: Promise<void> = Promise.resolve();
  let contentTooLongNotified = false;

  const loadTree = async () => {
    useDocsStore.getState().setLoading();
    try {
      const nodes = await model.listTree();
      useDocsStore.getState().setTree(nodes);
    } catch (error) {
      const message = messageOf(error);
      useDocsStore.getState().setError(message);
      notify.error(message);
    }
  };

  const openNode = async (id: string) => {
    if (useDocsStore.getState().activeNodeId === id) {
      return;
    }
    await flushSave();

    // 时序守卫：慢响应的旧请求不得覆盖后打开的新文档。
    nodeSequence += 1;
    const sequence = nodeSequence;
    useDocsStore.getState().setNodeLoading();

    try {
      const node = await model.getNode(id);
      if (sequence !== nodeSequence) {
        return;
      }
      useDocsStore.getState().setActiveNode(node);
    } catch (error) {
      if (sequence !== nodeSequence) {
        return;
      }
      const message = messageOf(error);
      useDocsStore.getState().clearActiveNode();
      useDocsStore.getState().setNodeError(message);
      notify.error(message);
    }
  };

  const persistContent = (target: { id: string; content: string }) => {
    saveSequence = saveSequence.then(async () => {
      if (useDocsStore.getState().activeNodeId === target.id) {
        useDocsStore.getState().setSaveStatus("saving");
      }
      try {
        const result = await model.saveContent(target);
        useDocsStore.getState().markSaved({
          id: target.id,
          content: target.content,
          updatedAt: result.updatedAt,
        });
        flushTitleIfPending(target.id);
      } catch (error) {
        const message = messageOf(error);
        if (useDocsStore.getState().activeNodeId === target.id) {
          useDocsStore.getState().setSaveStatus("error");
        }
        notify.error(message);
      }
    });
    return saveSequence;
  };

  const flushPendingTitle = (): Promise<void> | null => {
    if (titleTimer) {
      clearTimeout(titleTimer);
      titleTimer = null;
    }
    const target = pendingTitle;
    pendingTitle = null;
    if (!target) {
      return null;
    }
    return model
      .renameNode({ id: target.id, title: target.title })
      .then((summary) => {
        useDocsStore.getState().replaceSummary(summary);
      })
      .catch((error) => {
        notify.error(messageOf(error));
      });
  };

  const flushSave = async () => {
    if (contentTimer) {
      clearTimeout(contentTimer);
      contentTimer = null;
    }
    const titleFlush = flushPendingTitle();
    const target = pendingSave;
    pendingSave = null;
    if (target) {
      await persistContent(target);
      if (titleFlush) {
        await titleFlush;
      }
      return;
    }
    if (titleFlush) {
      await titleFlush;
    }
    await saveSequence;
  };

  const flushTitleIfPending = (id: string) => {
    if (pendingTitle?.id === id) {
      void flushPendingTitle();
    }
  };

  const applyContentChange = (id: string, content: string) => {
    useDocsStore.getState().setDraftContent(content);
    if ([...content].length > MAX_CONTENT_RUNES) {
      // 超限内容不入队保存，避免持续发送注定被拒绝的请求。
      pendingSave = null;
      if (contentTimer) {
        clearTimeout(contentTimer);
        contentTimer = null;
      }
      if (useDocsStore.getState().activeNodeId === id) {
        useDocsStore.getState().setSaveStatus("too-long");
      }
      if (!contentTooLongNotified) {
        contentTooLongNotified = true;
        notify.error(CONTENT_TOO_LONG_MESSAGE);
      }
      return;
    }
    contentTooLongNotified = false;
    pendingSave = { id, content };
    if (contentTimer) {
      clearTimeout(contentTimer);
    }
    contentTimer = setTimeout(() => {
      contentTimer = null;
      const target = pendingSave;
      pendingSave = null;
      if (target) {
        void persistContent(target);
      }
    }, CONTENT_SAVE_DELAY);
  };

  const applyTitleChange = (id: string, title: string) => {
    useDocsStore.getState().setDraftTitle(title);
    pendingTitle = { id, title };
    if (titleTimer) {
      clearTimeout(titleTimer);
    }
    titleTimer = setTimeout(() => {
      titleTimer = null;
      const target = pendingTitle;
      pendingTitle = null;
      if (!target) {
        return;
      }
      void model
        .renameNode({ id: target.id, title: target.title })
        .then((summary) => useDocsStore.getState().replaceSummary(summary))
        .catch((error) => notify.error(messageOf(error)));
    }, TITLE_SAVE_DELAY);
  };

  const createNode = async (kind: DocNodeKind, parentId: string | null) => {
    try {
      const node = await model.createNode({
        kind,
        parentId,
        clientRequestId: crypto.randomUUID(),
      });
      useDocsStore.getState().setTree([...useDocsStore.getState().nodes, node]);
      return node;
    } catch (error) {
      notify.error(messageOf(error));
      return null;
    }
  };

  const renameNode = async (
    id: string,
    title: string,
    options: { silent?: boolean } = {},
  ) => {
    try {
      const summary = await model.renameNode({ id, title });
      useDocsStore.getState().replaceSummary(summary);
      if (!options.silent) {
        notify.success("已重命名");
      }
      return summary;
    } catch (error) {
      notify.error(messageOf(error));
      return null;
    }
  };

  const moveNode = async (id: string, parentId: string | null) => {
    try {
      const summary = await model.moveNode({ id, parentId });
      useDocsStore.getState().replaceSummary(summary);
      notify.success("已移动");
      return summary;
    } catch (error) {
      notify.error(messageOf(error));
      return null;
    }
  };

  const deleteNode = async (id: string) => {
    try {
      const result = await model.deleteNode(id);
      useDocsStore.getState().removeNodes(result.deletedIds);
      notify.success("已删除");
      return result.deletedIds;
    } catch (error) {
      notify.error(messageOf(error));
      return null;
    }
  };

  const runTitleSearch = async (query: string, sequence: number) => {
    try {
      const page = await model.search({ q: query, limit: 20 });
      if (sequence !== searchSequence) {
        return;
      }
      useDocsStore.getState().setSearchResults(page.items, page.nextCursor);
    } catch (error) {
      if (sequence !== searchSequence || isAbortError(error)) {
        return;
      }
      useDocsStore.getState().setSearchError();
      notify.error(messageOf(error));
    }
  };

  const refreshKnowledgeStatus = () => {
    void knowledge
      .status()
      .then((status) => useDocsStore.getState().setKnowledgeStatus(status))
      .catch(() => undefined);
  };

  const runKnowledgeSearch = async (query: string, sequence: number) => {
    try {
      const result = await knowledge.search({
        query,
        mode: "hybrid",
        limit: 20,
      });
      if (sequence !== searchSequence) {
        return;
      }
      const notices = knowledgeNotices(result);
      useDocsStore.getState().setSearchNotices(notices);
      const hits = dedupeKnowledgeHits(result);
      if (hits.length === 0 && result.coverage.state === "partial") {
        await runTitleSearch(query, sequence);
      } else {
        useDocsStore.getState().setSearchResults(hits, null);
      }
      if (sequence === searchSequence) {
        refreshKnowledgeStatus();
      }
    } catch (error) {
      if (sequence !== searchSequence || isAbortError(error)) {
        return;
      }
      if (error instanceof KnowledgeUnavailableError) {
        useDocsStore.getState().setSearchNotices(["TITLE_ONLY_FALLBACK"]);
        await runTitleSearch(query, sequence);
        return;
      }
      useDocsStore.getState().setSearchError();
      notify.error(messageOf(error));
    }
  };

  const search = (rawQuery: string) => {
    const query = rawQuery.trim();
    useDocsStore.getState().setSearchQuery(rawQuery);

    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (!query) {
      searchSequence += 1;
      useDocsStore.getState().clearSearch();
      return;
    }

    useDocsStore.getState().setSearchNotices([]);
    useDocsStore.getState().setSearchPhase("loading");

    searchTimer = setTimeout(() => {
      searchTimer = null;
      searchSequence += 1;
      void runKnowledgeSearch(query, searchSequence);
    }, SEARCH_DELAY);
  };

  const loadKnowledgeStatus = async () => {
    useDocsStore.getState().setKnowledgeStatusPhase("loading");
    try {
      const status = await knowledge.status();
      useDocsStore.getState().setKnowledgeStatus(status);
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      useDocsStore.getState().setKnowledgeStatusError();
    }
  };

  const retryKnowledge = async (kind?: "index" | "embed") => {
    useDocsStore.getState().setKnowledgeRetryPhase("loading");
    try {
      await knowledge.retry(kind ? { kind } : {});
      useDocsStore.getState().setKnowledgeRetryPhase("ready");
      notify.success("已开始重试");
      await loadKnowledgeStatus();
    } catch (error) {
      useDocsStore.getState().setKnowledgeRetryPhase("error");
      notify.error(messageOf(error));
    }
  };

  const flushSearch = async () => {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
  };

  const dispose = () => {
    void flushSave();
    void flushSearch();
  };

  return {
    loadTree,
    openNode,
    createNode,
    renameNode,
    moveNode,
    deleteNode,
    applyContentChange,
    applyTitleChange,
    flushSave,
    search,
    loadKnowledgeStatus,
    retryKnowledge,
    flushSearch,
    dispose,
  };
}

export function useDocsEffect(model: DocsModel = docsModel) {
  const effect = useMemo(() => createDocsEffect(model), [model]);

  useEffect(() => () => effect.dispose(), [effect]);

  return effect;
}
