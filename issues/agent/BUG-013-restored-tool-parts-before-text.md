# BUG-013 刷新后工具卡恢复到 Agent 正文之前

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实页面刷新与会话详情对照 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Generative UI Run 完成后会再次拉取会话详情。持久化 MessagePart 保留文本和
推理顺序，ToolInvocation 则作为独立记录恢复。

## T — 期望（Task）

刷新或终态回填后，消息内容仍按模型 Step 的源顺序展示。例如
`assistant 正文 A -> ToolPart/UI 卡 -> assistant 正文 B`，多个工具保持其所属
Step 与创建顺序。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/06c6e962-6a11-4b71-a976-e1782b8e22c7`。
2. 等待真实 Generative UI Run 完成。
3. 在终态刷新后检查助手消息顺序。

## R — 实际（Result）

四张 display 卡和表单卡出现在“当然可以……”正文之前；只有实时流阶段顺序
正确，终态详情回填后发生翻转。

## 根因

1. SDK 投影先把 text/reasoning 取出，再把所有 tool part 追加到后面。
2. 刷新路径原先只持久化一个合并后的 assistant text part，模型 Step 的正文与工具
   边界已丢失。
3. `toolInvocationToPart()` 恢复时没有可用的 Step 位置，工具只能落到正文前后
   的固定位置。

## 修复建议

已完成：

1. SDK 投影与持久化恢复均按 MessagePart 原位投影 ToolPart。
2. 每个非空模型 Step 写入一个现有 text MessagePart，位置为
   `step_index + 1`。
3. ToolInvocation 返回所属 `stepIndex`，前端优先按 `stepIndex + 1` 恢复位置，
   工具之间再按创建时间和稳定 ID 排序。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSdkAdapter.test.ts tests/e2e/unit/agent/agentStore.test.ts
go test ./tests/e2e/integration -run TestAgentModelStepTextsAndToolStepsPreserveSourceOrder -count=1
```

结果：通过。真实 MiMo 会话
`http://localhost:5173/#/agent/e931d926-527d-4c2b-b6c8-d9993028c93d`
刷新后仍保持 `正文 A -> 表单 -> assistant 正文 B` 的工具源位置。

## 关联

- `src/models/agentToolParts.ts`
- `src/controllers/stores/agentStore.ts`
- `src/models/agentSdkAdapter.ts`
- `server/internal/platform/store/tool_store.go`
- `server/internal/platform/store/agent_store.go`
- 修复提交：未提交（用户未授权）
