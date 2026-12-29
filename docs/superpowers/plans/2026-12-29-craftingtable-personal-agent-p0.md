# CraftingTable Personal Agent P0 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按已确认设计实现 AG-29、AG-30、AG-31、AG-32：单一本地助手身份与跨 Run 任务账本、Today / Docs 对象级上下文入口、P0 受控本地写操作与审批闭环、跨会话个人记忆，并保持现有聊天、规划、Ask Question、Generative UI、Today、Docs 行为不回归。

**Architecture:** 在现有自研 Agent Core + ModelPort + Go/SQLite 边界上扩展：Go 新增 Task、Action、Memory 作用域权威存储与事务执行器；Gateway 新增 Task / Action / Memory 代理 API、ActionBroker、扁平写动作与记忆提议工具；前端新增任务中心、动作审批卡、Today / Docs 入口与记忆管理页。每个需求在独立 worktree 中开发，从最新 `leeatMvp` 创建并独立验证。

**Tech Stack:** TypeScript, React, Zustand, Vitest, Playwright, Go, SQLite, Zod.

**Baseline:** `leeatMvp` / `f1abf50`
**Design:** [CraftingTable Personal Agent P0 设计](../specs/2026-12-29-craftingtable-personal-agent-p0-design.md)
**Research:** [CraftingTable Personal Agent 市场对齐调研](../../research/2026-12-29-personal-agent-market-alignment.md)

## 0. 执行纪律：worktree 优先（强制）

本计划按 `skills/worktree-task-flow/SKILL.md` 执行。仓库主工作区当前为 `C:\Users\李晓伟\.codex\visualizations\2026\11\04\01a1a5b3-7fb2-7900-a4ff-a0274e7cc468`（分支 `leeatMvp`）。本轮文档产物未提交；**开工前先经用户确认将本轮文档提交到 `leeatMvp`**（或在独立 `docs/personal-agent-p0` worktree 完成并 ff 合并），确认主工作区 `git status --short` 干净后，再从 `leeatMvp` 创建功能 worktree。功能代码不得直接写进主工作区 `leeatMvp`。

### 0.1 Worktree 总览

每条 P0 需求一个独立 worktree；基础分支一律为最新 `leeatMvp`，不从另一条功能分支再切 worktree。前一需求合并到 `leeatMvp` 并验证后，才从新的 `leeatMvp` HEAD 创建下一需求的 worktree。

| 需求 | 分支 | worktree 目录（仓库同级） | 负责范围 | 顺序 / 依赖 |
| --- | --- | --- | --- | --- |
| AG-29 | `feat/ag-29-task-ledger` | `<repo-parent>/<repo-name>-ag29-task-ledger` | 任务账本、Run/Session 绑定、任务中心、任务上下文、计划与进度回写 | 第 1 个；只依赖现有 Agent 基线 |
| AG-30 | `feat/ag-30-context-entry` | `<repo-parent>/<repo-name>-ag30-context-entry` | Today / Docs 发起入口、来源快照、from-source API、Docs 只读工具 | 第 2 个；依赖 AG-29 |
| AG-31 | `feat/ag-31-action-approval` | `<repo-parent>/<repo-name>-ag31-action-approval` | 动作账本、版本前置写入、审批执行与撤销、ActionBroker、动作卡 | 第 3 个；依赖 AG-29 |
| AG-32 | `feat/ag-32-memory-scopes` | `<repo-parent>/<repo-name>-ag32-memory-scopes` | 记忆作用域、多作用域召回、记忆提议与 `memory.create`、记忆管理页 | 第 4 个；依赖 AG-29、AG-31 |
| 收口 | `chore/personal-agent-p0-verification` | `<repo-parent>/<repo-name>-personal-agent-p0-verify` | 跨需求 E2E、全量门禁、需求与文档状态收口 | 第 5 个；四条需求全部合并到 `leeatMvp` 后 |

目录名按当前仓库展开为 `C:\Users\李晓伟\.codex\visualizations\2026\11\04\01a1a5b3-7fb2-7900-a4ff-a0274e7cc468-<slug>`；如工作区路径过长或被占用，先与用户确认替代目录，不换分支名。收口阶段也在独立 worktree 中完成，不直接改主工作区（见 Task 13）。

### 0.2 新建 worktree 固定步骤

每个 worktree 的第一个任务都执行以下步骤，并把结果写入实施记录：

- [ ] 探测主分支与最新基线：`git -C <main-worktree> rev-parse --abbrev-ref HEAD`、`git -C <main-worktree> rev-parse --short leeatMvp`、`git -C <main-worktree> status --short`。
- [ ] 创建：`git worktree add -b <branch> "<worktree-path>" leeatMvp`；若分支或目录已存在，停下向用户确认继续还是重开，不换名重复创建。
- [ ] 登记归属：

```bash
git -C "<worktree>" config extensions.worktreeConfig true
git -C "<worktree>" config --worktree worktree.owner "<self-label> @ <ISO-8601>"
git -C "<worktree>" config --worktree worktree.purpose "<AG-编号与一句话目标>"
git -C "<worktree>" config --worktree worktree.base "leeatMvp @ <short-sha>"
```

