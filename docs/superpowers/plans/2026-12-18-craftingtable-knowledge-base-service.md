# CraftingTable Knowledge Base Service Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现独立的 PostgreSQL + pgvector 知识库服务，并把 Documents 内容检索与只读 Agent 工具接入 CraftingTable。

**Architecture:** 在 `services/knowledge/` 建立独立 Go module，通过只读 SourceConnector 拉取来源，把 Markdown 切块后写入 PostgreSQL `tsvector` 与 `pgvector`，用 RRF 合并全文和向量召回。根服务只通过 HTTP 调用知识服务并向浏览器、Agent Gateway 暴露既有边界内的接口。

**Tech Stack:** Go 1.26、pgx/v5、PostgreSQL、pgvector、goldmark GFM、TypeScript、Zustand、Vitest、Go testing。

**Spec:** [CraftingTable 独立知识库服务设计](../specs/2026-12-18-craftingtable-knowledge-base-service-design.md)

## Global Constraints

- 知识服务 HTTP 只监听 `127.0.0.1`，浏览器不持有知识服务令牌。
- Embedding 默认关闭；未显式配置时不产生任何外呼。
- 不新增或修改 CraftingTable 主库迁移、Agent Event、MessagePart 或 ToolInvocation 语义。
- 知识服务不保存整篇正文，不执行模型总结、蒸馏、图谱或多租户逻辑。
- 查询进入 PostgreSQL 前必须经过 Go 规范化并生成受控 `tsquery`，不能拼接用户操作符。
- `pgvector` 扩展缺失时迁移和启动 fail fast；数据库或检索失败不能伪装成空结果。
- 推送内容不得包含内部公司、项目、域名、仓库路径或内部服务名。
- 后续实现改动留在当前 worktree，不在用户明确要求前提交或推送。

## Review Focus

- 纯标点查询应返回 `200` 空结果且不调用 Embedding；空白查询返回 `400 INVALID_QUERY`。
- Connector 网络失败、非 2xx 或部分分页不得被解释为删除；只有完整成功扫描才能删除。
- 路径变化不能重新切块或 Embedding；标题变化不能重新切块；正文 revision 变化才重新 `Open`。
- 旧 profile、维度不符、已删除来源或旧 revision 的向量不得进入候选。
- PostgreSQL、全文索引和向量查询失败必须返回 `503`，不能返回正常空列表；只有可选查询 Embedding 失败才降级到 `mode=text`。

---

### Task 1: 独立 Go module、领域契约与确定性切块

**Files:**
- Create: `services/knowledge/go.mod`
- Create: `services/knowledge/internal/domain/types.go`
- Create: `services/knowledge/internal/domain/errors.go`
- Create: `services/knowledge/internal/retrieval/tokenize.go`
- Create: `services/knowledge/internal/retrieval/tokenize_test.go`
- Create: `services/knowledge/internal/retrieval/chunk.go`
- Create: `services/knowledge/internal/retrieval/chunk_test.go`

**Interfaces:**
- Produces: `domain.SourceRef`, `domain.SourceChange`, `domain.ScanPage`, `domain.ConnectorError`, `domain.SearchRequest`, `domain.SearchResult`, coverage/warning/status types.
- Produces: `retrieval.NormalizeTokens(text string) []string`, `retrieval.BuildTSQuery(tokens []string) string`, `retrieval.ChunkDocument(sourceID, version string, content []byte) []domain.Chunk`.

- [x] **Step 1:** 写规范化与切块的失败测试，覆盖 NFKC、大小写、中文重叠二元切分、单汉字、英文/中英混合、拒绝原始 SQL 操作符，以及 GFM 代码围栏、表格、标题路径、UTF-8 字节偏移、空文档、超长代码块、同输入确定性 ID。
- [x] **Step 2:** 运行 `go -C services/knowledge test ./internal/retrieval`，确认因包和接口尚不存在而失败。
- [x] **Step 3:** 创建独立 module 和领域类型；用 `golang.org/x/text` 做 NFKC/折叠，用 `goldmark` + GFM AST 切块，目标 800 Unicode 字符、硬上限 1200，代码块/表格超限按行切分。
- [x] **Step 4:** 运行 `go -C services/knowledge test ./internal/retrieval ./internal/domain`，确认全部通过。

