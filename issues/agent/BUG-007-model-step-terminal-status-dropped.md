# 模型 Step 终态与错误码在 Gateway 适配层丢失

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-12 |
| 发现方式 | 确定性单元测试 |
| 影响版本 | `ce1484c` |
| 当前分支 | `feat/ask-question-tool` |
| 修复提交 | 本次修复提交 |

## S — 背景（Situation）

Agent Core 在一次模型 Step 结束后，通过
`AgentRunStore.finishStep()` 提交终态、错误和文本。Gateway 的
`AgentStoreRunAdapter` 负责把该记录转换成 `AgentStore.completeModelStep()`，
再由 `GoHttpAgentStore` 调用 Go 的
`POST /internal/agent/model-step/complete`。

Go 接口和 SQLite 更新语句都支持 `status` 与 `errorCode`，但 TypeScript 的
`CompleteModelStepInput` 和 Gateway 适配器没有保留这两个字段。

## T — 期望（Task）

模型 Step 的持久化终态必须与 Agent Core 发出的 `step-finish` /
`step-error` 一致：

- 成功 Step 落为 `completed`。
- 失败 Step 落为 `failed`，并保存对应 `errorCode`。
- 取消 Step 落为 `cancelled`。
- 中断 Step 落为 `interrupted`。

依据：
`docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md`
中「停止原因与终态映射」。

## A — 复现（Action）

1. 打开 `apps/agent-gateway/src/runtime/builtin.test.ts`。
2. 构造一条 `status: "failed"`、`error.code: "RUNTIME_MAX_STEPS"` 的
   `FinishAgentStepRecord`。
3. 调用 `AgentStoreRunAdapter.finishStep()`，断言
   `completeModelStep()` 收到 `status` 与 `errorCode`。
4. 执行：

```powershell
pnpm vitest run apps/agent-gateway/src/runtime/builtin.test.ts
```

## R — 实际（Result）

新增用例
`forwards the terminal model step status and error code` 稳定失败。
`completeModelStep()` 实际只收到：

```json
{
  "finishReason": "error",
  "reasoningText": "",
  "runId": "run-1",
  "stepId": "step-initial",
  "stepNumber": 0,
  "text": ""
}
```

`status` 与 `errorCode` 均缺失。Go 层因此使用默认状态，把失败 Step
错误地记为 `completed`。

## 根因

- `packages/agent/src/store/types.ts` 的 `CompleteModelStepInput` 未声明
  `status` 与 `errorCode`。
- `apps/agent-gateway/src/runtime/builtin.ts` 的 `finishStep()` 未转发
  `FinishAgentStepRecord.status` 和 `error.code`。
- Go 的 `CompleteAgentModelStep` 在状态为空时默认写入 `completed`，使丢失的
  失败状态表现为成功。

## 修复建议

1. 在 `CompleteModelStepInput` 中声明模型 Step 的终态和可选错误码。
2. 在 `AgentStoreRunAdapter.finishStep()` 中转发 `status` 与
   `errorCode`。
3. 保留 Go 层空状态默认 `completed` 的兼容行为，但正常 Gateway 调用必须
   显式传值。

## 验证方式

```powershell
pnpm vitest run apps/agent-gateway/src/runtime/builtin.test.ts
pnpm vitest run apps/agent-gateway/src/store/goHttpAgentStore.test.ts
pnpm test
pnpm test:gateway
pnpm typecheck
pnpm build
pnpm test:go
go build ./...
go vet ./...
pnpm test:e2e
pnpm test:agent:real
```

## 验证记录

2026-12-12 完成回归：

- Gateway 定向用例通过，包含新增的终态与错误码转发断言。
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
- 相关 issue：`BUG-003`、`BUG-008`
