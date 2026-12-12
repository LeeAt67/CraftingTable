# 取消后终态落库竞态使重试按钮消失

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-12 |
| 发现方式 | 确定性 E2E 与单元测试 |
| 影响版本 | `ce1484c` |
| 当前分支 | `feat/ask-question-tool` |
| 修复提交 | 本次修复提交 |

## S — 背景（Situation）

Agent 停止流程由 `AgentRunProvider.stop()` 发起。它同时调用 SDK 的
`run.stop()` 和 Effect 的 `cancelRun()`，随后重新读取 Session 详情，以恢复
服务端已持久化的取消终态。

`loadSession()` 原本会保护正在本地提交或流式运行的会话，避免一次较早的
Session 响应覆盖实时流。取消请求返回后，Go 端可能尚未完成 Run 终态落库，
于是恰好触发“服务端仍为 running，但本地已经停止”的中间状态。

## T — 期望（Task）

用户点击停止后，界面应稳定进入取消终态：

- 不再显示“停止”。
- 显示可点击的“重试”。
- 服务端 Run 落库为非 `running` 后，加载并展示已取消的消息。

依据：
`docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md`
中 Run 终态、取消与持久化恢复约定。

## A — 复现（Action）

1. 启动 E2E 环境。
2. 打开 Agent 会话并发送“停止后重试”。
3. 等待响应出现可见流式文本。
4. 点击“停止”。
5. 观察 Run 状态和“重试”按钮。

确定性回归用例：

```powershell
pnpm playwright test tests/e2e/modules/agent/chat.e2e.ts --project=mobile --grep "stops and retries"
pnpm vitest run tests/e2e/unit/agent/agentEffect.test.ts
```

## R — 实际（Result）

E2E 中“重试”按钮短暂出现后消失，页面仍被下一次 Session 刷新覆盖为运行中。
新增单元用例
`force-refreshes a final session after a local run is stopping` 在修复前稳定失败：
取消后的消息没有写入 `messagesBySessionId`，`sendPhase` 也没有从提交态恢复。

## 根因

- `src/controllers/AgentRunProvider.tsx` 的停止流程只读取一次 Session；
  取消接口先返回，而 Go 尚未提交 Run 终态，这一次读取会拿到 `running`。
- `src/controllers/effects/useAgentEffect.ts` 的 `loadSession()` 在
  `liveRun` 仅属于本地时跳过消息写入；停止后它没有强制应用服务端终态的路径。
- 两个时序叠加后，实时层认为已停止，持久化层仍短暂返回 `running`，后到的
  Session 响应覆盖了前端可重试状态。

## 修复建议

1. 为 `loadSession()` 增加显式 `force` 选项，停止流程确认取消后允许应用
   服务端会话快照。
2. 停止后轮询 Session 详情，直到 `activeRun` 不再是 `running` 或达到有限
   重试上限，避免无界等待。
3. E2E 在点击停止前等待首个流式片段，确保测试真正覆盖取消运行中的 Run，
   而不是发送请求尚未建立 Run 的空窗。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentEffect.test.ts
pnpm typecheck
pnpm playwright test tests/e2e/modules/agent/chat.e2e.ts --project=mobile --grep "stops and retries"
pnpm test
pnpm test:gateway
pnpm build
pnpm test:go
go build ./...
go vet ./...
pnpm test:e2e
pnpm test:agent:real
```

## 验证记录

2026-12-12 完成回归：

- 定向 `agentEffect` 用例：10 passed。
- 定向移动端“停止后重试”E2E：1 passed。
- `pnpm test`：319 passed，1 gated skip。
- `pnpm test:gateway`：66 passed，1 gated skip。
- `pnpm typecheck`、`pnpm build`、`pnpm test:go`、
  `go build ./...`、`go vet ./...` 通过。
- `pnpm test:e2e`：52 passed，4 skipped。
- `pnpm test:agent:real`：真实 MiMo `ask_question` 契约通过。

## 关联

- 计划：
  `docs/superpowers/plans/2026-12-11-craftingtable-agent-source-runtime-hardening.md`
- 设计：
  `docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md`
- 相关 issue：`BUG-007`