### Task 2: Connector 端口、Documents connector 与 Extractor

**Files:**
- Create: `services/knowledge/internal/connector/connector.go`
- Create: `services/knowledge/internal/connector/registry.go`
- Create: `services/knowledge/internal/connectordoc/client.go`
- Create: `services/knowledge/internal/connectordoc/client_test.go`
- Create: `services/knowledge/internal/extract/extractor.go`
- Create: `services/knowledge/internal/extract/extractor_test.go`
- Create: `services/knowledge/internal/connector/contract_test.go`

**Interfaces:**
- Consumes: `domain.SourceChange`, `domain.ScanPage`, `domain.ConnectorError`.
- Produces: `connector.SourceConnector { ID() string; Kind() string; Scan(context.Context, string) (domain.ScanPage, error); Open(context.Context, domain.SourceRef, string) (domain.SourceContent, error) }`.
- Produces: `connectordoc.New(baseURL, internalToken, httpClient)` and `extract.New()`.

- [x] **Step 1:** 写失败测试覆盖 manifest 路径构造、200/非 2xx/坏 JSON、版本竞争、单篇 404 不删除、synthetic cursor 差异、空正文、MIME 不支持、大小上限，以及 `Open` 返回 revision 不一致。
- [x] **Step 2:** 运行 `go -C services/knowledge test ./internal/connector ./internal/connectordoc ./internal/extract`，确认失败。
- [x] **Step 3:** 实现 connector registry、Documents HTTP connector 和 Markdown/plain-text Extractor；错误只映射为规范分类，不解析供应商字符串。
- [x] **Step 4:** 运行上述测试，确认全绿。

### Task 3: Embedding profile 与 OpenAI-compatible adapter

**Files:**
- Create: `services/knowledge/internal/embedding/provider.go`
- Create: `services/knowledge/internal/embedding/profile.go`
- Create: `services/knowledge/internal/embedding/openai_compatible.go`
- Create: `services/knowledge/internal/embedding/embedding_test.go`

**Interfaces:**
- Produces: `embedding.Provider { Embed(context.Context, []string) ([][]float32, error) }`.
- Produces: `embedding.Profile`、`embedding.BuildProfile(config) (Profile, error)`、`embedding.Input(title string, headingPath []string, content string) string`、`embedding.HashInput(string) string`.
- Produces: `embedding.NewOpenAICompatible(config, httpClient)`。

- [x] **Step 1:** 写失败测试覆盖 profile 稳定性、密钥不影响摘要、模型/维度/endpoint/模板变化改变 profile、输入拼接确定顺序、HTTPS/loopback 规则、维度不符、429/5xx、响应大小与取消。
- [x] **Step 2:** 运行 `go -C services/knowledge test ./internal/embedding`，确认失败。
- [x] **Step 3:** 实现 provider 端口、profile 和受限 HTTP adapter；不记录 endpoint 凭证、输入正文或向量。
- [x] **Step 4:** 运行测试，确认全绿。

### Task 4: PostgreSQL 模型、迁移与 pgvector/tsvector 持久化

**Files:**
- Create: `services/knowledge/internal/store/migrations/001_knowledge.sql`
- Create: `services/knowledge/internal/store/migrate.go`
- Create: `services/knowledge/internal/store/postgres.go`
- Create: `services/knowledge/internal/store/postgres_integration_test.go`

**Interfaces:**
- Consumes: `domain.*`、`retrieval.NormalizeTokens`、`retrieval.BuildTSQuery`。
- Produces: 迁移账本、`knowledge_connectors`、`knowledge_sources`、`knowledge_jobs`、`knowledge_chunks`、`knowledge_embeddings`、`knowledge_meta`。
- Produces: 扫描应用、任务认领（`FOR UPDATE SKIP LOCKED`）、完整事务替换 chunks、失败退避、embedding 缓存、覆盖率聚合、受控全文查询与 `embedding <=> $query::vector` 查询。

