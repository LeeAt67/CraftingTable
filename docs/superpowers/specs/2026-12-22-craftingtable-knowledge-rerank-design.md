# CraftingTable 知识检索 Rerank 设计

日期：2026-12-22
状态：已实现
关联需求：[K-10](../../requirements.md)
相关设计：[RAG 检索质量设计](./2026-12-21-craftingtable-knowledge-rag-quality-design.md)

## 1. 意图

知识服务已经具备混合召回、质量控制与本地分档排序，但同一档内仍按 RRF 或文本阶段顺序排列。对需要理解问句与候选关系的查询，可以在不改变召回集合的前提下增加一次可选的文本重排，让最相关的证据排到前面。

Reranker 是可选增强，不是基础检索的依赖。未配置时服务保持当前行为且不产生外呼；配置后失败也不能破坏已经完成的全文、向量和质量控制结果。

## 2. 范围

纳入：

- 质量层过滤、去重和每来源限流之后的融合候选重排。
- 通用 HTTP rerank provider，调用 `POST {baseUrl}/rerank`。
- 请求超时、响应校验、失败降级和调用方取消传播。
- `RetrievalVersion` 升级与降级告警。

不纳入：

- 新增数据库表、迁移、索引或持久化重排分数。
- 浏览器直接调用 reranker、模型生成 endpoint、API Key 或 provider 配置。
- 把词法、向量、重排原始分数暴露给 API、前端或 Agent。
- 自动下载模型、本地推理运行时或新的模型供应商 SDK。
- 改变全文/向量召回阶段、质量阈值、去重规则和每来源数量上限。

## 3. 配置与数据外发

默认配置：

| 配置 | 默认值 | 约束 |
| --- | --- | --- |
| `KNOWLEDGE_RERANK_PROVIDER` | `none` | 允许 `none` 或 `http` |
| `KNOWLEDGE_RERANK_BASE_URL` | 空 | 启用时必填；远程地址必须使用 HTTPS，仅 loopback 允许 HTTP |
| `KNOWLEDGE_RERANK_API_KEY` | 空 | 可选；只从服务端环境变量或密钥存储读取 |
| `KNOWLEDGE_RERANK_MODEL` | 空 | 启用时必填 |
| `KNOWLEDGE_RERANK_TIMEOUT` | `3s` | 必须为正时长 |

`none` 会清空 reranker 的 endpoint、密钥和模型，确保未显式启用时不发生外呼。启用后发送给 reranker 的内容是查询文本，以及候选的标题、标题层级和正文；因此配置和运行文档必须明确说明这一外发边界。

endpoint、模型和 API Key 不得返回浏览器、写入知识数据库、进入 Agent 提示或日志。

## 4. Provider 契约

`app.Searcher` 依赖一个最小接口：

```go
type Provider interface {
    Rerank(ctx context.Context, query string, documents []string) ([]float64, error)
}
```

HTTP provider 发送：

```json
{
  "model": "rerank-model",
  "query": "部署失败如何排查",
  "documents": [
    "候选一标题\n标题层级\n候选一正文",
    "候选二标题\n标题层级\n候选二正文"
  ],
  "top_n": 2
}
```

响应：

```json
{
  "results": [
    { "index": 1, "relevance_score": 0.91 },
    { "index": 0, "relevance_score": 0.42 }
  ]
}
```

响应必须包含与输入数量相同的唯一 index，且每个 relevance_score 为有限数值。响应过大、JSON 无效、数量不符、index 重复或越界、分数非有限值都属于 `invalid_response`。

## 5. 排序流程

1. 对文本或融合结果执行现有 K-05 质量控制：噪声过滤、相关度下限、稳定分档、正文去重、每来源 chunk 上限。
2. 取本地排序前 `max(limit, 20)` 个合格候选作为一个重排窗口；候选数量不足时取全部。
3. 若配置 reranker 且窗口至少有两个候选，发送查询和候选文本。
4. 成功时按 relevance_score 降序稳定排序窗口；分数相同保持本地顺序。窗口之外的剩余候选保持原顺序附加在后，再截断到请求的 `limit`。
5. 失败时完全保留本地顺序，并在结果 `warnings` 中加入 `RERANK_UNAVAILABLE`。
6. 最终截断后按现有规则计算 `lowConfidence`，不把 rerank 分数当作证据置信度。

候选文本使用标题、标题层级、正文依次拼接，保持与 Embedding 输入接近但不共享缓存或 profile。重排不改变候选的 snippet、来源字段、stale 标记或 coverage。

## 6. 失败语义

| 场景 | 行为 |
| --- | --- |
| 未配置 reranker | 不调用 provider，无重排告警 |
| 候选少于两个 | 不调用 provider |
| 网络错误、超时、429、5xx、非 2xx、无效响应 | 保留本地排序，追加 `RERANK_UNAVAILABLE` |
| 调用方请求上下文取消或超时 | 返回该取消错误，不伪装成成功降级 |
| 基础文本或向量数据库查询失败 | 保持既有 503 语义，不进入重排 |

`RERANK_UNAVAILABLE` 是建议性告警，不改变 HTTP 状态码。API 响应不返回任何 rerank 原始分数。

## 7. 版本与兼容

`domain.RetrievalVersion` 升级为 `4`，因为启用 reranker 后会改变可观察的结果顺序。HTTP 请求、响应信封和现有警告结构不变，只新增一个可能出现的 warning code。

## 8. 验收

1. 默认配置下 `KNOWLEDGE_RERANK_PROVIDER=none`，搜索不调用 reranker，不出现重排告警。
2. HTTP provider 请求包含 model、query、documents 和 top_n，响应按 index 映射为输入位置分数。
3. 质量层拒绝、去重或每来源限流掉的候选不会进入 reranker。
4. 成功重排只改变窗口顺序，并列分数保持本地稳定顺序，结果仍截断到 limit。
5. provider 网络、超时、限流、服务端或响应校验失败时保留本地顺序，并返回 `RERANK_UNAVAILABLE`。
6. 调用方 context 取消时搜索返回取消错误，不返回降级成功。
7. 未配置或循环地址不传密钥；远程 HTTP rerank endpoint 被配置校验拒绝。
8. 所有既有检索测试通过，`RetrievalVersion` 为 `4`，`git diff --check` 通过。