- [ ] 向用户报告 worktree 路径、分支名、base commit；之后所有文件读写、构建、测试与提交都只在该 worktree 内执行。
- [ ] 每次新增迁移前检查 `server/internal/platform/store/migrations/` 最大序号与 `git log leeatMvp -- server/internal/platform/store/migrations`：若目标序号已被占用，顺延到下一个空号、确认无旧库应用过旧文件名、同步文档引用；绝不修改已应用迁移内容（`001` 至 `011` 及后续已应用文件）。

### 0.3 合并与收尾规则（仅在用户要求合并时执行）

- 预检：在需求 worktree 中运行 `skills/worktree-task-flow/scripts/merge_preflight.sh --main leeatMvp`；Windows bash 受限时使用 `"C:/Program Files/Git/bin/bash.exe" skills/worktree-task-flow/scripts/merge_preflight.sh --main leeatMvp`（路径按实际 worktree 解析）。阻塞项未清零不合并。
- 集成：在需求 worktree 中 `git merge leeatMvp`；产生合并提交时用 `git commit --amend -m "chore(merge): integrate leeatMvp before merging <branch>"`；仅自动解决机械冲突，语义冲突停下问用户。
- 验证：合并前在需求 worktree 跑对应门禁，合并后回到主工作区执行 `git merge --ff-only <branch>`，再在主工作区跑同一门禁。
- 状态：需求验证门禁通过、准备合并时才把对应需求状态改为 `已实现`；合并后主工作区门禁必须复验通过。未合并的 worktree 保持 `待实现` 并在报告中标明；若合并后主工作区门禁失败，先修复或回退状态，不带失败收尾。
- 清理：默认保留 worktree 与分支；用户明确要求清理时用 `git worktree remove` + `git branch -d`。
- 边界：不修改其他 worktree 文件，不 stash / reset / checkout 主工作区的用户改动，不 `git push`，不 `--force`。

---

### Task 1: 设计定稿、需求登记与计划（已完成）

**Files:**
- Create: `docs/research/2026-12-29-personal-agent-market-alignment.md`
- Create: `docs/superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md`
- Create: `docs/superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md`
- Modify: `docs/requirements.md`

- [x] 确认三项取舍：普通聊天允许 `propose_local_action` 但不建 Task；Task 完成仅由用户触发；Docs 全文覆盖延后。
- [x] 设计状态改为“已确认（2026-12-29）”，补实施计划链接。
- [x] 登记 `AG-29` 至 `AG-35`，P0 四条改为 `待实现`，§4 反向索引纳入调研、设计与计划。
- [x] 校验链接、锚点、LF 与 `git diff --check`。
- [ ] 开工前由用户确认并提交本轮文档到 `leeatMvp`，确认主工作区干净后再建第一个功能 worktree。

---

## Worktree A：AG-29 任务账本（`feat/ag-29-task-ledger`）

### Task 2: 创建 worktree、迁移 012 与 Go 任务仓储

**Files:**
- Create: `server/internal/platform/store/migrations/012_agent_tasks.sql`
- Create: `server/internal/agent/domain/task.go`
- Create: `server/internal/agent/domain/task_test.go`
- Create: `server/internal/agent/core/task_repository.go`
- Modify: `server/internal/agent/core/repository.go`
- Create: `server/internal/platform/store/task_store.go`
- Create: `server/internal/platform/store/task_store_test.go`
- Modify: `server/internal/platform/store/agent_store.go`
- Modify: `server/internal/platform/store/agent_store_test.go`
- Modify: `server/internal/platform/store/plan_store.go`
- Modify: `tests/e2e/integration/migrations.integration_test.go`

- [ ] 执行 §0.2：从 `leeatMvp` 创建 `feat/ag-29-task-ledger` worktree 并登记 owner / purpose / base。
- [ ] 先写失败测试：`agent_tasks` 状态白名单与 `source_type` 约束；旧库从 `011` 升到 `012` 保留现有 Session / Run / 计划；普通聊天 `task_id` 保持 `NULL`；Task 事件追加；Task 状态按 `pending action` / `running run` 事实重算；用户完成、取消、归档、重开；取消 Task 的后续 Action 级联在 AG-31 补齐，本任务先锁定 Task 自身状态与事件。
- [ ] 实现 `012_agent_tasks.sql`：`agent_tasks`、`agent_task_events`、`agent_sessions.task_id`、`agent_runs.task_id` 与索引，字段与约束遵循设计 §3.2。
- [ ] 实现 `domain/task.go`：`TaskStatus`、`TaskSourceType`、`Task`、`TaskSource`、`TaskEvent` 与校验函数；`core/task_repository.go` 定义 `TaskRepository` 记录类型并嵌入 `GatewayRepository`。
- [ ] 实现 `store/task_store.go`：`CreateAgentTask`（本任务只支持 `manual`，来源快照在 AG-30 补齐）、`ListAgentTasks`、`GetAgentTask`、`UpdateAgentTask`、`AppendAgentTaskEvent`、`recomputeTaskStatusTx`；所有写操作与事件在同一事务。
- [ ] 修改 `agent_store.go`：创建 Session 支持可选 `taskId`；创建 Run（首次与重试）继承 Session 的 `task_id` 并校验一致；Run 创建、完成、失败、取消、中断、`RecoverInterruptedAgentRuns` 在同一事务内重算 Task 状态并追加 `run_started` / `run_finished`；Session 列表与详情返回 `taskId`。
- [ ] 修改 `plan_store.go`：`SaveAgentPlan` 保留消息 Part 写入，并在 Run 绑定 Task 时同步写 `agent_tasks.plan_json` / `plan_revision` 与 `plan_updated` 事件。
- [ ] 验证：`go test ./server/internal/agent/domain ./server/internal/platform/store ./tests/e2e/integration/...`、`go build ./...`、`go vet ./...`。

