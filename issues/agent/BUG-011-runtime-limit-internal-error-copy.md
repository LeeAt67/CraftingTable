# BUG-011 Runtime 限制错误直接露出内部文本

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实页面复现 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Agent Core 的 `runtimeError()` 使用英文内部消息描述执行预算，例如
`Run exceeded maxSteps=4`。前端错误横幅和消息内错误都直接渲染
`error.message`。

## T — 期望（Task）

机器可读的 `code` 保持不变，但用户界面应显示可理解的中文恢复建议，不暴露
`maxSteps=4` 这类实现细节。错误应保留在消息流内，并提供一致的重试状态。

## A — 复现（Action）

1. 打开 `http://localhost:5173/#/agent/a247df51-176d-47e7-ad11-bf06bdaf9f2a`。
2. 发送“你可以有什么 generative ui 给我举例子”。
3. 提交示例表单并等待 Run 超过当前步数上限。
4. 查看错误横幅和消息末尾。

## R — 实际（Result）

页面直接显示：

```text
Run exceeded maxSteps=4
```

该文本同时暴露内部策略名称和数值，无法告诉普通用户应该拆分请求还是重试。

## 根因

`packages/agent-core/src/engine.ts` 在 `RUNTIME_MAX_STEPS` 和
`RUNTIME_MAX_TOOL_CALLS` 分支写入内部英文消息；前端
`AgentErrorBanner` 与 `AgentMessageList` 没有按错误码做用户文案映射。

## 修复建议

1. 在 Core 为预算耗尽错误提供面向用户的中文消息，并将内部预算保存在
   `details` 中。
2. 增加 Core 断言，确保 `RUNTIME_MAX_STEPS` 的错误码不丢失，用户文本不再包含
   `maxSteps=`。
3. 前端保持现有错误呈现和重试逻辑，不引入第二套错误码。

## 验证方式

```powershell
pnpm vitest run packages/agent-core/src/core.test.ts
pnpm vitest run tests/e2e/unit/agent/agentMessageList.test.tsx
```

并在触发限制的页面确认只显示中文恢复建议。

验证结果：

- Agent Core 相关测试：14 passed；用户文案不再包含 `maxSteps=`。
- `AgentMessageList` 回归：14 passed，内部英文限制文本不会直接显示。

## 关联

- Core：
  `packages/agent-core/src/engine.ts`
- 前端：
  `src/components/agent/agentMessageList.tsx`
- 相关 issue：`BUG-009`
