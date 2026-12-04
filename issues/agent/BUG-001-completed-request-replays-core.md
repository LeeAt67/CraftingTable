# BUG-001 已完成请求重放时再次执行 Agent Core

## 元信息

| 字段 | 值 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | Agent Gateway |
| 发现日期 | 2026-12-04 |
| 发现方式 | 确定性 Vitest 回归用例 |
| 影响版本 | `feat/agent-skills-react` |
| 当前分支 | `feat/agent-skills-react` |

## S — 背景（Situation）

`POST /api/agent/chat` 使用 `clientRequestId` 作为消息发送的幂等键。Go Store 对相同请求返回同一个 Run，但 `CreateRunResult` 没有暴露该 Run 的状态和重放标记。Gateway 收到结果后无条件调用 `RunManager.begin()` 并启动 Agent Core。

涉及路径：

- `apps/agent-gateway/src/server.ts`
- `apps/agent-gateway/src/store/memoryAgentStore.ts`
- `packages/agent/src/store/types.ts`
- `server/internal/agent/access/internal_gateway_controller.go`

## T — 期望（Task）

同一 `clientRequestId` 和相同请求内容只创建一个 Run、只执行一次 Agent Core。Run 已终态时，重复发送返回 `409 AGENT_REQUEST_ALREADY_PROCESSED`，并携带原 `runId` 和终态；Run 正在执行时返回 `409 AGENT_SESSION_BUSY`。

设计依据：[Agent 设计 §10.4](../../docs/superpowers/specs/2026-11-05-craftingtable-agent-design.md#104-发送消息)。

## A — 复现（Action）

1. 启动 Agent Gateway，并使用内存 Store 和一个会记录调用次数的 Agent Core。
2. 创建 Session。
3. 使用固定的 `clientRequestId` 和消息体发送第一次 `/api/agent/chat`，等待 SSE 完成。
4. 使用完全相同的请求体再次发送 `/api/agent/chat`。

回归用例：

```text
apps/agent-gateway/src/server.test.ts
Agent Gateway > does not execute a completed Run again for a repeated client request
```

## R — 实际（Result）

第二次请求返回 HTTP `200`，并再次执行 Agent Core。

失败断言原文：

```text
AssertionError: expected 200 to be 409
```

修复后聚焦回归：`15 passed`，`go test ./server/internal/agent/access` 通过。

## 根因

Go Store 已经识别出幂等重放，但内部响应没有返回 `status` 和 `replayed`。Gateway 无法区分新 Run 与旧 Run，随后调用 `createAgentEventStream()` 重新执行模型。

## 修复建议

- 在 `CreateRunResult` 增加 `status` 和 `replayed`。
- Go 内部创建/重试 Run 的响应返回同一字段。
- Gateway 在 `replayed=true` 时不启动 Core；终态返回 `409 AGENT_REQUEST_ALREADY_PROCESSED`，执行中返回 `409 AGENT_SESSION_BUSY`。
- 内存 Store 实现同等去重语义，供 Gateway 回归测试使用。

## 验证方式

```text
cmd.exe /c "D:\nodejs\pnpm.cmd vitest run apps/agent-gateway/src/server.test.ts"
cmd.exe /c "D:\nodejs\pnpm.cmd test:go"
```

全量验证：

- `pnpm typecheck`：通过
- `pnpm test`：40 个测试文件、185 个用例通过
- `pnpm test:go`：通过
- `pnpm build`：通过
- `pnpm build:packages`：通过
- `go vet ./server/...`：通过
- `pnpm test:e2e`：30 个用例通过，2 个既定跳过

## 关联

- 计划：`docs/superpowers/plans/2026-12-04-craftingtable-agent-source-runtime.md`
- 设计：`docs/superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md`
- 修复提交：`ac7cfb4`