### Task 3: Go 内部 Task API、Gateway 任务 API 与任务上下文

**Files:**
- Create: `server/internal/agent/access/internal_task_controller.go`
- Create: `server/internal/agent/access/internal_task_controller_test.go`
- Modify: `server/internal/agent/access/internal_gateway_controller.go`
- Create: `apps/agent-gateway/src/tasks/client.ts`
- Create: `apps/agent-gateway/src/tasks/client.test.ts`
- Create: `apps/agent-gateway/src/tasks/controller.ts`
- Create: `apps/agent-gateway/src/tasks/context.ts`
- Create: `apps/agent-gateway/src/tasks/context.test.ts`
- Modify: `apps/agent-gateway/src/store/goHttpAgentStore.ts`
- Modify: `apps/agent-gateway/src/store/goHttpAgentStore.test.ts`
- Modify: `packages/agent/src/store/types.ts`
- Modify: `apps/agent-gateway/src/server.ts`
- Modify: `apps/agent-gateway/src/server.test.ts`
- Create: `apps/agent-gateway/src/tools/task.ts`
- Create: `apps/agent-gateway/src/tools/task.test.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `packages/agent-protocol/src/records.ts`
- Modify: `packages/agent-protocol/src/events.ts`
- Modify: `packages/agent-protocol/src/events.test.ts`
- Modify: `packages/agent-protocol/src/protocol.test.ts`

- [ ] 先写失败测试：`agent-protocol` 的 `AgentTaskSchema` 与 `task-update` 事件 Schema 往返；Go 内部 `task/create|list|get|update` 与 `task/session/create` 的参数、归属、404、幂等错误；Gateway `/api/agent/tasks*` 代理与统一错误体；Session 创建可带 `taskId`、不存在返回 404、聊天 Run 自动继承；Task 上下文只注入绑定 Task 的 Session，包含目标、来源、计划、进度并标注不可信；`update_task_progress` 仅 Task 会话可用且限制 500 字；计划更新后 Task 详情返回最新 `planRevision`。
- [ ] 实现 Go `internal_task_controller.go` 并在 `internal_gateway_controller.go` 注册；`createSession` 接受可选 `taskId` 并校验存在。
- [ ] 实现 Gateway `tasks/client.ts`、`tasks/controller.ts`，代理 `GET /api/agent/tasks`、`POST /api/agent/tasks`、`GET /api/agent/tasks/:taskId`、`PATCH /api/agent/tasks/:taskId`、`POST /api/agent/tasks/:taskId/sessions`；返回结构与设计 §4.2 一致（列表 `{ items }`，详情聚合 `sessions`、`plan`、`progressSummary`、`events`，预留 `actions` 空数组给 AG-31）。
- [ ] 扩展 `GoHttpAgentStore` 与 `packages/agent/src/store/types.ts`：Session 类型增加可选 `taskId`；`createSession` 支持 `taskId`。
- [ ] 实现 `tasks/context.ts` 与 `main.ts` 的 `systemContextProvider`：将现有会话记忆召回与 Task 上下文合并注入；普通聊天仅保留现有记忆召回。
- [ ] 实现 `tools/task.ts` 的 `update_task_progress`（调用 Go `task/update` 写 `progressSummary`），并接入 `main.ts` 工具注册。
- [ ] 扩展 `packages/agent-protocol`：新增 `AgentTaskSchema` 与 `task-update` 事件（完整 Task 快照）；Gateway 在 Task 状态、计划或进度变化且存在活跃 Run 时写入该事件，活跃 Run 流内按 `task.id` 幂等覆盖；无活跃 Run 时以 REST 返回为准。
- [ ] 验证：`go test ./server/internal/agent/access/...`、`pnpm test:gateway`、`pnpm typecheck`；如改了 `agent-protocol` 先 `pnpm build:packages`。

### Task 4: 前端任务中心、任务详情与路由

**Files:**
- Modify: `packages/agent-react/src/useAgent.ts`
- Modify: `packages/agent-react/src/useAgent.test.tsx`
- Modify: `src/controllers/AgentRunProvider.tsx`
- Modify: `src/models/agentContracts.ts`
- Create: `src/models/agentTaskContracts.ts`
- Create: `src/models/agentTaskModel.ts`
- Create: `src/models/agentTaskModel.test.ts`
- Create: `src/models/agentTaskTransport.ts`
- Create: `src/controllers/stores/agentTaskStore.ts` 与 `src/controllers/stores/agentTaskStore.test.ts`
- Create: `src/controllers/effects/useAgentTaskEffect.ts` 与 `src/controllers/effects/useAgentTaskEffect.test.ts`
- Create: `src/components/agent/agentTaskList.tsx`
- Create: `src/components/agent/agentTaskDetail.tsx`
- Create: `src/components/agent/agentTaskTimeline.tsx`
- Modify: `src/components/agent/agentSidebar.tsx` 与 `tests/e2e/unit/agent/agentSidebar.test.tsx`
- Modify: `src/pages/agent/index.tsx` 与 `tests/e2e/unit/agent/agentPage.test.tsx`
- Create: `src/pages/agent/taskPage.tsx`
- Modify: `src/router/index.tsx`
- Create: `tests/e2e/unit/agent/agentTaskList.test.tsx`、`tests/e2e/unit/agent/agentTaskDetail.test.tsx`

- [ ] 先写失败测试：`useAgent` 的 `onEvent` 回调把 `task-update` 交给 `agentTaskStore`；`agentTaskStore` 幂等 upsert、筛选、加载详情；任务列表状态/来源/计划进度/待确认数量展示；普通聊天不展示任务导航；侧栏分区与 `/agent`、`/agent/tasks/:taskId`、旧 `/agent/:sessionId` 路由；390px 无横向溢出。
- [ ] 扩展 `useAgent` 可选 `onEvent`；`AgentRunProvider` 在收到 `task-update` 时调用 `agentTaskStore`。
- [ ] 实现 `agentTaskTransport.ts`、`agentTaskModel.ts`、`agentTaskStore.ts`、`useAgentTaskEffect.ts`，保持 MVC：View 读 Store、Effect 调 Model。
- [ ] 实现 `pages/agent/index.tsx` 的任务/对话入口与 `pages/agent/taskPage.tsx` 任务详情骨架：头部（标题、状态、来源链接、完成/取消/归档/重开、继续对话）、当前计划与进度（复用 `AgentPlanCard`）、关联 Sessions/Runs 与时间线、预留待确认动作区（AG-31 填充）。
- [ ] 改造 `AgentSidebar`：`新建任务`、`新建对话`、任务分区与对话分区；记忆入口留到 AG-32。
- [ ] 实现新建任务的最小流程：手动输入标题/目标后调用 `POST /api/agent/tasks` 并进入任务详情；首轮指令发送沿用现有聊天通道。
- [ ] 验证：`pnpm typecheck`、`pnpm test:gateway`、相关 Vitest（`pnpm test -- tests/e2e/unit/agent/... packages/agent-react packages/agent-protocol`）。
- [ ] 在 `feat/ag-29-task-ledger` 完成合并前检查：提交代码（Conventional Commits，仅暂存本需求文件），按 §0.3 等用户确认后合并；若尚未合并，保持需求状态 `待实现`。

---

## Worktree B：AG-30 上下文入口（`feat/ag-30-context-entry`）

### Task 5: 创建 worktree、from-source 创建与 Docs 只读工具

**Files:**
- Modify: `server/internal/platform/store/task_store.go`（来源快照创建）
- Modify: `server/internal/platform/store/task_store_test.go`
- Modify: `server/internal/agent/core/task_repository.go`（from-source 记录类型）
- Modify: `server/internal/agent/access/internal_task_controller.go` 与测试
- Modify: `apps/agent-gateway/src/tasks/client.ts`、`tasks/controller.ts`、`tasks/client.test.ts`
- Create: `apps/agent-gateway/src/tools/docs.ts`
- Create: `apps/agent-gateway/src/tools/docs.test.ts`
- Modify: `apps/agent-gateway/src/main.ts`

- [ ] 执行 §0.2：确认 AG-29 已合并到最新 `leeatMvp`（或用户明确同意以指定基线继续），从 `leeatMvp` 创建 `feat/ag-30-context-entry`。
- [ ] 先写失败测试：Today 事项来源快照包含 ID、标题、状态、日期、描述截断和 `updated_at`；Docs 来源包含文档 ID、标题、版本、选区文本截断（最多 4000 字符并标记 `truncated`）；已删除来源、文件夹、不存在 ID 返回错误且不创建 Task；`POST /api/agent/tasks/from-source` 返回 `{ task, session }`；来源更新/删除后 Task 仍可读且快照不变；`docs_list` / `docs_get` 只读、正文按预算截断、不暴露写操作。
- [ ] 实现 `task_store.go` 的 `CreateAgentTaskFromSource`：在事务内读取 `items` 或 `doc_nodes` 当前行并生成来源快照，创建 Task 与首个 Session；来源解析在 Go 完成，不接受客户端伪造快照。
- [ ] 扩展 Go 内部 `task/create` 或新增 `task/create-from-source` 请求类型，并在 Gateway `tasks/controller.ts` 暴露 `POST /api/agent/tasks/from-source`。
- [ ] 实现 `tools/docs.ts`：`docs_list` 调用 `/api/v1/docs/tree`，`docs_get` 调用 `/api/v1/docs/item?id=`，按现有上下文裁剪约定截断内容；在 `main.ts` 注册到工具表与 Docs 技能（如现有技能机制需要）。
- [ ] 验证：`go test ./server/internal/platform/store ./server/internal/agent/access/...`、`pnpm test:gateway`。

### Task 6: 前端 Today / Docs 入口与共享发起组件

**Files:**
- Create: `src/components/agent/agentTaskLauncher.tsx`
- Create: `tests/e2e/unit/agent/agentTaskLauncher.test.tsx`
- Modify: `src/models/agentTaskTransport.ts`（`createTaskFromSource`）
- Modify: `src/models/agentTaskModel.ts` 与测试
- Modify: `src/controllers/effects/useAgentTaskEffect.ts` 与测试
- Modify: `src/components/today/itemTimeline.tsx` 与对应 Today 单元测试
- Modify: `src/components/docs/docEditor.tsx`（暴露当前选区文本）
- Modify: `src/pages/docs/docPage.tsx` 与 Docs 单元测试
- Modify: `src/router/index.tsx`（确保任务创建后跳转可达）

- [ ] 先写失败测试：Today 条目菜单出现“交给 Agent”，输入层展示来源条与可选指令，提交调用 from-source 并跳转 `/agent/tasks/:taskId`；Docs 有选区时携带选中的 Markdown 文本、可取消携带，无选区只携带文档引用；提交期间防重复、失败保留输入并显示行内错误；首轮 Run 失败时 Task 保留且任务详情提供“重新发送”；390px 与键盘操作。
- [ ] 实现 `agentTaskLauncher.tsx`：来源摘要、可选指令输入、提交/取消、行内错误、禁用重复提交。
- [ ] 在 `itemTimeline.tsx` 的条目操作区接入 Today 入口；在 `docPage.tsx` 工具栏接入 Docs 入口，并让 `DocEditor` 提供当前选区文本读取能力。
- [ ] 实现 `createTaskFromSource` 模型与 Effect：创建成功写入 `agentTaskStore`、导航到任务详情；以首条用户消息走现有聊天发送；首轮失败保留 Task 并提供重试入口（不重复创建 Task）。
- [ ] 验证：`pnpm typecheck`、相关 Vitest；`feat/ag-30-context-entry` 合并前按 §0.3 执行。

---

## Worktree C：AG-31 受控动作与审批（`feat/ag-31-action-approval`）

### Task 7: 创建 worktree、迁移 013、版本前置与 Action 执行器

**Files:**
- Create: `server/internal/platform/store/migrations/013_agent_actions.sql`
- Create: `server/internal/agent/domain/action.go`
- Create: `server/internal/agent/domain/action_test.go`
- Create: `server/internal/agent/core/action_repository.go`
- Modify: `server/internal/agent/core/repository.go`
- Create: `server/internal/platform/store/action_store.go`
- Create: `server/internal/platform/store/action_store_test.go`
- Create: `server/internal/platform/store/action_version_test.go`
- Modify: `server/internal/platform/store/sqlite_store.go`
- Modify: `server/internal/platform/store/doc_node_store.go`
- Modify: `server/internal/platform/store/doc_node_store_test.go`
- Modify: `server/internal/platform/store/task_store.go`（取消任务级联取消 pending Action）
- Modify: `tests/e2e/integration/migrations.integration_test.go`

- [ ] 执行 §0.2：从最新 `leeatMvp` 创建 `feat/ag-31-action-approval`。
- [ ] 先写失败测试：`agent_actions` 状态/目标类型/风险约束；Today 与 Docs 同毫秒连续写入 `updated_at` 严格递增；动作预览由 Go 从真实数据生成；提出动作不写业务表；8 种 Today/Docs 动作的领域校验、版本 CAS、冲突不覆盖、重复批准幂等、拒绝零写入、事务失败无部分写入；撤销条件与 8 种逆操作；取消 Task 批量取消 pending Action。
- [ ] 实现 `013_agent_actions.sql` 与 `domain/action.go`（动作白名单、状态、输入/预览/结果/撤销结构、字段校验复用 `today.TimeRangeProblem`、`today.FormatTimestamp`、`docs.NormalizeTitle`、`docs.MaxTitleRunes`、`docs.MaxContentRunes` 等现有规则）。
- [ ] 修改 Today / Docs 仓储写路径，保证每行 `updated_at` 严格单调递增（毫秒碰撞至少 +1ms），并提供事务内版本条件写入所需辅助方法；不破坏现有 `/api/v1/today` 与 `/api/v1/docs` 契约。
- [ ] 实现 `action_store.go`：`ProposeAgentAction`（绑定当前版本、生成预览、唯一幂等键 `runId:providerCallId`）、`ListAgentActions`、`GetAgentAction`、`DecideAgentAction`（单事务内状态检查、CAS、Today/Docs 写入、`executed`/`rejected`/`conflict`/`failed`、结果与撤销信息、Task 事件与状态重算）、`UndoAgentAction`（执行后版本校验与逆操作）。
- [ ] 在 `task_store.go` 的取消 Task 事务内把关联 `pending` Action 置为 `cancelled`，并补测试。
- [ ] 验证：`go test ./server/internal/platform/store ./server/internal/agent/domain ./tests/e2e/integration/...`、`go build ./...`、`go vet ./...`。

### Task 8: Action 内部 API、Gateway Broker、模型工具与 SSE

**Files:**
- Create: `server/internal/agent/access/internal_action_controller.go` 与 `internal_action_controller_test.go`
- Modify: `server/internal/agent/access/internal_gateway_controller.go`
- Create: `apps/agent-gateway/src/actions/client.ts` 与 `client.test.ts`
- Create: `apps/agent-gateway/src/actions/broker.ts` 与 `broker.test.ts`
- Create: `apps/agent-gateway/src/actions/controller.ts` 与测试
- Create: `apps/agent-gateway/src/tools/localActions.ts` 与 `localActions.test.ts`
- Modify: `apps/agent-gateway/src/server.ts` 与 `server.test.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `apps/agent-gateway/src/runs/manager.ts` 与 `runs/manager.test.ts`
- Modify: `packages/agent-protocol/src/records.ts`、`events.ts` 与测试（`ActionSnapshotSchema`、`action-update`）
- Modify: `apps/agent-gateway/src/tasks/controller.ts`（任务详情填充 actions）

