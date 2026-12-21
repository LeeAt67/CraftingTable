# BUG-016 切换会话首帧显示上一个会话内容

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实页面路由切换 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Agent Store 中只保留一个 `activeSessionId`，路由切换后会话详情通过异步请求加载。

## T — 期望（Task）

URL 已经指向新会话时，页面应立即使用 URL 中的 `sessionId` 作为展示和 Run
归属；旧会话消息不能在首帧串入新路由。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/06c6e962-6a11-4b71-a976-e1782b8e22c7`。
2. 切换到
   `http://localhost:5173/#/agent/a247df51-176d-47e7-ad11-bf06bdaf9f2a`。
3. 观察页面首个渲染帧和加载完成前的消息区。

## R — 实际（Result）

URL 已是旧会话，但消息区先显示刚才 Generative UI 会话的全部内容，随后异步详情
返回后才替换成目标会话。

## 根因

`AgentPage` 使用 `activeSessionId ?? sessionId`，`AgentPageView` 也直接读取
Store 的 `activeSessionId`。路由参数存在时，旧的 Store 值仍优先。

## 修复建议

1. 路由参数存在时，展示和 Run Provider 始终优先使用 URL `sessionId`。
2. 仅无路由会话时回退到 Store。
3. 增加切会话首帧不显示旧消息的回归测试。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSdkPage.test.tsx
```

并重复快速切换两个真实会话，确认首帧不再串内容。

验证结果：

- `agentSdkPage.test.tsx` 的“路由会话加载时不显示上一会话”测试通过。
- Agent Page 与 SDK 页面相关测试：13 passed。

## 关联

- `src/pages/agent/index.tsx`
