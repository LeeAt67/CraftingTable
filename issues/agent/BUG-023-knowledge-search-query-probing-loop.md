# BUG-023 概览提问触发 `knowledge_search` 逐词试探并耗尽工具调用上限

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-21 |
| 发现方式 | 页面真实模型复现 |
| 影响版本 | `e279d66` |
| 当前分支 | `docs/knowledge-base-requirement` |
| 修复提交 | 待提交 |

## S — 背景（Situation）

Agent Gateway 在 `apps/agent-gateway/src/tools/knowledge.ts` 中只注册了
`knowledge_search` 工具，模型输入只有一个必填字符串 `query`，固定以
`mode=hybrid`、`limit=5` 调用知识服务的 `POST /v1/search`。`knowledge` skill
的说明只要求加载 skill、引用来源、低置信时说明证据不足，没有说明检索工具
不能枚举知识库，也没有限制模型可以发起多少次检索。

`packages/agent-core/src/policies.ts` 默认 `maxToolCalls=16`，超出后
Run 以 `Run exceeded maxToolCalls=16` 结束。

## T — 期望（Task）

1. 用户问“知识库里面有什么”这类概览问题时，Agent 能列出当前已索引来源的
   标题和路径，并说明列表是否被截断；不应靠猜测关键词反复检索。
2. 模型不得把 `knowledge_search` 当作枚举工具；通配符、纯标点、单字符、
   通用停用词等无意义探测应在 Gateway 被直接拒绝，不发出网络请求。
3. 每个用户问题最多调用两次 `knowledge_search`；空结果或
   `lowConfidence=true` 时停止检索并说明证据不足。
4. 正常知识问答（例如“部署失败怎么排查”）继续返回带来源引用的回答。

依据：[独立知识库服务设计 §6.3、§7.2](../../docs/superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md)。

## A — 复现（Action）

1. 启动知识服务 `127.0.0.1:3003`、主 API `127.0.0.1:3101`、Agent Gateway
   `127.0.0.1:3002` 与前端 `127.0.0.1:5175`，知识库中已索引 3 篇文档。
2. 在 Agent 会话中发送“知识库里面有什么”。
3. 等待 Run 结束，观察工具卡片与终态错误。

证据会话：`44aa684b-b6e3-4af9-add3-4ff4b8c84abd`。

## R — 实际（Result）

模型加载 `knowledge` skill 后连续调用 `knowledge_search`，查询依次为
`*`、`的`、`a`、`e`、`o`、`i`、`。`、`：`、`1`、`the`、`and`、`for`、
`with`、`how`、`project`。除 `and` 命中 1 条外其余均为空，界面最终显示：

```text
Run exceeded maxToolCalls=16
```

其中多次空结果同时带有 `lowConfidence: true` 与
`SEMANTIC_NOT_CONFIGURED`，模型没有停止，而是继续换词试探。

## 根因

- `knowledge` skill 与 `knowledge_search` 工具描述没有说明“检索不是列举”，
  也没有禁止通配符、单字符和停用词试探，没有空结果停止条件。
- Gateway 与知识服务没有提供列出已索引来源的能力，模型只能用 `query="*"`
  等试探来回答概览问题。
- `knowledge_search` 对无信息量的 `query` 不做校验，直接请求知识服务并返回
  `status=ok` 的空结果，模型无法从结果中判断这是无效探测。

## 修复建议

- 知识服务新增只读 `GET /v1/sources`，返回可检索来源的元数据与
  `total`、`limit`、`truncated`。
- Agent Gateway 新增 `knowledge_list` 工具并加入 `knowledge` skill；
  Skill 明确概览问题调用 `knowledge_list`、检索最多两次、空结果或低置信停止。
- `knowledge_search` 在 Gateway 侧校验 `query`，拒绝空查询、纯通配符/标点、
  有效字母或数字少于 2 个、以及全部由常见停用词组成的查询，返回
  `{status: "invalid_query", retryable: false, message}` 且不发出网络请求。

## 验证方式

```powershell
go -C services/knowledge test ./...
pnpm vitest run apps/agent-gateway/src/tools/knowledge.test.ts
pnpm typecheck
```

真实链路回归：在 `127.0.0.1:5175` 的 Agent 会话发送“知识库里面有什么”，
应完成并列出已索引文档；再发送“部署失败怎么排查”，应命中来源并引用。

## 关联

- [独立知识库服务设计 §6.3、§7.2](../../docs/superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md)
- [RAG 检索质量设计](../../docs/superpowers/specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md)
- `issues/agent/BUG-008-cancel-final-state-refresh-race.md`

## 修复记录

- 知识服务新增 `GET /v1/sources`（`domain.IndexedSource`、`store.ListIndexedSources`、
  `app.Service.ListSources`、`httpapi.Controller.sources`），只列出可检索的已索引来源，
  `limit` 默认 20、上限 50，返回 `items/total/limit/truncated`。
- Gateway 新增只读工具 `knowledge_list` 并加入 `knowledge` skill；
  `knowledge_search` 在 Gateway 侧拒绝空查询、纯通配符或标点、有效字母或数字少于 2 个、
  以及全部由常见停用词组成的查询，返回 `status=invalid_query` 且不发起请求。
- Skill 说明明确概览问题调用一次 `knowledge_list`、`knowledge_search` 每个用户问题最多
  两次、空结果或 `lowConfidence=true` 时停止检索并说明证据不足。
- 门禁结果：`go -C services/knowledge test ./... -count=1`（含
  `KNOWLEDGE_TEST_DATABASE_URL` 指向真实 PostgreSQL/pgvector）通过；
  `go -C services/knowledge build ./...`、`vet ./...` 通过；
  `pnpm test:gateway` 92 passed / 1 skipped（`knowledge.test.ts` 26 passed）；
  `pnpm typecheck`、`go build ./...`、`go vet ./...`、`pnpm test:go`、`pnpm test`
  （358 passed / 1 skipped）、`git diff --check` 通过。
- 真实链路回归：会话 `570592c5-408a-4253-832b-0f5c294b9c7f` 中提问“知识库里面有什么”，
  模型只调用 1 次 `knowledge_list` 并列出 3 篇文档，`run-finish.status=completed`；
  追问“请根据我的知识库回答：部署失败最常见的原因和排查步骤是什么？”只调用 1 次
  `knowledge_search`，命中《部署故障排查手册》并正确引用。
- 完整门禁：`pnpm test:e2e` 52 passed / 4 skipped（2026-12-21）。
- 修复提交：待用户确认后提交。