- [ ] 先写失败测试：`propose_local_action` 扁平 Schema（无 `anyOf`/`oneOf`）按 `actionKind` 校验；运行时注入 `sessionId`/`runId`/`providerCallId`，不接受模型自报；工具调用阻塞等待 ActionBroker，批准/拒绝/冲突/失败结果回填同一 Run；运行取消或网关停止时清理 waiter；无活跃 Run 时 REST 决策仍可执行并返回结果；重复决定幂等；`GET /api/agent/actions`、`POST /api/agent/actions/:actionId/decision`、`POST .../undo` 路由与归属校验；`action-update` 与 `task-update` 在活跃 Run 流中幂等广播；Task 详情含待批准与历史 Action。
- [ ] 实现 Go `internal_action_controller.go`：`action/propose|list|get|decide|undo`，并注册到内部路由。
- [ ] 实现 Gateway `actions/client.ts`、`actions/controller.ts`、`actions/broker.ts`；决策/撤销路由先调 Go，成功后唤醒 broker 并向活跃 Run Journal 写入 `action-update` / `task-update` 事件；无活跃 Run 时仍返回最新 Action 与 Task。
- [ ] 实现 `tools/localActions.ts`：单个扁平 `propose_local_action` 工具，生成 `idempotencyKey = runId:providerCallId`，调用 Go propose 后等待 ActionBroker，返回 `{ status, action }` 作为 ToolResult；只在 `main.ts` 注册高层工具，不暴露 raw Today/Docs 写 API。
- [ ] 扩展 RunManager 支持已存在的活跃 Run 追加完整快照事件，并保持事件序号与 Journal 一致。
- [ ] 验证：`pnpm build:packages`、`pnpm test:gateway`、`go test ./server/internal/agent/access/...`、`pnpm typecheck`。

