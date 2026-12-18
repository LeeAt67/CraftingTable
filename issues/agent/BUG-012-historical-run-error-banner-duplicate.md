# BUG-012 历史失败 Run 重复显示全局错误横幅与内联错误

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

打开已经失败的会话
`a247df51-176d-47e7-ad11-bf06bdaf9f2a` 时，同一 Run 的错误同时出现在
消息区顶部错误横幅和失败助手消息附近。

## T — 期望（Task）

服务端已返回并持久化的 Run 错误应只保留消息流内的一处呈现。只有无法映射到
具体助手消息的传输层错误才使用全局错误横幅。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/a247df51-176d-47e7-ad11-bf06bdaf9f2a`。
2. 等待会话详情恢复。
3. 查看页面顶部和最后一条失败助手消息。

## R — 实际（Result）

顶部显示带“重试”的 `Run exceeded maxSteps=4` 横幅，消息末尾同时保留失败
状态和重试入口。历史终态被误当成新的 SDK 传输错误再次写入全局 Store。

## 根因

`AgentRunProvider` 对 `run.error` 无条件调用 `setError()`，没有区分该错误是否
已经存在于 `run.messages` 的助手消息元数据中。

## 修复建议

1. `run.messages` 已包含助手消息错误时，不再写全局错误。
2. 没有助手消息承载错误时，继续使用现有全局错误横幅。
3. 增加 Provider 回归测试，锁定历史失败 Run 不会重复上报。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSdkPage.test.tsx
```

并重新打开上述会话，确认只显示消息流内的一处错误。

验证结果：

- `agentPage.test.tsx` 与 `agentSdkPage.test.tsx`：13 passed。
- 历史 Run 已由助手消息承载时，不再写入第二条全局错误横幅。

## 关联

- `src/controllers/AgentRunProvider.tsx`
- `issues/agent/BUG-011-runtime-limit-internal-error-copy.md`
