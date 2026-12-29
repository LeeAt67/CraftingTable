# Issues

CraftingTable 的缺陷索引。**维护规范见 [AGENTS.md](./AGENTS.md)**，登记与修复前必读。

- 这里有 issue 时，包含已确认缺陷和实测中发现、暂未稳定复现的问题。
- 状态为 `待修复` 或 `修复中` 的条目，优先级高于新功能开发；`待复现` 先补证据再推进。
- 实测中发现的问题必须登记。页面可复现或确定性测试可复现的进入 `待修复`，暂不能稳定复现的保留为 `待复现`。仅靠代码阅读推测的问题写进风险观察，不登记为已观察问题。

## 状态说明

| 状态 | 含义 |
| --- | --- |
| `待复现` | 实测已观察到，暂时无法稳定复现或证据尚未补齐 |
| `待修复` | 已确认，尚未动手 |
| `修复中` | 有进行中的分支或提交 |
| `已修复待验证` | 代码已改，回归待跑 |
| `已关闭` | 回归验证通过 |
| `不复现` | 经过明确尝试仍无法复现，保留记录与尝试过程 |

## docs — 文档工作区

覆盖 `/docs` 路由、目录树、Tiptap 编辑器、自动保存、服务端搜索、Markdown 导入导出。

| 编号 | 标题 | 级别 | 状态 | 发现日期 |
| --- | --- | --- | --- | --- |
| [BUG-001](./docs/BUG-001-opennode-race.md) | 快速切换文档时旧响应覆盖新文档 | P1 | 已修复待验证 | 2026-11-06 |
| [BUG-002](./docs/BUG-002-save-status-cross-document.md) | 切文档后保存状态串到另一篇文档 | P1 | 已修复待验证 | 2026-11-06 |
| [BUG-003](./docs/BUG-003-tree-load-unrecoverable.md) | 目录树加载失败后无法恢复且无错误提示 | P1 | 已修复待验证 | 2026-11-06 |
| [BUG-004](./docs/BUG-004-overlong-content-unclear-error.md) | 正文超限提示「参数错误」且无前端预校验 | P2 | 已修复待验证 | 2026-11-06 |

## 其它模块

### agent — Agent 运行时

覆盖 Session、Run、SSE、Gateway 与模型执行链路。