### Task 9: 前端动作卡、待批准区与撤销交互

**Files:**
- Create: `src/components/agent/agentActionCard.tsx`
- Create: `tests/e2e/unit/agent/agentActionCard.test.tsx`
- Modify: `src/models/agentTaskContracts.ts`（Action 类型）
- Modify: `src/models/agentTaskModel.ts` / `agentTaskTransport.ts`（list/decide/undo）
- Modify: `src/controllers/stores/agentTaskStore.ts`（按 `action.id` upsert、待批准计数、undo 状态）
- Modify: `src/controllers/effects/useAgentTaskEffect.ts`
- Modify: `src/controllers/AgentRunProvider.tsx`（消费 `action-update`）
- Modify: `src/components/agent/agentTaskDetail.tsx`（待确认区、结果与撤销）

- [ ] 先写失败测试：动作卡按动作类型展示服务端预览（今日字段前后对比、Docs 追加 `+` 行 diff、删除完整快照）；高风险动作主按钮为 destructive 且初始焦点不在批准；批准/拒绝调用后只更新对应 Action；执行后显示结果与可撤销入口；冲突/失败/已撤销/撤销失败有明确文案且不自动重试；`aria-live` 播报状态；diff 不只用颜色；390px 无横向溢出。
- [ ] 实现 Action 契约、Model / Transport 与 Store 的决策/撤销方法；错误写入 Store，不吞错。
- [ ] 实现 `agentActionCard.tsx` 与任务详情待确认区：待批准置顶，已执行/已拒绝/冲突折叠到执行记录；按钮使用动词文案（完成事项、删除事项、追加到文档等）；展开长预览。
- [ ] 接入 `action-update` SSE 回调与页面刷新后的动作列表重拉。
- [ ] 验证：`pnpm typecheck`、相关 Vitest；`feat/ag-31-action-approval` 合并前按 §0.3 执行。