- [x] **Step 1:** 写集成测试（仅在 `KNOWLEDGE_TEST_DATABASE_URL` 存在时运行）覆盖缺少 `vector` 失败、幂等迁移、重复扫描、同 kind 活动任务唯一、过期租约回收、完整事务替换、删除不可召回、profile/维度过滤、RRF 所需候选查询。
- [x] **Step 2:** 在没有测试库时运行 `go -C services/knowledge test ./internal/store`，确认单元层通过且集成用例明确 skip；有测试库时执行迁移与查询用例。
- [x] **Step 3:** 实现 SQL migration 和 pgxpool store；启动检查 `vector` 扩展和 schema 读写权限。
- [x] **Step 4:** 运行 store 测试或记录缺少 PostgreSQL/pgvector 的未闭环验证。

### Task 5: 应用用例、同步、worker 与 RRF 混合检索

**Files:**
- Create: `services/knowledge/internal/app/search.go`
- Create: `services/knowledge/internal/app/search_test.go`
- Create: `services/knowledge/internal/app/sync.go`
- Create: `services/knowledge/internal/app/worker.go`
- Create: `services/knowledge/internal/app/worker_test.go`
- Create: `services/knowledge/internal/app/status.go`

**Interfaces:**
- Consumes: connector/extractor/embedding/retrieval/store 的全部端口。
- Produces: `Search(ctx, domain.SearchRequest) (domain.SearchResult, error)`。
- Produces: `SyncConnector(ctx, connectorID) error`、`RunWorker(ctx)`、`Status(ctx)`、`Retry(...)`、`Rebuild(...)`。

- [x] **Step 1:** 写失败测试覆盖：文本通道 OR 召回、向量通道候选、RRF `1/(60+rank)` 去重稳定排序、四类 semantic 状态、查询 embed 失败降级、显式 `mode=text` 不调用 provider、Connector disabled/auth_revoked 拒绝、index/embed 分离、title/path/revision 差异语义、重试 1/5/30 秒、重复 sync 合并。
- [x] **Step 2:** 运行 `go -C services/knowledge test ./internal/app`，确认失败。
- [x] **Step 3:** 实现搜索用例、同步协调器、index/embed worker 和状态聚合。
- [x] **Step 4:** 运行测试，确认全绿。

### Task 6: 知识服务 HTTP API、配置、生命周期与本地运行脚本

**Files:**
- Create: `services/knowledge/internal/httpapi/controller.go`
- Create: `services/knowledge/internal/httpapi/controller_test.go`
- Create: `services/knowledge/cmd/knowledged/main.go`
- Create: `services/knowledge/internal/config/config.go`
- Create: `compose.knowledge.yaml`
- Modify: `.env.example`
- Modify: `package.json`

**Interfaces:**
- Produces: `/healthz`、`/v1/status`、`/v1/connectors`、`/v1/search`、`/v1/sync`、`/v1/retry`、`/v1/rebuild`。
- Produces: `{data}`/`{error}` 信封、Bearer 恒定时间鉴权、稳定错误码和 202 幂等控制接口。

- [x] **Step 1:** 写 HTTP 失败测试覆盖认证、空白/超长/非法 mode/limit、connector 404/409/source 400、503、信封与会话错误码。
- [x] **Step 2:** 运行 `go -C services/knowledge test ./internal/httpapi ./internal/config`，确认失败。
- [x] **Step 3:** 实现 controller、config、主进程与 compose/package/env 配置；数据库不可达时保持 degraded，扩展缺失迁移 fail fast。
- [x] **Step 4:** 运行 `go -C services/knowledge test ./...`、`go -C services/knowledge build ./...`、`go -C services/knowledge vet ./...`。

### Task 7: CraftingTable 内部 Documents API、BFF 与根服务接入

**Files:**
- Create: `server/internal/knowledge/client.go`
- Create: `server/internal/knowledge/controller.go`
- Create: `server/internal/knowledge/internal_controller.go`
- Create: `server/internal/knowledge/client_test.go`
- Create: `server/internal/knowledge/controller_test.go`
- Modify: `server/cmd/craftingtabled/main.go`
- Modify: `.env.example`

**Interfaces:**
- Produces: `GET /internal/knowledge/manifest`、`GET /internal/knowledge/documents/{id}`。
- Produces: `POST /api/v1/knowledge/search`、`GET /api/v1/knowledge/status`、`POST /api/v1/knowledge/sync`、`POST /api/v1/knowledge/retry`。
- Produces: `knowledge.Client`，只由服务端读取 `KNOWLEDGE_SERVICE_URL` 与 `KNOWLEDGE_INTERNAL_TOKEN`。

