export type KnowledgeRetrievalMode = "text" | "hybrid";

export type KnowledgeSemanticState =
  | "disabled"
  | "pending"
  | "processing"
  | "ready"
  | "partial"
  | "failed"
  | "complete"
  | "unavailable";

export type KnowledgePathSegment = {
  id: string;
  title: string;
};

export type KnowledgeSearchItem = {
  chunkId: string;
  connectorId: string;
  sourceKind: string;
  externalId: string;
  title: string;
  path: KnowledgePathSegment[];
  mimeType: string;
  headingPath: string[];
  snippet: string;
  content: string;
  sourceRevision: string;
  sourceUpdatedAt: string;
  indexedAt: string | null;
  stale: boolean;
};

export type KnowledgeSemanticCoverage = {
  state: KnowledgeSemanticState;
  coveredChunkCount: number;
  eligibleChunkCount: number;
  pendingCount: number;
  failedCount: number;
};

export type KnowledgeCoverage = {
  state: "complete" | "partial";
  pendingCount: number;
  failedCount: number;
  semantic: KnowledgeSemanticCoverage;
};

export type KnowledgeWarning = {
  code: string;
  message: string;
};

export type KnowledgeSearchResult = {
  query: string;
  requestedMode: KnowledgeRetrievalMode;
  retrievalMode: KnowledgeRetrievalMode;
  items: KnowledgeSearchItem[];
  coverage: KnowledgeCoverage;
  warnings: KnowledgeWarning[];
  lowConfidence: boolean;
};

export type KnowledgeConnectorSummary = {
  id: string;
  kind: string;
  displayName: string;
  status: string;
  enabled: boolean;
  searchable: boolean;
  lastScanCompletedAt: string | null;
  lastErrorCode?: string;
  sourceCount: number;
};

export type KnowledgeEmbeddingSummary = {
  id: string;
  provider: string;
  model: string;
  dimensions: number;
  configured: boolean;
  coveredChunkCount: number;
  eligibleChunkCount: number;
  pendingChunkCount: number;
  failedChunkCount: number;
  errorCode?: string;
};

export type KnowledgeStatus = {
  service: "ok" | "degraded";
  indexVersion: string;
  chunkerVersion: string;
  retrievalVersion: string;
  sources: {
    pending: number;
    processing: number;
    ready: number;
    failed: number;
    deleted: number;
  };
  jobs: {
    queued: number;
    running: number;
    failed: number;
  };
  embedding: KnowledgeEmbeddingSummary;
  connectors: KnowledgeConnectorSummary[];
  worker: {
    lastHeartbeatAt: string | null;
    activeJobs: number;
  };
};

export type SearchNoticeCode =
  | "INDEX_PARTIAL"
  | "TITLE_ONLY_FALLBACK"
  | "KEYWORD_ONLY"
  | "SEMANTIC_PARTIAL";

export const SEARCH_NOTICE_TEXT: Record<SearchNoticeCode, string> = {
  INDEX_PARTIAL: "索引更新中，结果可能不完整",
  TITLE_ONLY_FALLBACK: "内容索引暂不可用，当前仅搜索标题",
  KEYWORD_ONLY: "当前仅关键词检索",
  SEMANTIC_PARTIAL: "语义检索结果尚不完整",
};

export interface KnowledgeModel {
  search(input: {
    query: string;
    mode?: KnowledgeRetrievalMode;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<KnowledgeSearchResult>;
  status(input?: { signal?: AbortSignal }): Promise<KnowledgeStatus>;
  sync(): Promise<{ accepted: number }>;
  retry(input?: {
    sourceId?: string;
    kind?: "index" | "embed";
  }): Promise<{ accepted: number }>;
}