---

## Worktree D：AG-32 跨会话个人记忆（`feat/ag-32-memory-scopes`）

### Task 10: 创建 worktree、迁移 014 与 Go 作用域记忆仓储

**Files:**
- Create: `server/internal/platform/store/migrations/014_agent_memory_scopes.sql`
- Modify: `server/internal/agent/domain/memory.go`
- Modify: `server/internal/agent/core/repository.go`
- Modify: `server/internal/platform/store/memory_store.go`
- Modify: `server/internal/platform/store/memory_store_test.go`
- Modify: `server/internal/agent/access/internal_gateway_controller.go` 与 `internal_gateway_controller_test.go`
- Modify: `tests/e2e/integration/migrations.integration_test.go`

- [ ] 执行 §0.2：从最新 `leeatMvp` 创建 `feat/ag-32-memory-scopes`。
- [ ] 先写失败测试：旧 `agent_memories` 行迁移为 `scope=session` 且 ID/内容/时间保留；三作用域约束与唯一索引；模型 `memory_write` 仅写当前 Session；`memory_delete` 工具仅允许删除当前 Session 作用域；用户可按 scope / taskId / sessionId / status / 搜索词列出、创建、编辑、停用、启用、删除；Global 跨会话召回、Task 仅同任务召回、Session 隔离；停用与删除立即不参与召回/检索；用户编辑 key 冲突报错；空内容/超长/非法 kind 拒绝。
- [ ] 实现 `014_agent_memory_scopes.sql`（按设计 §3.4 重建表、迁移旧数据、重建索引），确保不修改 `009`。
- [ ] 扩展 `domain/memory.go`：`MemoryScope`、`MemoryOrigin`、`MemoryStatus`、`Memory` 增加 `scope`、`taskId`、`origin`、`status` 等字段，JSON 兼容旧字段。
- [ ] 重写 `memory_store.go`：保持现有 `WriteAgentMemory`（session）/`SearchAgentMemories`/`DeleteAgentMemory`/`ListAgentMemories` 行为兼容；新增用户 CRUD、按作用域列表、跨作用域召回查询与作用域化搜索；删除保持硬删除语义。
- [ ] 扩展 Go 内部记忆接口（write/search/delete/list 支持作用域；新增 `memory/create`、`memory/update`、`memory/user-delete` 或等价路由），所有查询强制带允许作用域过滤；模型工具接口不得删除 Global / Task 记忆。
- [ ] 验证：`go test ./server/internal/platform/store ./server/internal/agent/access/... ./tests/e2e/integration/...`、`go build ./...`、`go vet ./...`。

