# BUG-018 Generative UI 提交用户消息嵌在 assistant 消息内

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | CUA 真实页面 DOM 复现 |
| 影响版本 | `64f385c` + 当前 AG-17 未提交改动 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

`render_ui` 表单提交后，前端从持久化 ToolResult 生成一条标准样式用户消息。
参考 ChatGPT 的行为，表单位于 assistant 内容中；提交后该内容成为独立用户消息，
后续 assistant 回复再作为新的消息段出现。

## T — 期望（Task）

按
[Generative UI 设计 §7.1、§14](../../docs/superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md)
执行：

1. 表单仍保留在原来的 assistant 内容源位置。
2. 提交或跳过后生成的标准用户消息是顶层会话消息，不是 assistant
   `<article>` 的后代。
3. 同一 Run 后续正文在用户消息之后作为新的 assistant 消息段显示。
4. 不新增数据库迁移、AgentEvent、MessagePart 或持久化用户消息。
5. 不改变 `ask_question`、ToolResult、SSE 或 `/api/agent/ui/submit` 协议。

## A — 复现（Action）

1. 打开真实 MiMo 会话
   `http://localhost:5173/#/agent/e931d926-527d-4c2b-b6c8-d9993028c93d`。
2. 找到“填写任务表单”。
3. 提交表单并等待后续 assistant 正文。
4. 检查标准“你的消息”气泡的 DOM 祖先。

## R — 实际（Result）

页面 DOM 中提交用户消息满足：

```text
aria-label="你的消息"
parent article aria-label="Agent 消息"
```

它只是视觉上右对齐，语义仍嵌套在 assistant 消息里。当前 `AgentGenerativeUiCard`
在 `AgentMessageList` 的 assistant `<article>` 内部直接渲染 `AgentUserMessage`，
因此屏幕阅读器、选择和消息布局都会把提交内容当作 assistant 内容的子节点。

## 根因

- `AgentGenerativeUiCard` 同时渲染表单卡和提交后的 `AgentUserMessage`。
- `AgentMessageList` 以持久化 assistant Message 为唯一 `<article>` 边界，
  没有在已提交表单 ToolPart 后切分 assistant 内容段。
- store 与 ToolResult 本身没有错误；问题完全在前端渲染边界。

## 修复建议

1. 在消息列表渲染层按 submitted/skipped `render_ui` ToolPart 切分 assistant
   内容。
2. 切分点前的 assistant 内容保留表单卡；切分点后生成顶层
   `AgentUserMessage`。
3. 若同一 Run 后续仍有正文，再从用户消息之后开启新的 assistant 内容段。
4. 保持稳定的 React key、重试按钮位置和无障碍 live announcement。
5. 用确定性组件测试断言用户消息没有 assistant `<article>` 祖先。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentMessageList.test.tsx tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx
pnpm typecheck
pnpm test:e2e -- tests/e2e/modules/agent/generative-ui.e2e.ts
```

页面回归需确认 DOM 顺序为：

```text
assistant 正文 A + inline form
top-level user message
assistant 正文 B
```

验证结果：

- 相关 Vitest：42 passed。
- `pnpm typecheck`：通过。
- `pnpm test:e2e`：64 passed、4 skipped、0 failed。
- CUA 真实 MiMo 会话刷新后，提交用户消息 `parentLabel = null`，页面只有
  1 个表单卡，`document/body` 横向溢出为 0。

## 关联

- AG-17 Generative UI
- BUG-017
- `src/components/agent/agentMessageList.tsx`
- `src/components/agent/generativeUi/agentGenerativeUiCard.tsx`
