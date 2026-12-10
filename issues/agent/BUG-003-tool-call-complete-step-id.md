# 工具完成调用发送模型 Step ID 导致持久化失败

| 项目 | 内容 |
| --- | --- |
| 状态 | 已修复待验证 |
| 严重级别 | P0 |
| 模块 | `agent` |
| 发现日期 | 2026-12-10 |
| 发现方式 | Task 10A ask-question E2E 确定性复现 |
| 影响版本 | `22aa003` |
| 当前分支 | `feat/ask-question-tool` |
| 修复提交 | `c04517043cba9954562a36d194ba8154e62fd1ba` |
| 修复日期 | 2026-12-10 |

## S — 背景（Situation）

Agent Gateway 通过 Go Store 持久化每一步模型调用与工具调用。
`GoHttpAgentStore`（`apps/agent-gateway/src/store/goHttpAgentStore.ts`）
是 Gateway 到 Go 内部 API 的唯一 HTTP 适配层。

Go 侧两个接口的 Step ID 语义不同：

- `POST /internal/agent/tool-call/create`
  （`server/internal/agent/access/internal_gateway_controller.go` 的
  `createToolCall`）根据 `parentStepId` 新建一个 `kind=tool` 的 Step，
  把 Tool Invocation 行挂在**新建的工具 Step ID** 上，并返回
  `{"data":{"stepId":"<tool step id>","runId":"..."}}`。
- `POST /internal/agent/tool-call/complete`（`completeToolCall`）按
  `(step_id, run_id)` 更新调用行，必须传入 create 返回的工具 Step ID。

Gateway 侧 `AgentStoreRunAdapter.startToolInvocation` /
`finishToolInvocation`（`apps/agent-gateway/src/runtime/builtin.ts`）
传入的是**父模型 Step ID**（`#stepIds.get(...) ?? initialModelStepId`）。

## T — 期望（Task）

工具调用开始与结束必须指向同一个 Step：
create 返回的工具 Step ID 被保留，complete 使用该 Step ID 更新调用行。
父模型 Step ID 只作为 `parentStepId` 传给 create。

依据：[AG-14](../../docs/requirements.md)、
[Ask Question 实施计划](../../docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md)。

## A — 复现（Action）

1. 检出 `22aa003`。
2. 运行 `pnpm test:e2e --grep "question"`。
3. 任一需要真正完成工具调用并继续 Run 的场景（单选、多选、文本、跳过、
   刷新恢复、停止）都会触发完成调用。

确定性传输用例：

```text
apps/agent-gateway/src/store/goHttpAgentStore.test.ts
GoHttpAgentStore > completes a tool invocation with the persisted tool step id
```

## R — 实际（Result）

E2E 失败时页面弹出
`Failed to persist Tool invocation result: Agent 运行不存在`，
Run 以失败结束，问题卡片无法进入已回答/已跳过状态，模型收不到工具结果。

传输用例在修复前的失败断言原文：

```text
AssertionError: expected [ { runId: 'run-1', …(5) } ] to deeply equal [ { runId: 'run-1', …(5) } ]

-     "stepId": "tool-step-persisted",
+     "stepId": "model-step-1",
```

## 根因

`GoHttpAgentStore.startToolInvocation` 丢弃了 `tool-call/create` 的响应，
只把入参 `stepId` 改名成 `parentStepId` 发出；`completeToolInvocation`
原样转发入参的模型 Step ID。Go 侧 `CompleteAgentToolCall` 按
`(step_id, run_id)` 匹配不到工具 Step，返回 `core.ErrRunNotFound`，
经 `agent_http_helpers.go` 映射为 `Agent 运行不存在`。

## 修复建议

在 `GoHttpAgentStore` 内部用 `runId + providerCallId` 为键保存 create 返回的
工具 Step ID；`completeToolInvocation` 优先使用该映射，并在请求结束后
（无论成功或抛错）删除该条目；没有映射时回退到入参 Step ID。
不改变 Go API 与数据库契约。

## 验证方式

```powershell
pnpm exec vitest run apps/agent-gateway/src/store/goHttpAgentStore.test.ts
pnpm typecheck
pnpm test:e2e --grep "question"
git diff --check
```

回归用例：`completes a tool invocation with the persisted tool step id`。

## 修复记录

`GoHttpAgentStore` 新增以 `runId + providerCallId` 为键的 `toolStepIds`
映射。`startToolInvocation` 保留 `tool-call/create` 响应中的工具 Step ID；
`completeToolInvocation` 优先使用该 ID，并在请求落定后（成功或抛错）
通过 `finally` 删除条目；无映射时回退到入参 Step ID，create 请求仍把
父模型 Step ID 作为 `parentStepId` 发送。

验证结果：

- `pnpm exec vitest run apps/agent-gateway/src/store/goHttpAgentStore.test.ts`：
  1 个文件、5 个测试通过。
- `pnpm typecheck`：通过。
- `pnpm test:e2e --grep "question"`：14 passed（desktop 7 + mobile 7）。
- `git diff --check`：通过，无输出。

RED 证据：修复前同一用例失败，complete 请求体断言收到
`"stepId": "model-step-1"` 而非 `"stepId": "tool-step-persisted"`。

## 关联

- 需求：AG-14 `增加阻塞式 ask_question 工具`
- 计划：`docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md`
- 设计：`docs/superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md`
- 暴露缺陷的任务：Task 10A `22aa003 test(agent): cover ask question flow`
- 关联 issue：`BUG-002-ask-question-model-schema-empty.md`