### Task 11: `memory.create` 动作执行、Gateway 多作用域召回与 `propose_memory`

**Files:**
- Modify: `server/internal/platform/store/action_store.go`（支持 `memory.create` 提议/批准/拒绝/撤销）
- Modify: `server/internal/platform/store/action_store_test.go`
- Modify: `apps/agent-gateway/src/memory/client.ts` 与 `client.test.ts`
- Modify: `apps/agent-gateway/src/memory/recall.ts` 与 `recall.test.ts`
- Create: `apps/agent-gateway/src/memory/controller.ts` 与测试
- Modify: `apps/agent-gateway/src/tools/memory.ts` 与 `memory.test.ts`
- Modify: `apps/agent-gateway/src/server.ts`、`main.ts` 与 `server.test.ts`

- [ ] 先写失败测试：`propose_memory` 仅允许 `task`（需 Task 会话）与 `global`，生成 pending Action；批准后写入对应作用域记忆、拒绝零写入、撤销删除创建的记录；模型 `memory_write` 不变且不能直写 Task / Global；`memory_search` 扩展 scope 但运行时注入归属，跨任务/跨会话不可见；召回确定性合并（每作用域先保留 2 条，剩余按 `updated_at DESC, id ASC` 填满最多 8 条，2000 字符预算，截断标记）；注入标注 scope 与不可信声明；浏览器 `/api/agent/memories*` 代理 list/create/update/delete。
- [ ] 扩展 `action_store.go` 支持 `memory.create`（预览展示 scope/kind/key/内容；批准事务插入记忆并标记 `origin=proposal_approved`；撤销仅当该记忆行未被用户修改时删除）。
- [ ] 实现 Gateway `memory/controller.ts` 与 `server.ts` 路由；扩展 `MemoryClient` 支持作用域参数、用户 CRUD 与召回列表。
- [ ] 更新 `memory/recall.ts` 为多作用域确定性召回，`main.ts` 的 `systemContextProvider` 组合 Task 上下文与多作用域记忆；更新 `tools/memory.ts` 的 `memory_search`（可选 scope）与新增 `propose_memory`（复用 ActionBroker）。
- [ ] 验证：`pnpm test:gateway`、`go test ./server/internal/platform/store ./server/internal/agent/access/...`、`pnpm typecheck`。

### Task 12: 前端记忆管理页

**Files:**
- Create: `src/models/agentMemoryContracts.ts`
- Create: `src/models/agentMemoryModel.ts` 与 `src/models/agentMemoryModel.test.ts`
- Create: `src/controllers/stores/agentMemoryStore.ts` 与 `agentMemoryStore.test.ts`
- Create: `src/controllers/effects/useAgentMemoryEffect.ts` 与 `useAgentMemoryEffect.test.ts`
- Create: `src/components/agent/agentMemoryManager.tsx` 与 `tests/e2e/unit/agent/agentMemoryManager.test.tsx`
- Create: `src/pages/agent/memoryPage.tsx`
- Modify: `src/router/index.tsx`（`/agent/memory`）
- Modify: `src/components/agent/agentSidebar.tsx`（记忆入口）与测试