| 编号 | 标题 | 级别 | 状态 | 发现日期 |
| --- | --- | --- | --- | --- |
| [BUG-001](./agent/BUG-001-completed-request-replays-core.md) | 已完成请求重放时再次执行 Agent Core | P1 | 已关闭 | 2026-12-04 |
| [BUG-002](./agent/BUG-002-ask-question-model-schema-empty.md) | `ask_question` 模型工具参数 Schema 为空 | P1 | 已关闭 | 2026-12-10 |
| [BUG-003](./agent/BUG-003-tool-call-complete-step-id.md) | 工具完成调用发送模型 Step ID 导致持久化失败 | P0 | 已修复待验证 | 2026-12-10 |
| [BUG-004](./agent/BUG-004-root-scrollbar-from-katex-mathml.md) | KaTeX MathML 撑出页面外层滚动条 | P2 | 已关闭 | 2026-12-11 |
| [BUG-005](./agent/BUG-005-null-tool-call-delta-fields.md) | Provider 显式 `null` 工具分片导致 Agent Run 失败 | P1 | 已关闭 | 2026-12-11 |
| [BUG-006](./agent/BUG-006-ask-question-model-encodes-union-fields-as-strings.md) | `ask_question` 的 `anyOf` Schema 使 MiMo 把字段编码为字符串 | P1 | 已关闭 | 2026-12-11 |
| [BUG-007](./agent/BUG-007-model-step-terminal-status-dropped.md) | 模型 Step 终态与错误码在 Gateway 适配层丢失 | P1 | 已关闭 | 2026-12-12 |
| [BUG-008](./agent/BUG-008-cancel-final-state-refresh-race.md) | 取消后终态落库竞态使重试按钮消失 | P1 | 已关闭 | 2026-12-12 |
| [BUG-009](./agent/BUG-009-gateway-default-max-steps-too-low.md) | Gateway 默认 maxSteps 截断正常交互工具链 | P1 | 已关闭 | 2026-12-17 |
| [BUG-010](./agent/BUG-010-generative-ui-metric-grid-too-tall.md) | Generative UI 指标块在移动端单列导致卡片过长 | P2 | 已关闭 | 2026-12-17 |
| [BUG-011](./agent/BUG-011-runtime-limit-internal-error-copy.md) | Runtime 限制错误直接露出内部文本 | P2 | 已关闭 | 2026-12-17 |
| [BUG-012](./agent/BUG-012-historical-run-error-banner-duplicate.md) | 历史失败 Run 重复显示全局错误横幅与内联错误 | P2 | 已关闭 | 2026-12-17 |
| [BUG-013](./agent/BUG-013-restored-tool-parts-before-text.md) | 刷新后工具卡恢复到 Agent 正文之前 | P2 | 已关闭 | 2026-12-17 |
| [BUG-014](./agent/BUG-014-superseded-render-ui-failure-visible.md) | 成功重试后仍显示被取代的 render_ui 失败卡 | P2 | 已关闭 | 2026-12-17 |
| [BUG-015](./agent/BUG-015-multistep-text-boundary-collapse.md) | 多 Step 正文直接拼接导致 Markdown 星号原样显示 | P2 | 已关闭 | 2026-12-17 |
| [BUG-016](./agent/BUG-016-session-switch-stale-content.md) | 切换会话首帧显示上一个会话内容 | P2 | 已关闭 | 2026-12-17 |
| [BUG-017](./agent/BUG-017-generative-ui-submit-not-user-message.md) | 表单提交值显示为卡片摘要而非用户消息 | P2 | 已关闭 | 2026-12-17 |
| [BUG-018](./agent/BUG-018-generative-ui-user-message-nested-in-assistant.md) | Generative UI 提交用户消息嵌在 assistant 消息内 | P2 | 已关闭 | 2026-12-17 |
| [BUG-019](./agent/BUG-019-restored-tool-part-duplicates-invocation.md) | Session 水合时同一工具调用生成重复卡片 | P2 | 已关闭 | 2026-12-17 |
| [BUG-020](./agent/BUG-020-generative-ui-bar-chart-bars-zero-height.md) | Generative UI 柱状图柱子高度为 0 | P1 | 已关闭 | 2026-12-17 |
| [BUG-021](./agent/BUG-021-quiz-sr-only-expands-root-scroll.md) | Quiz 的 sr-only legend 撑出页面外层滚动条 | P2 | 已关闭 | 2026-12-18 |
| [BUG-022](./agent/BUG-022-render-ui-relational-schema-underspecified.md) | render_ui 模型契约缺少关系约束导致连续无效调用 | P1 | 已关闭 | 2026-12-18 |
| [BUG-023](./agent/BUG-023-knowledge-search-query-probing-loop.md) | 概览提问触发 `knowledge_search` 逐词试探并耗尽工具调用上限 | P1 | 已关闭 | 2026-12-21 |
| [BUG-024](./agent/BUG-024-embedded-session-sidebar-titles-hidden.md) | 窄屏工作台侧边栏的最近会话只显示图标 | P1 | 已关闭 | 2026-12-21 |
| [BUG-025](./agent/BUG-025-embedded-agent-sidebar-hides-session-titles.md) | 宽侧栏中的最近会话只显示图标（与 BUG-024 同一问题的分支记录） | P2 | 已关闭 | 2026-12-18 |
| [BUG-026](./agent/BUG-026-model-tool-schema-default-and-silent-degrade.md) | 模型工具 Schema 将默认字段标为 required 并静默降级未知结构 | P1 | 已关闭 | 2026-12-22 |
| [BUG-027](./agent/BUG-027-tool-compression-exceeds-token-limit.md) | 工具结果压缩在极小预算下仍超过 token 上限 | P3 | 已关闭 | 2026-12-29 |

### settings — 设置

覆盖 `/settings` 域偏好保存、持久化与跨窗口收敛。

| 编号 | 标题 | 级别 | 状态 | 发现日期 |
| --- | --- | --- | --- | --- |
| [BUG-001](./settings/BUG-001-settings-save-fetch-failure.md) | 移动端设置保存偶发显示 Failed to fetch | P2 | 待复现 | 2026-12-29 |

## 未确认的观察（不作为 issue）

按 [AGENTS.md](./AGENTS.md) §4，以下问题来自代码阅读，**未能在页面复现**，因此不登记为 bug。再次评估前需要先找到稳定的复现路径：

| 观察 | 为什么未登记 |
| --- | --- |
| `docSidebar` 与 `docPage` 各自实例化一份 `createDocsEffect`，各自持有待写队列与时序计数器 | 当前写与 flush 都发生在 `docPage` 的实例内，页面未观察到丢数据；单元测试只能证明两个实例互相隔离，无法证明用户可见故障 |
| 目录树排序规则在前后端各写一份（后端含 `id` 兜底，前端不含） | 仅在 `updated_at` 完全相同时可能出现顺序差异，页面未复现稳定错序 |
