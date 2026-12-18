# BUG-015 多 Step 正文直接拼接导致 Markdown 星号原样显示

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实会话 DOM 检查 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Agent Run 可以在多个模型 Step 中分别输出正文，例如先介绍示例，再在工具或
表单之后补充总结。每个 Step 的流式分段在实时阶段独立显示。

## T — 期望（Task）

终态持久化时应保留 Step 之间的段落边界。实时和刷新后看到的内容结构应一致，
合法 Markdown 不应因为相邻拼接而退化成原样星号。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/a247df51-176d-47e7-ad11-bf06bdaf9f2a`。
2. 滚动到最后一个失败助手消息。
3. 检查“示例 1”和“示例 2”文本。

## R — 实际（Result）

浏览器 DOM 中的文本为：

```text
**示例 1：信息展示面板（display 模式）****示例 2：输入表单（form 模式，可收集你的选择）**
```

两个加粗片段之间没有换行，Markdown 无法解析，页面原样显示 `**`。

## 根因

实时阶段保留了 Step 事件边界，但终态链路有两个断点：

1. Gateway 适配器使用累计 Run 文本完成每个模型 Step，第二步会把
   `第一段第二段` 写到当前 Step。
2. Go 终态原先只有一个合并 assistant text part，或由累计文本覆盖分段文本；
   上下文恢复也不再保留段间空行。

## 修复建议

已完成：

1. Gateway 按 `stepId` 缓存当前 Step 的 text/reasoning delta；累计 Run 文本只
   用于 `finishRun()` 的兼容兜底。
2. 每个非空模型 Step 使用一个现有 text MessagePart；Finalize 不再让累计文本
   覆盖分段正文。
3. 上下文恢复时 assistant 多段正文使用空行连接；历史数据中的相邻 `****`
   仍走窄范围展示兼容。

## 验证方式

```powershell
pnpm vitest run apps/agent-gateway/src/runtime/builtin.test.ts
go test ./server/internal/platform/store -run TestContextMessagesPreservesParagraphBoundaryBetweenModelStepTexts -count=1
pnpm vitest run tests/e2e/unit/agent/agentMarkdown.test.tsx
```

结果：通过。真实 MiMo 会话
`http://localhost:5173/#/agent/e931d926-527d-4c2b-b6c8-d9993028c93d`
刷新后正文 A 与正文 B 保持独立段落，未再直接拼接。

## 关联

- `packages/agent-core/src/engine.ts`
- `src/components/agent/agentMarkdown.tsx`
- `apps/agent-gateway/src/runtime/builtin.ts`
- `server/internal/platform/store/tool_store.go`
- `server/internal/platform/store/agent_store.go`
- 修复提交：未提交（用户未授权）