- [ ] 先写失败测试：作用域筛选（全部/全局/任务/会话）、任务/会话名归属展示、搜索；用户新增/编辑/停用/启用/删除；任务作用域需选择 Task；删除二次确认且删除后列表与召回状态更新；冲突/错误行内提示；390px、键盘与 ARIA 标签；普通会话不受记忆页改动影响。
- [ ] 实现契约 / Model / Store / Effect（MVC 边界：View 读 Store、Effect 调 Model）。
- [ ] 实现 `agentMemoryManager.tsx` 与 `/agent/memory` 页面：列表行、筛选、创建/编辑表单、启用停用、删除确认、信任说明。
- [ ] 验证：`pnpm typecheck`、相关 Vitest；`feat/ag-32-memory-scopes` 合并前按 §0.3 执行。

---

## Task 13: 跨需求集成、全量门禁与收口

**Files:**
- Create: `tests/e2e/modules/agent/personalAgent.e2e.ts`（或按场景拆分同名目录文件）
- Modify: `tests/e2e/modules/agent/responsive.e2e.ts`
- Modify: `tests/e2e/integration/migrations.integration_test.go`
- Modify: `scripts/fakeAgentProvider.mjs`（提供可脚本化的 `propose_local_action` / `propose_memory` 场景）
- Modify: `docs/requirements.md`（四条状态改 `已实现`，§4 计划行状态）
- Modify: `docs/superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md`（状态更新为已实现/已交付，如适用）
- Modify: `docs/superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md`（勾选与交付记录）

- [ ] 确认 AG-29、AG-30、AG-31、AG-32 均已按 §0.3 合并到 `leeatMvp` 并通过各自门禁；执行 §0.2，从最新 `leeatMvp` 创建 `chore/personal-agent-p0-verification` worktree（目录 `<repo-parent>/<repo-name>-personal-agent-p0-verify`）并登记 owner / purpose / base。
- [ ] 增加 Playwright E2E：Today 发起任务 → 计划与进度可见 → 提出动作 → 拒绝零写入 → 重新提出并批准 → 结果与撤销；Docs 选区发起 → 追加 diff → 撤销；目标被后续修改时批准冲突且不覆盖（可在 E2E 通过双入口修改，或由 Go/Server 测试覆盖并在 E2E 断言冲突 UI）；刷新后待批准动作恢复；记忆 CRUD 与新会话召回 Global / Task 记忆且不泄露其他 Task / Session；390px 无横向溢出、键盘可完成审批。
- [ ] 运行全量门禁：`go build ./...`、`go vet ./...`、`pnpm test:go`、`pnpm build:packages`、`pnpm typecheck`、`pnpm test`、`pnpm test:gateway`、相关 `pnpm test:e2e`（含 `personalAgent.e2e.ts`、`responsive.e2e.ts` 及既有 agent/planning/ask-question/generative-ui 回归）。
- [ ] 实测发现的问题按 `issues/AGENTS.md` 先登记 `issues/`（含现象、复现、证据；未复现标 `待复现`），修复后补回归用例并更新索引。
- [ ] 全量门禁与 E2E 在本 worktree 通过后，将 `AG-29` 至 `AG-32` 改为 `已实现`，更新 §4 反向索引与设计 / 计划状态；按 §0.3 提交并合并到 `leeatMvp`，在主工作区复跑全量门禁；确认 `git diff --check`、LF 行尾（`git ls-files --eol` 无文本 CRLF）。
- [ ] 合并方式与默认保留 worktree、分支的说明写入最终报告；清理仅在用户明确要求时执行。

---

## 验证命令速查

```bash
# Go
go build ./...
go vet ./...
go test ./server/internal/agent/... ./server/internal/platform/store/... ./tests/e2e/integration/...
pnpm test:go

# Gateway / 协议 / 前端
pnpm build:packages
pnpm test:gateway
pnpm typecheck
pnpm test

# E2E（实现阶段按改动范围）
pnpm test:e2e -- tests/e2e/modules/agent/personalAgent.e2e.ts
pnpm test:e2e -- tests/e2e/modules/agent/responsive.e2e.ts
```

## 完成定义（DoD）

- 四条 P0 需求各有独立 worktree / 分支记录，合并到 `leeatMvp` 并完成合并前后门禁。
- `001` 至 `011` 未被修改，`012` 至 `014` 在空库与旧库副本上均可迁移且旧数据保留。
- 所有写动作先预览、逐次批准、版本冲突不覆盖、幂等可重试、可撤销或明确撤销失败。
- 普通聊天、既有 Session / Run / SSE / 规划 / Ask Question / Generative UI / Today / Docs / 设置不回归。
- 需求表、§4 反向索引、设计、计划状态一致；worktree 默认保留并可在最终报告中逐项核对。 
