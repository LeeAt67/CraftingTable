# Agent 显式规划、会话记忆与上下文工程实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 AG-28 显式规划、AG-19 会话级 SQLite 长期记忆与 AG-09 token 预算、上下文裁剪、工具结果压缩及 Step 快照，并保持现有 Ask Question、Generative UI、Run 持久化和取消语义不回归。

**Architecture:** 在 `agent-protocol` 增加完整计划快照事件和 plan MessagePart；`agent-core` 增加预算管理器和顺序计划编排器；Gateway 提供 `/internal/agent/memory/*` 客户端、自动召回与扁平记忆工具；Go 以三个新迁移持久化记忆、上下文快照和计划 Part；React 继续经 reducer 与 Model/Effect 消费计划快照。

**Tech Stack:** TypeScript, React, Zustand, Vitest, Playwright, Go, SQLite, Zod.

---

### Task 1: 设计与需求登记

**Files:**
- Create: `docs/superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md`
- Create: `docs/superpowers/plans/2026-12-29-craftingtable-agent-planning-memory-context.md`
- Modify: `docs/requirements.md`

- [x] 更新 AG-09、AG-19、AG-28 的状态与链接。
- [x] 在 §4 增加设计、计划反向索引。

### Task 2: 协议与 Go 持久化基础

**Files:**
- Modify: `packages/agent-protocol/src/events.ts`
- Modify: `packages/agent-protocol/src/records.ts`
- Modify: `packages/agent/src/store/types.ts`
- Modify: `packages/agent-core/src/store.ts`
- Create: `server/internal/platform/store/migrations/009_agent_memories.sql`
- Create: `server/internal/platform/store/migrations/010_agent_context_snapshot.sql`
- Create: `server/internal/platform/store/migrations/011_agent_plan_part.sql`
- Modify: `server/internal/agent/domain/*`
- Modify: `server/internal/agent/core/repository.go`
- Modify: `server/internal/platform/store/agent_store.go`
- Modify: `server/internal/platform/store/tool_store.go`
- Modify: `server/internal/agent/access/agent_http_helpers.go`
- Modify: `server/internal/agent/access/internal_gateway_controller.go`
- Modify: `apps/agent-gateway/src/store/goHttpAgentStore.ts`
- Modify: `apps/agent-gateway/src/store/memoryAgentStore.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`

- [x] 先写协议/迁移失败测试：`plan-update`、plan Part、快照字段、旧数据迁移。
- [x] 实现计划快照 Schema、plan Part、`savePlan`、`contextSnapshot` 传递与 Go 存取。
- [x] 验证迁移 checksum、刷新查询和终态同步。

### Task 3: AG-09 上下文预算

**Files:**
- Create: `packages/agent-core/src/context-budget.ts`
- Create: `packages/agent-core/src/context-manager.ts`
- Create: `packages/agent-core/src/context-manager.test.ts`
- Modify: `packages/agent-core/src/policies.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/run.ts`
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `apps/agent-gateway/src/config.ts`
- Modify: `apps/agent-gateway/src/config.test.ts`
- Modify: `apps/agent-gateway/src/main.ts`

- [x] 先写失败测试：预算内语义不变、固定开销超限不调用模型、历史摘要确定且不含 Reasoning、工具结果压缩保留知识元数据、不可拆分 tool 配对。
- [x] 实现版本化估算器、预算策略、摘要和 JSON 感知压缩。
- [x] 接入 engine，保存只含元数据的 Step 快照，Gateway 配置环境变量。

### Task 4: AG-19 会话记忆

**Files:**
- Create: `server/internal/agent/domain/memory.go`
- Create: `server/internal/agent/core/memory.go`
- Create: `server/internal/platform/store/memory_store.go`
- Create: `server/internal/platform/store/memory_store_test.go`
- Modify: `server/internal/agent/access/internal_gateway_controller.go`
- Modify: `server/internal/agent/access/internal_gateway_controller_test.go`
- Create: `apps/agent-gateway/src/memory/client.ts`
- Create: `apps/agent-gateway/src/memory/client.test.ts`
- Create: `apps/agent-gateway/src/tools/memory.ts`
- Create: `apps/agent-gateway/src/tools/memory.test.ts`
- Create: `packages/agent-core/src/builtins/memory.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/loop.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `apps/agent-gateway/src/server.ts`

- [x] 先写失败测试：会话隔离、key upsert、hash 去重、LIKE 转义、run 归属、跨会话删除、内存工具 Schema 与自动召回。
- [x] 实现 SQLite Repository、Go 内部接口、Gateway 客户端与三个扁平工具。
- [x] 将记忆工具加入始终暴露列表，Run 开始召回最多 8 条且总长受限。

### Task 5: AG-28 规划编排

**Files:**
- Create: `packages/agent-core/src/planning.ts`
- Create: `packages/agent-core/src/planning.test.ts`
- Modify: `packages/agent-core/src/builtins/generative-ui.ts`
- Modify: `packages/agent-core/src/policies.ts`
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `scripts/fakeAgentProvider.mjs`

- [x] 先写失败测试：`submit_plan` 扁平 Schema、规划先于 ReAct、顺序完成计划项、失败/取消/预算收敛、先持久化后发事件、规划失败回退无计划、不占工具预算。
- [x] 实现规划 Schema、快照状态机、顺序执行与上下文提示。
- [x] 在 Gateway 产品运行时开启，更新 fake provider 支持规划请求。

### Task 6: 前端计划展示与恢复

**Files:**
- Modify: `packages/agent-react/src/agentMessage.ts`
- Modify: `packages/agent-react/src/agentEventReducer.ts`
- Modify: `src/models/agentContracts.ts`
- Modify: `src/models/agentSdkAdapter.ts`
- Create: `src/components/agent/agentPlanCard.tsx`
- Modify: `src/components/agent/agentMessageList.tsx`
- Modify: `src/components/agent/agentToolGroup.tsx`
- Create: `tests/e2e/unit/agent/agentPlanCard.test.tsx`
- Modify: `tests/e2e/unit/agent/agentSdkAdapter.test.ts`
- Modify: `packages/agent-react/src/agentEventReducer.test.ts`

- [x] 先写失败测试：`plan-update` 覆盖同修订、重连幂等、刷新恢复、终态更新、390px 无障碍状态。
- [x] 实现 plan Part UI、消息路由、Run announcement 和工具动作标签。
- [x] 在 MemoryAgentStore/Gateway 测试中覆盖计划快照恢复。

### Task 7: 集成、Playwright 与完整门禁

**Files:**
- Modify: `tests/e2e/modules/agent/chat.e2e.ts` 或新增 `tests/e2e/modules/agent/planning.e2e.ts`
- Modify: `tests/e2e/integration/migrations.integration_test.go`
- Modify: `apps/agent-gateway/src/server.test.ts`

- [x] 增加规划卡实时更新、刷新恢复、失败/取消与 390px E2E。
- [x] 运行相关 Vitest、`pnpm typecheck`、`pnpm build:packages`。
- [x] 运行 `pnpm test:go`、`go build ./...`、`go vet ./...`、`pnpm test`。
- [x] 运行相关 Playwright E2E、真实 MiMo 冒烟（若环境可用）、`git diff --check`。
- [x] 仅在全部完成后将 AG-09、AG-19、AG-28 标为 `已实现`。