- [x] **Step 1:** 写失败测试覆盖内部令牌、manifest 天数/文档正文、BFF 固定 `connectorId=documents`、连接错误映射 503 `KNOWLEDGE_UNAVAILABLE`、状态透传和控制接口。
- [x] **Step 2:** 运行 `go test ./server/internal/knowledge`，确认失败。
- [x] **Step 3:** 实现两边 HTTP adapter 并在主进程注册；不修改现有 `GET /api/v1/docs/search` 标题检索合同。
- [x] **Step 4:** 运行 `go test ./server/internal/knowledge ./server/internal/docs`、`go build ./...`、`go vet ./...`。

### Task 8: 前端 Knowledge Model、Store、Effect 与侧边栏降级

**Files:**
- Create: `src/models/knowledgeContracts.ts`
- Create: `src/models/apiKnowledgeModel.ts`
- Create: `src/models/fakeKnowledgeModel.ts`
- Create: `src/models/knowledgeModel.ts`
- Modify: `src/models/docContracts.ts`
- Modify: `src/controllers/stores/docsStore.ts`
- Modify: `src/controllers/effects/useDocsEffect.ts`
- Modify: `src/components/docs/docSidebar.tsx`
- Test: `tests/e2e/unit/docs/knowledge*`, plus existing docs unit tests

**Interfaces:**
- Consumes: BFF `search/status/sync/retry` 信封与稳定错误码。
- Produces: `KnowledgeModel`、`DocSearchHit` 可选 `snippet/stale/retrievalMode/semanticState`、知识状态与搜索提示 Store 状态。

- [x] **Step 1:** 写失败测试覆盖 300ms 防抖、过期响应丢弃、按 source 去重、partial 空结果回退标题、503/网络错误回退、complete 空不回退、hybrid 降级提示、语义 partial 提示、状态加载与 retry、Embedding 失败区分。
- [x] **Step 2:** 运行 `pnpm vitest run tests/e2e/unit/docs`，确认新用例失败。
- [x] **Step 3:** 实现 Model/Store/Effect/Sidebar，保持 View→Effect→Model 和文本安全展示，不改标题检索 API。
- [x] **Step 4:** 运行 docs Vitest 与 `pnpm typecheck`。

### Task 9: Agent `knowledge_search` 工具与 Skill

**Files:**
- Create: `apps/agent-gateway/src/tools/knowledge.ts`
- Create: `apps/agent-gateway/src/tools/knowledge.test.ts`
- Modify: `apps/agent-gateway/src/config.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: 只读 tool `knowledge_search`，输入仅 `{query: string}`，固定 hybrid + limit 5，输出 `status=ok|unavailable`、retrievalMode、items、coverage、warnings。
- Produces: `knowledge` Skill。

- [x] **Step 1:** 写失败测试覆盖模型 Schema 为扁平 object 且无 `anyOf/oneOf`、固定参数、服务 503/超时/取消/参数错误/ToolInvocation 结果形状、正文提示注入不改变工具权限。
- [x] **Step 2:** 运行 `pnpm vitest run apps/agent-gateway/src/tools/knowledge.test.ts`，确认失败。
- [x] **Step 3:** 实现工具、配置与 Skill 注册，保持现有 ToolExecutor 错误码协议不变。
- [x] **Step 4:** 运行 gateway Vitest 与 `pnpm typecheck`。

### Task 10: 完整门禁与证据收口

**Files:**
- Modify: `docs/superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md` only if verification reveals a design correction.
- Modify: `docs/requirements.md` only for verified status changes.

- [x] **Step 1:** 运行 `go -C services/knowledge test ./...`、`go -C services/knowledge build ./...`、`go -C services/knowledge vet ./...`。
- [x] **Step 2:** 运行 `go build ./...`、`go vet ./...`、`pnpm test:go`。
- [x] **Step 3:** 运行相关 Vitest、`pnpm typecheck`、`pnpm test:e2e`、`git diff --check`。
- [x] **Step 4:** 若环境存在 `KNOWLEDGE_TEST_DATABASE_URL`，运行 pgvector 集成测试并记录证据；否则明确列为未闭环项，不能把 skip 写成通过。
- [x] **Step 5:** 汇总实际文件、测试结果与未闭环项，不提交或推送。
