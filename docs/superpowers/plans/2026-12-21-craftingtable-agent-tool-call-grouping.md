# Agent 工具调用收束实施计划

## 任务 1：补齐设计与需求

- 在 `docs/requirements.md` 登记 AG-20，并在反向索引关联设计与计划。
- 记录展示边界、交互状态和验收标准。

## 任务 2：先写失败测试

- 为统一活动区增加默认收起、流式展开、正文开始后收起、耗时标题、Reasoning
  Markdown、二级工具汇总和滚动跟随测试。
- 为 `AgentToolGroup` 增加收起、展开、执行中、失败和停止状态测试。
- 在 `AgentMessageList` 增加 Reasoning 与多工具合并、审计明细二级展开和
  `ask_question` 独立展示测试。

## 任务 3：实现展示层收束

- 新增 `AgentActivityPanel` 组件，承接 Reasoning、自动展开/收起逻辑和耗时标题。
- 让 `AgentToolGroup` 支持嵌入式展示变体，默认收起，展开后渲染嵌入式工具明细。
- 为多工具组增加确定性的中文动作摘要和重复次数，同时保留调用总数与原始工具
  审计行。
- 单个普通工具也使用相同的动作摘要组，原始工具名只在二级展开后出现。
- 给 `AgentToolPart` 增加嵌入式展示变体，保持单工具卡片外观不变。
- 在 `MessageBody` 中合并 Reasoning 与普通工具 part，保留 `ask_question` 和
  正文、错误的原有顺序。

## 任务 4：验证

- 运行相关 Vitest、`pnpm typecheck` 和 `pnpm test:e2e`。
- 检查页面在 390px 宽度下不出现额外横向滚动或文字裁切问题。
- 运行 `git diff --check`，确认没有无关文件变更。
