# BUG-019 Session 水合时同一工具调用生成重复卡片

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 确定性 store 测试 |
| 影响版本 | `64f385c` + 当前 AG-17 未提交改动 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Session Detail 可以同时携带 assistant ToolPart 和独立的 ToolInvocation 快照。
两者都通过 `providerCallId` 标识同一次工具调用。前端 SDK 投影层已按该标识去重，
但 Zustand store 的直接水合路径会把两侧都追加到消息中。

## T — 期望（Task）

1. 同一 assistant message、同一 `providerCallId` 只渲染一张工具卡。
2. ToolInvocation 是更完整的持久化快照，存在时应覆盖对应 ToolPart 的结果。
3. 仅存在于 ToolPart 或仅存在于 ToolInvocation 的工具仍必须保留。
4. 非工具 Part 的源顺序和其他消息行为不变。

## A — 复现（Action）

对一个 assistant message 同时调用：

```ts
setSessionMessages(
  sessionId,
  messages,
  [toolPart({ providerCallId: "provider-call-1" })],
  [toolInvocation({ providerCallId: "provider-call-1" })],
);
```

## R — 实际（Result）

`partsByMessageId[messageId]` 包含两个 tool Part，刷新或 SDK 恢复时会出现两张相同
工具卡。当前 Go API 通常只返回 ToolInvocation 快照来恢复工具，因此页面尚未稳定
复现；但 store 的公开输入契约允许两者并存，SDK 移植后的直连水合路径已具备触发条件。

## 根因

`AgentStore.setSessionMessages()` 直接把过滤后的 ToolInvocation 追加到已有
MessagePart 数组，没有按 `providerCallId` 合并。

## 修复建议

1. 水合时以 `providerCallId` 合并 ToolPart 和 ToolInvocation。
2. ToolInvocation 覆盖同一调用的旧 ToolPart，同时保留 `stepIndex` 推算的源位置。
3. 保留没有对应 ToolInvocation 的 ToolPart。
4. 添加重复调用、仅 Part、仅 Invocation 和源顺序测试。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentStore.test.ts
pnpm typecheck
```

验证结果：

- `agentStore.test.ts`：7 passed。
- store、SDK adapter、message list、Generative UI form 和 ask_question card
  相关测试：53 passed。
- `pnpm typecheck`：通过。

## 关联

- AG-17 Generative UI
- `src/controllers/stores/agentStore.ts`
- `src/models/agentToolParts.ts`
- `tests/e2e/unit/agent/agentStore.test.ts`
