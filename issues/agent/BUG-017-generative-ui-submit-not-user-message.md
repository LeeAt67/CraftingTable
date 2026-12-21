# BUG-017 表单提交值显示为卡片摘要而非用户消息

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实 MiMo 页面复现 |
| 影响版本 | `64f385c` + 当前 AG-17 未提交改动 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Generative UI 的 `render_ui` 支持阻塞式表单。用户提交后，Gateway 通过
`UiBroker` 把规范化字段写入同一个 ToolInvocation 的 ToolResult，同一 Run 继续
生成后续回复。

当前前端把这个 ToolResult 显示成卡片内的“表单已提交”标题和字段摘要。ChatGPT
的参考行为是把用户填写条件组织成一条标准用户消息，显示在表单卡之后，再由 Agent
继续回复。

## T — 期望（Task）

按
[Generative UI 设计 §7.1、§14](../../docs/superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md)
执行：

1. 提交内容只显示一次，使用标准右对齐用户消息气泡。
2. 不再显示“表单已提交”字段摘要状态块。
3. 刷新后从持久化 ToolResult 重建同一消息。
4. 表单卡保持其在 assistant 内容流中的源位置，用户消息紧邻卡片之后；当前 Run
   的后续 assistant 正文保持后续 Step 位置，不把所有表单移动到正文开头或末尾。
5. 不改变 `ask_question`、同一 Run 的 ToolResult 回填和 `/api/agent/ui/submit`
   协议。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/06c6e962-6a11-4b71-a976-e1782b8e22c7`。
2. 找到“新建任务示例”表单。
3. 填写“任务名称”“优先级”“截止日期”“需要提醒吗”等字段。
4. 点击表单提交按钮。
5. 观察提交后的消息流，并刷新页面。

## R — 实际（Result）

表单卡内部显示：

```text
表单已提交
任务名称 测试任务
优先级 🔴 高
截止日期 2026-12-04
需要提醒吗？ 否
```

消息流没有出现标准用户消息气泡。字段值被重复放在卡片摘要里，与 ChatGPT 参考行为
不一致；后续 assistant 回复与表单边界的阅读顺序也不稳定。

## 根因

- [generativeUiForm.tsx](../../src/components/agent/generativeUi/generativeUiForm.tsx)
  第 109 行的 `FormSummary` 把 `submitted` ToolResult 渲染成卡片内字段摘要。
- 第 148 行附近对 `result.status === "submitted"` 提前返回，导致表单卡无法作为
  只读控件继续展示，也没有独立的标准用户消息投影。
- [agentMessageList.tsx](../../src/components/agent/agentMessageList.tsx)
  曾用提交表单全量前置的临时逻辑修正顺序，导致真实源位置被破坏。
- SDK 投影和 Go 持久化原先丢失模型 Step 的正文/工具边界，刷新后无法重建
  “正文 A -> 表单 -> 用户消息 -> 正文 B”。

## 修复建议

已完成：

1. 删除 `FormSummary`，不再用卡片摘要表示提交成功。
2. 从已校验 ToolResult 的 `title`、字段顺序、label 和规范化 value 生成固定格式
   的用户消息文本。
3. 使用普通右对齐用户消息气泡渲染该文本，并提供 `你的消息` 无障碍标识。
4. 提交后保留只读表单控件；刷新时用结果值回填，找不到的原 select/multiselect
   值降级为只读展示。
5. ToolPart 按源位置投影；submitted/skipped 用户消息紧跟表单卡，后续正文保持
   后续 Step 位置。
6. 复用现有 ToolResult、SSE 和 Zustand，不新增数据库迁移、AgentEvent 或
   MessagePart 类型。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx tests/e2e/unit/agent/agentMessageList.test.tsx
pnpm vitest run tests/e2e/unit/agent/agentSdkAdapter.test.ts tests/e2e/unit/agent/agentStore.test.ts
pnpm typecheck
pnpm test:e2e -- tests/e2e/modules/agent/generative-ui.e2e.ts
```

结果：单元测试、完整 Playwright 和真实页面均通过。

页面回归：

1. 提交表单后只出现一条标准用户消息，不出现“表单已提交”摘要。
2. 刷新后消息仍在，内容一致，表单保持源位置，用户气泡位于后续 assistant 正文
   之前。
3. 跳过表单时同样显示一条明确的用户消息。
4. 390px 与 497px 宽度下无外层横向滚动或卡片溢出。

真实 MiMo 验收会话：
`http://localhost:5173/#/agent/e931d926-527d-4c2b-b6c8-d9993028c93d`

提交后和刷新后的 DOM 顺序均为：

```text
assistant 正文 A
阻塞表单（只读回填）
标准“你的消息”气泡
assistant 正文 B
```

390px 与 497px 下 `document/body` 均无横向溢出，只有消息区
`div.h-full.overflow-y-auto` 一个纵向滚动容器。完整 Playwright 结果为
64 passed、4 skipped、0 failed。

## 关联

- AG-17 Generative UI
- `src/components/agent/generativeUi/generativeUiForm.tsx`
- `src/components/agent/generativeUi/agentGenerativeUiCard.tsx`
- `src/components/agent/agentMessageList.tsx`
- `tests/e2e/modules/agent/generative-ui.e2e.ts`
- 修复提交：未提交（用户未授权）
