# CraftingTable Knowledge Retrieval Rerank Implementation Plan

日期：2026-12-22
状态：已交付
关联需求：K-10
设计：[知识检索 Rerank 设计](../specs/2026-12-22-craftingtable-knowledge-rerank-design.md)

## Global Constraints

- 采用 SDD + TDD，每个任务先写失败测试再实现。
- 不新增数据库迁移、表或持久化 rerank 分数。
- 不把原始分数、provider 配置或密钥暴露给浏览器、Agent 或日志。
- 未配置 reranker 时不得产生外呼。
- 保持现有全文、向量、质量和 Agent 工具契约。
- 不提交、推送或合并，等待用户明确确认。

## Task 1: Provider 与配置

Files:

- Create `services/knowledge/internal/rerank/provider.go`
- Create `services/knowledge/internal/rerank/http.go`
- Create `services/knowledge/internal/rerank/http_test.go`
- Modify `services/knowledge/internal/config/config.go`
- Modify `services/knowledge/internal/config/config_test.go`
- Modify `services/knowledge/cmd/knowledged/main.go`
- Modify `.env.example`

- [x] 添加失败测试覆盖默认关闭、启用校验、HTTPS/loopback 规则、密钥不回显，以及 HTTP 请求/响应映射和错误分类。
- [x] 实现最小 Provider 接口与 HTTP provider。
- [x] 接入配置与进程装配，默认 `none` 不创建 provider。

## Task 2: 搜索质量层重排

Files:

- Modify `services/knowledge/internal/app/search.go`
- Modify `services/knowledge/internal/app/search_test.go`
- Modify `services/knowledge/internal/app/quality.go`
- Modify `services/knowledge/internal/app/quality_test.go`
- Modify `services/knowledge/internal/domain/types.go`
- Modify `services/knowledge/internal/app/status_test.go`

- [x] 添加失败测试覆盖成功重排、质量过滤后候选才进入窗口、窗口大小、稳定并列、失败降级、取消传播和未配置零调用。
- [x] 拆分质量层的“合格候选排序”和“按 limit 截断/低置信计算”。
- [x] 在质量层之后、limit 截断之前接入可选 rerank 窗口。
- [x] 将 `RetrievalVersion` 升级为 `4`。

## Task 3: 对外契约与文档

Files:

- Modify `apps/agent-gateway/src/tools/knowledge.ts`
- Modify `apps/agent-gateway/src/tools/knowledge.test.ts`
- Modify `docs/requirements.md`
- Modify `docs/superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md`
- Modify `docs/superpowers/specs/2026-12-22-craftingtable-knowledge-rerank-design.md`
- Modify this plan

- [x] 验证 `knowledge_search` 原样透传 `RERANK_UNAVAILABLE` 告警，并让 Skill 说明该降级。
- [x] 更新知识服务主设计中的 reranker 边界、配置和扩展位。
- [x] 全部门禁通过后将 K-10 与计划状态改为已实现/已交付。

## Task 4: 验证门禁

- [x] `go -C services/knowledge test ./... -count=1`
- [x] `go -C services/knowledge build ./...`
- [x] `go -C services/knowledge vet ./...`
- [x] `pnpm vitest run apps/agent-gateway/src/tools/knowledge.test.ts`
- [x] `pnpm typecheck`
- [x] `pnpm test:knowledge`
- [ ] 如环境提供测试数据库，运行 PostgreSQL/pgvector 集成测试；否则明确记录跳过。本次 `KNOWLEDGE_TEST_DATABASE_URL` 未配置，未执行。
- [x] `git diff --check`

## 交付记录

2026-12-22 已完成：

- 新增可选 `http` reranker provider，支持模型、endpoint、密钥、超时配置；默认 `none` 不外呼，远程地址要求 HTTPS，仅 loopback 允许 HTTP。
- 质量层拆分为“全部合格候选”和“按 limit 截断/计算低置信”；rerank 只作用于质量过滤、去重、每来源限流后的前 `max(limit, 20)` 个候选，稳定处理同分。
- provider 网络、超时、限流、服务端或响应校验失败时保留本地顺序并返回 `RERANK_UNAVAILABLE`；调用方取消继续返回取消错误。
- `knowledge_search` 原样透传告警，Skill 要求说明本地降级排序；`RetrievalVersion` 升级为 `4`。
- 通过：知识服务 `go test ./... -count=1`、`go build ./...`、`go vet ./...`；`pnpm test:gateway`（114 passed / 2 skipped）；`pnpm typecheck`；相关 Vitest（84 passed）；`pnpm test:go`；根 `go build ./...`、`go vet ./...`；`git diff --check`。
- 未闭环：`KNOWLEDGE_TEST_DATABASE_URL` 未设置，PostgreSQL/pgvector 集成测试未执行；未配置真实 reranker endpoint 做真实外呼验证。
