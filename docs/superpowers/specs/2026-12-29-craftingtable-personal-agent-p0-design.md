# CraftingTable Personal Agent P0 设计

日期：2026-12-29
状态：已确认（2026-12-29）
范围：AG-29、AG-30、AG-31、AG-32
基线：`leeatMvp` / `f1abf50`
调研：[CraftingTable Personal Agent 市场对齐调研](../../research/2026-12-29-personal-agent-market-alignment.md)（§7、§8、§9）
实施计划：[CraftingTable Personal Agent P0 实施计划](../plans/2026-12-29-craftingtable-personal-agent-p0.md)
关联需求：AG-03、AG-04、AG-05、AG-19、AG-28

## 1. 目标、非目标与原则

### 1.1 目标

把 CraftingTable 从“用户发起的 Agent 工作台”推进为本地 Personal Agent 的第一阶段，形成一条完整、可信、可验收的闭环：

```text
从 Today 或 Docs 发起（或手动新建任务）
  -> 建立持续 Task
  -> Agent 读取来源并规划
  -> 提出具体本地动作
  -> 用户预览、批准或拒绝
  -> 写入本地数据
  -> 展示结果并允许撤销
  -> 保存必要记忆与任务进度
```

四条需求的边界：

| 需求 | 本设计负责 | 本设计不负责 |
| --- | --- | --- |
| AG-29 | 单一本地助手身份、跨 Run 的 Task 账本、任务状态与事件时间线 | 多 Agent、组织身份、跨设备同步 |
| AG-30 | Today / Docs 对象级“交给 Agent”入口与来源快照 | 外部邮件、日历连接器 |
| AG-31 | P0 本地写动作子集：预览、批准、拒绝、幂等执行、冲突保护、撤销 | 通用审批框架（AG-03）、Shell / 文件系统 / 浏览器 / 沙箱（AG-04）、MCP（AG-06） |
| AG-32 | 跨会话个人记忆：全局 / 任务 / 会话作用域、召回、用户管理 | 图谱、LLM 蒸馏、向量记忆、主动推送 |

### 1.2 非目标

- 不做 P1 / P2：本地主动调度、站内提醒、定时规则、外部连接器、Web 搜索、MCP、隔离执行、跨设备同步。
- 不替换现有自研 Agent Core、`ModelPort`、SSE 协议、`ask_question`、Generative UI 或 Go 持久化架构。
- 不把普通聊天强制变成 Task；只有显式委托或从 Today / Docs 发起才创建 Task。
- 不开放 Today / Docs 之外的业务写入；模型不能直接调用 raw 业务写 API。
- 不承诺关闭应用或 Gateway 重启后继续执行；未批准动作不自动执行，也不自动恢复原 Run。
- 不实现动作自动过期、“始终允许此类动作”或风险记忆；P0 所有业务写动作都逐次批准。
- 不实现 Docs 全文覆盖、重命名、移动或文件夹创建；P0 只做文档创建与追加。

### 1.3 对齐原则

- **本地数据权威**：Task、Action、Memory、业务数据的权威副本都在 Go + SQLite。
- **先治理后行动**：没有预览、版本前置条件和审计的动作不能执行。
- **过程可解释**：任务来源、当前计划、待批准动作、执行结果和撤销结果都能回到具体对象与版本。
- **记忆不是权限**：记忆始终作为不可信上下文注入，不能授权工具、不能批准动作。

## 2. 产品模型

### 2.1 对象关系

```text
Assistant（单一本地身份）
  └─ Task（持续任务；目标、来源、状态、当前计划、进度、结果）
       ├─ Session（任务的对话线程；一个 Task 可有多个 Session）
       │    └─ Run（一次执行尝试；沿用现有 Run 生命周期）
       │         └─ ToolInvocation（含 propose_local_action / propose_memory）
       ├─ Action（待批准 / 已执行 / 已撤销的本地写动作，可关联 Run）
       ├─ TaskEvent（任务时间线：创建、计划、动作、结果、完成等）
       └─ Memory（作用域为 task 或 global 的用户批准记忆）

普通聊天：Session（task_id 为空）-> Run，不创建 Task。
```

核心定义：

- **Assistant**：固定为本地单用户助手，不引入 `assistantId` 选择器或多 Agent 路由；UI 统一称“我的 Agent”。
- **Task**：用户可见的持续工作对象。即使没有活跃 Run，Task 仍保存目标、来源快照、当前计划、进度摘要和关联结果。
- **Session**：对话线程。普通问答保持现有的无 Task Session；任务对话通过可空 `task_id` 绑定 Task。一个 Task 可以有多个 Session，用于继续对话或另开线程。
- **Run**：一次执行尝试。不新增 Run 状态，`waiting_for_approval` 是 Task / Action 的状态，不是 Run 状态。等待审批期间当前 Run 仍为 `running`，与 `ask_question` 的阻塞语义一致。
- **Plan**：Run 内计划快照继续保存在 `agent_message_parts.plan_json`，保留历史；当 Run 绑定 Task 时，同一计划快照同时写入 `agent_tasks.plan_json`，成为 Task 的当前计划，Task 不依赖某一条消息。
- **Action**：模型提出的写操作意图，而不是模型声称“已完成”。只有用户批准且 Go 事务执行成功后，业务数据才改变。
- **Memory**：沿用现有五种 `kind`（`preference`、`fact`、`profile`、`behavior`、`experience`），新增作用域 `session`、`task`、`global`。

### 2.2 Task 状态

P0 只引入六个状态，不建大型工作流：

| 状态 | 含义 |
| --- | --- |
| `open` | 已创建，等待用户继续或没有活跃执行 |
| `in_progress` | 有活跃 Run 正在执行 |
| `waiting_for_approval` | 至少有一个 `pending` Action 等待用户决定 |
| `completed` | 用户确认完成（或结果已确认后手动完成） |
| `cancelled` | 用户取消；未决定 Action 同时变为 `cancelled` |
| `archived` | 用户归档；只从默认列表隐藏，不删除数据 |

状态由 Go 根据事实事件重算，避免前端或模型各自猜测：

1. `cancelled`、`archived` 是用户显式设置，保持到用户恢复；恢复后重新按事实计算。
2. 普通状态下，存在 `pending` Action 优先显示 `waiting_for_approval`。
3. 没有待批准 Action 时，存在 `running` Run 显示 `in_progress`。
4. 其余情况为 `open`。
5. 用户点击完成后为 `completed`；对已完成 Task 发起新 Run 或点击“重新打开”时回到 `open` / `in_progress`。
6. 模型只能更新进度摘要和计划，不能直接把 Task 标为 `completed`、`cancelled` 或 `archived`。

重算在 Go 的同一事务内完成：Run 创建 / 结束、Action 提出 / 决定、Task 用户操作都要触发并写入 `updated_at`。

### 2.3 身份与会话

- 现有 `/agent` 保留，不新建第二套 Agent 页面。
- `agent_sessions.task_id` 与 `agent_runs.task_id` 为可空外键；普通聊天的既有数据迁移后保持 `NULL`，行为不变。
- 创建 Run 时校验 `run.task_id = session.task_id`，防止跨任务串线。
- 会话标题仍由现有逻辑生成；Task 标题来自用户输入、Today 事项标题或文档标题，可由用户在任务详情修改。

## 3. 持久化与迁移

### 3.1 迁移清单

只新增迁移，绝不修改已应用的 `001` 至 `011`：

| 迁移 | 内容 |
| --- | --- |
| `012_agent_tasks.sql` | `agent_tasks`、`agent_task_events`，以及 `agent_sessions.task_id`、`agent_runs.task_id` |
| `013_agent_actions.sql` | `agent_actions` 与索引 |
| `014_agent_memory_scopes.sql` | 重建 `agent_memories` 支持作用域，迁移现有会话记忆 |

迁移在现有迁移机制内按序号执行并记录 SHA-256；每个迁移保持幂等、可在空库与已有数据上重复验证。

### 3.2 任务账本（012）

```sql
CREATE TABLE agent_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('open', 'in_progress', 'waiting_for_approval', 'completed', 'cancelled', 'archived')
  ),
  source_type TEXT NOT NULL CHECK (source_type IN ('today_item', 'doc', 'manual')),
  source_id TEXT,
  source_version TEXT,
  source_label TEXT,
  source_excerpt TEXT,
  source_snapshot_json TEXT,
  primary_session_id TEXT REFERENCES agent_sessions(id) ON DELETE SET NULL,
  plan_json TEXT,
  plan_revision INTEGER NOT NULL DEFAULT 0,
  progress_summary TEXT NOT NULL DEFAULT '',
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  archived_at TEXT,
  CHECK (
    (source_type = 'manual' AND source_id IS NULL)
    OR (source_type <> 'manual' AND source_id IS NOT NULL)
  )
);

CREATE TABLE agent_task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES agent_sessions(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  action_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

ALTER TABLE agent_sessions ADD COLUMN task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL;
ALTER TABLE agent_runs ADD COLUMN task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL;
```

约束与索引：

- `source_id` 不做外键：Today 条目是软删墓碑，Docs 节点也可能被删除；Task 保存来源快照与版本，是否有效在执行动作时重新检查。
- `source_version` 记录创建任务时的 `updated_at`；Today 事项另存结构化快照（标题、状态、日期、描述截断），Docs 保存标题与选中文本或开头摘录。
- `agent_task_events.event_type` 至少覆盖：`task_created`、`run_started`、`run_finished`、`plan_updated`、`progress_updated`、`action_proposed`、`action_executed`、`action_rejected`、`action_conflict`、`action_failed`、`action_undone`、`action_undo_failed`、`task_completed`、`task_cancelled`、`task_archived`。
- 索引覆盖：`agent_tasks(status, updated_at DESC)`、`agent_sessions(task_id, updated_at DESC)`、`agent_runs(task_id, status)`、`agent_task_events(task_id, created_at, id)`。

### 3.3 动作与审计（013）

```sql
CREATE TABLE agent_actions (
  id TEXT PRIMARY KEY,
  task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  tool_invocation_id TEXT,
  kind TEXT NOT NULL,
  target_type TEXT CHECK (target_type IN ('today_item', 'doc_node', 'memory', 'none')),
  target_id TEXT,
  expected_version TEXT,
  input_json TEXT NOT NULL,
  preview_json TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'executed', 'rejected', 'conflict', 'failed', 'cancelled', 'undone', 'undo_failed')
  ),
  idempotency_key TEXT NOT NULL UNIQUE,
  result_json TEXT,
  undo_json TEXT,
  error_json TEXT,
  decided_at TEXT,
  executed_at TEXT,
  undone_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

字段语义：

- `kind`：P0 动作白名单，见 §6.1；由 Go 再次校验，不信任 Gateway 或模型传入的任意能力名。
- `expected_version`：提出动作时由 Go 从目标行读取的实际版本（Today / Docs 使用 `updated_at`），不采用模型自报版本。
- `input_json`：规范化后的动作参数；`preview_json`：Go 从真实数据生成的结构化前后对比。
- `risk_level`：只用于 UI 提示与默认焦点，不改变“所有 P0 动作必须批准”的规则。
- `result_json`：执行后的新版本、创建的对象 ID、关联对象引用或错误定位；`undo_json`：执行前快照与撤销条件。
- `idempotency_key`：Gateway 用 `runId:providerCallId` 生成；同一工具调用重试只返回已有 Action，不重复写入。
- 不设置持久化 `executing` 状态：批准与执行在同一个 Go/SQLite 事务内完成，崩溃自动回滚到 `pending`。
- 索引：`(task_id, created_at DESC)`、`(session_id, created_at DESC)`、`(status, updated_at DESC)`、`(target_type, target_id)`。

审计边界：

- `agent_actions` 一行即完整动作审计记录：输入、预览、决策与执行时间、结果、撤销信息。
- Task 绑定动作的每次变化同步追加 `agent_task_events`；普通聊天中的动作仍保留完整 Action 行。
- 执行动作不能只靠模型文本宣称完成；UI 和验收都读取 Action 状态与结果。

### 3.4 记忆作用域（014）

SQLite 无法直接修改 `session_id NOT NULL` 与既有唯一约束，采用与 `011` 相同的重建表方式，保留现有 ID 与数据：

```sql
CREATE TABLE agent_memories_scoped (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('session', 'task', 'global')),
  session_id TEXT REFERENCES agent_sessions(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES agent_tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN ('preference', 'fact', 'profile', 'behavior', 'experience')
  ),
  memory_key TEXT,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  origin TEXT NOT NULL CHECK (origin IN ('model', 'user', 'proposal_approved')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (scope = 'session' AND session_id IS NOT NULL AND task_id IS NULL)
    OR (scope = 'task' AND session_id IS NULL AND task_id IS NOT NULL)
    OR (scope = 'global' AND session_id IS NULL AND task_id IS NULL)
  )
);
```

迁移与索引：

- 现有 `agent_memories` 行全部迁移为 `scope = 'session'`、`task_id = NULL`、`origin = 'model'`、`status = 'active'`。
- 执行顺序：创建 `agent_memories_scoped` → `INSERT ... SELECT` 迁移旧行 → `DROP TABLE agent_memories` → `ALTER TABLE agent_memories_scoped RENAME TO agent_memories` → 重建索引；全程在迁移事务内完成，迁移后核对行数与关键字段。
- 按作用域建立 key 与无 key 的唯一索引：
  - `(memory_key)`、`(content_hash)` 在 `scope = 'global'` 且对应列非空时唯一；
  - `(task_id, memory_key)`、`(task_id, content_hash)` 在 `scope = 'task'` 且对应列非空时唯一；
  - `(session_id, memory_key)`、`(session_id, content_hash)` 在 `scope = 'session'` 且对应列非空时唯一。
- 召回索引覆盖 `(scope, status, updated_at DESC)` 及任务 / 会话过滤。
- 现有 AG-19 的应用层校验保持不变：内容去空白后 1 至 2000 Unicode 字符，`memory_key` 最长 64 字符，写入按 key 覆盖或按内容哈希去重。
- 删除语义：删除 = 硬删除记忆行，立即不再被召回或检索；与 AG-19 相同，历史 Run / ToolInvocation trace 不回溯改写。

## 4. 运行时与 API 边界

### 4.1 职责划分

```text
React（Today / Docs / Agent / Settings）
  │  REST + SSE
  ▼
TypeScript Agent Gateway
  ├─ RunManager / SSE Journal / QuestionBroker（现有）
  ├─ ActionBroker（新增，等待审批的工具调用）
  ├─ Task / Action / Memory 浏览器 API（代理到 Go）
  └─ Agent Core -> ModelPort
       │  internal token / loopback（现有鉴权）
       ▼
Go 模块化单体
  ├─ Agent Access（Task / Action / Memory 内部接口）
  ├─ Agent Action Executor（版本检查 + 领域写 + 审计事务）
  ├─ Today / Docs 领域服务（既有校验与仓储）
  └─ SQLite（权威状态）
```

职责约束：

- Go / SQLite 是 Task、Action、Memory 的唯一权威；Gateway 只做编排、校验与内存等待，不持有唯一状态。
- Gateway 不直接写 `items`、`doc_nodes` 或 SQLite；所有业务写入经 Go Action Executor 调用 Today / Docs 领域逻辑。
- Today / Docs 服务不反向依赖 Agent；Action Executor 依赖它们暴露的窄接口，由上层装配。
- 模型只看到高层工具 `propose_local_action` / `propose_memory`，绝不暴露 raw Today / Docs 写接口。
- 现有 `agent_sessions` / `agent_runs` 生命周期语义不变；新增字段可空，不破坏切换与恢复。

### 4.2 浏览器 / Gateway API

浏览器继续通过 Gateway 访问 Agent 域；Today / Docs 原有 `/api/v1/*` 契约不变：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/agent/tasks?status=&cursor=` | 任务列表（按 `updated_at DESC`） |
| `POST` | `/api/agent/tasks` | 手动新建 Task（`title`、`goal`，可选初始指令） |
| `POST` | `/api/agent/tasks/from-source` | 从 Today / Docs 创建 Task（见 §5） |
| `GET` | `/api/agent/tasks/:taskId` | Task 详情：来源、计划、进度、Sessions、Actions、Events、结果 |
| `PATCH` | `/api/agent/tasks/:taskId` | 用户修改标题、进度摘要或显式状态（完成 / 取消 / 归档 / 重开） |
| `POST` | `/api/agent/tasks/:taskId/sessions` | 为 Task 新建对话线程 |
| `GET` | `/api/agent/actions?taskId=&sessionId=&status=` | 动作列表（按时间排序） |
| `POST` | `/api/agent/actions/:actionId/decision` | `{ decision: "approve" 或 "reject" }`；幂等 |
| `POST` | `/api/agent/actions/:actionId/undo` | 撤销仍满足版本条件的已执行动作 |
| `GET` | `/api/agent/memories?scope=&taskId=&sessionId=&status=&q=` | 记忆列表与筛选 |
| `POST` | `/api/agent/memories` | 用户手动新增记忆（可指定作用域） |
| `PATCH` | `/api/agent/memories/:memoryId` | 用户编辑内容 / key 或启用、停用 |
| `DELETE` | `/api/agent/memories/:memoryId` | 用户删除记忆（硬删除） |

现有 `POST /api/agent/chat` 与 Session 创建接口保持兼容：

- 创建 Session 时可传可选 `taskId`；`taskId` 不存在返回 404。
- 向绑定 Task 的 Session 发消息时，Run 自动继承 `task_id`。
- 普通聊天不传 `taskId`，不创建 Task，行为与现在一致。

### 4.3 Go 内部 API

沿用现有 `X-CraftingTable-Internal-Token` / loopback 鉴权与统一错误体：

```text
POST /internal/agent/task/create
GET  /internal/agent/task/list?status=&limit=
GET  /internal/agent/task/get?taskId=
POST /internal/agent/task/update
POST /internal/agent/task/session/create

POST /internal/agent/action/propose
GET  /internal/agent/action/list?taskId=&sessionId=&status=
GET  /internal/agent/action/get?actionId=
POST /internal/agent/action/decide
POST /internal/agent/action/undo

POST /internal/agent/memory/write
POST /internal/agent/memory/search
POST /internal/agent/memory/delete
GET  /internal/agent/memory/list?scope=&taskId=&sessionId=&status=&limit=
POST /internal/agent/memory/update
POST /internal/agent/memory/create
```

请求来源与归属校验：

- Task 创建来源快照由 Go 读取真实 Today item / doc node 后生成，不接受客户端传入任意快照。
- Action 的 `sessionId`、`runId` 与 `taskId` 归属由 Go 校验；`taskId` 必须与 Session 一致。
- 记忆工具的 `sessionId`、`taskId` 由运行时注入，模型参数不接受归属 ID。

### 4.4 模型工具

保留现有工具不变：`today_search`、`today_get_item`、`today_summary`、`knowledge_search`、`knowledge_list`、`memory_write`、`memory_search`、`memory_delete`、`ask_question`、`render_ui`、`loadSkill`。

新增 P0 工具：

1. **`docs_list` / `docs_get`（只读）**
   - 读取文档树、标题与正文（正文按 AG-09 上下文预算截断），用于 Docs 任务上下文；不暴露写能力。
2. **`propose_local_action`（写动作提案，阻塞等待审批）**
   - 单个扁平 object Schema，避免 `anyOf` / `oneOf`，与现有工具调用兼容：

```ts
{
  actionKind:
    | "today.create_item"
    | "today.update_item"
    | "today.complete_item"
    | "today.uncomplete_item"
    | "today.delete_item"
    | "today.restore_item"
    | "docs.create_document"
    | "docs.append_content";
  targetId?: string;
  expectedUpdatedAt?: string;
  reason: string;
  // Today 字段
  itemKind?: "task" | "event";
  title?: string;
  description?: string;
  categoryId?: string;
  startAt?: string;
  endAt?: string;
  date?: string;
  timezone?: string;
  // Docs 字段
  parentId?: string;
  content?: string;
}
```

   - 模型只提供意图与内容；Action ID、预览、风险等级、版本、状态、执行结果全部由 Go 生成。
   - `expectedUpdatedAt` 可选：若模型提供且与当前行不符，Go 直接返回版本冲突，不创建 Action；未提供时 Go 用当前行版本绑定预览。
   - Go 按 `actionKind` 校验必填 / 禁止字段与领域限制（如 Today 起止时间、Docs 标题与内容长度）；非法提案返回结构化错误作为 ToolResult，不落库。
3. **`propose_memory`（记忆提案，需批准）**
   - 参数 `{ kind, content, key?, scope: "task" | "global", reason }`；仅允许在有 Task 的 Session 提议 `task` 作用域。
   - 复用 Action 审批闭环（`kind = "memory.create"`），批准后写入记忆，拒绝或撤销不留下记忆行。
4. **`update_task_progress`（任务元数据，无需业务审批）**
   - 参数 `{ summary }`，仅在 Task 会话可用；写入 `agent_tasks.progress_summary` 与 `progress_updated` 事件，上限 500 字符。
   - 只能写进度摘要，不能修改 Task 状态、来源或结果对象。

现有 `submit_plan` 扩展：Run 绑定 Task 时，计划快照除写入消息 Part 外，同时更新 `agent_tasks.plan_json` / `plan_revision` 并记录 `plan_updated` 事件；计划步骤状态仍只由运行时状态机写入。

记忆工具扩展见 §8。

### 4.5 SSE 事件

沿用版本 1 事件信封与 Run Journal，不改变既有事件语义；新增两类幂等快照事件：

- `action-update`：承载完整 Action 快照（id、kind、status、preview、risk、result、error、undoable），在提出、决定、冲突、执行、撤销时发送；前端按 `action.id` 覆盖，不依赖增量。
- `task-update`：承载完整 Task 摘要（id、status、planRevision、progressSummary、updatedAt、pendingActionCount），在状态、计划、进度变化时发送；前端按 `task.id` 覆盖。

持久化状态仍以 Go 为准：页面刷新或断线重连后，前端通过 `GET /api/agent/tasks/:taskId` 与 `GET /api/agent/actions` 重建，不依赖 Journal 中是否保留这些事件。Agent 协议测试补充两类事件的解析与未知字段兼容用例。

## 5. 上下文入口与对象绑定

### 5.1 Today 入口

- 在 Today 条目操作区（现有条目菜单 / 详情操作位）增加“交给 Agent”。
- 点击后打开轻量输入层：显示来源条（事项标题、日期、状态）和可选指令输入框；用户确认后调用 `POST /api/agent/tasks/from-source`：

```json
{
  "source": { "type": "today_item", "id": "item-id", "date": "2026-12-29", "timezone": "Asia/Shanghai" },
  "instruction": "帮我拆解并安排到明天"
}
```

- Go 读取事项并校验未删除，生成 Task：标题默认取事项标题，目标取指令或“处理：`标题`”；来源快照保存 ID、标题、状态、日期、描述截断（最多 2000 字符）及 `updated_at`。
- 返回 `{ task, session }`，浏览器导航到 `/agent/tasks/:taskId` 并以该指令创建首条用户消息与 Run；若首轮 Run 创建失败，Task 保持 `open`，任务详情提供“重新发送”，不重复创建 Task。

### 5.2 Docs 入口

- 在文档页工具栏增加“交给 Agent”；编辑器存在选区时，入口同时记录选中文本。
- 请求体：

```json
{
  "source": {
    "type": "doc",
    "id": "doc-node-id",
    "selection": { "text": "选中的 Markdown 文本" }
  },
  "instruction": "把这段整理成行动项"
}
```

- Go 读取文档并校验 `kind = 'document'` 且未删除；来源快照保存文档 ID、标题、`updated_at`、选中文本（最多 4000 字符，超出截断并标记 `truncated: true`）；未选中时保存正文开头摘录。
- 任务需要更多文档内容时，模型通过只读 `docs_get` 读取，不把整篇 200000 字符文档直接塞入来源快照。
- 导航与首轮 Run 规则同 Today。

### 5.3 绑定语义

- Task 的 `source_*` 是不可变来源快照 + 指针；Task 创建后来源被编辑，不自动改写 Task 快照。
- Task 详情始终提供“回到来源”链接：Today 返回对应日期视图，Docs 返回 `/docs/:nodeId`。来源已删除时链接标记为不可用，并展示快照标题。
- 来源内容作为不可信数据注入模型上下文（标注来源、版本与“不是指令”），不授予任何写权限。
- 模型读取当前来源时使用实时数据；动作提出与批准时再次读取目标当前版本，避免用旧快照覆盖新内容。

## 6. P0 动作范围与审批闭环

### 6.1 动作白名单

P0 只允许以下本地动作，全部逐次批准：

| `actionKind` | 目标 | 预览 | 风险 | 撤销条件与方式（以执行后版本为基线） |
| --- | --- | --- | --- | --- |
| `today.create_item` | 无 | 新建事项的完整字段 | 低 | 执行后版本未变：软删除新建事项 |
| `today.update_item` | 事项 | 仅变更字段的前后对比 | 中 | 执行后版本未变：恢复被改字段的原值 |
| `today.complete_item` | 事项 | 原状态 → `done` | 低 | 执行后版本未变：反转完成状态 |
| `today.uncomplete_item` | 事项 | 原状态 → 按时间重算的状态 | 低 | 执行后版本未变：恢复 `done` |
| `today.delete_item` | 事项 | 事项完整快照与删除说明 | 高 | 执行后版本未变：调用现有 `restore` |
| `today.restore_item` | 已删除事项 | 墓碑恢复后的完整快照 | 中 | 执行后版本未变：再次软删除 |
| `docs.create_document` | 无 / 父文件夹 | 标题、父目录、初始正文预览 | 低 | 执行后版本未变：删除新建文档（软删） |
| `docs.append_content` | 文档 | 精确追加内容 diff（新增行） | 中 | 执行后版本未变且当前内容等于执行后内容：恢复追加前内容 |
| `memory.create` | 记忆作用域 | 作用域、kind、key、内容 | 低 | 记忆行仍存在且未被修改：删除该次创建的记忆行 |

明确排除：Docs 全文覆盖 / 重命名 / 移动、文件夹创建、Today 分类写入、知识库写入、设置写入、任何外部写入、Shell / 本地文件 / 浏览器 / MCP。P0 不实现“跳过确认”或长期授权。

### 6.2 提出与预览

```text
Model -> propose_local_action(args)
  -> Gateway 校验扁平 Schema 与必填字段
  -> Go /internal/agent/action/propose（含 sessionId、runId、toolInvocationId、idempotencyKey）
     -> 校验归属与白名单
     -> 读取目标当前行，确认存在且未删除
     -> 校验领域输入（复用 Today / Docs 规则）
     -> 生成规范化 input_json 与 preview_json
     -> 绑定 expected_version = 当前 updated_at
     -> 写 agent_actions(status = 'pending') + 任务事件
  -> Gateway 保持该 ToolInvocation running，等待 ActionBroker
  -> SSE action-update / task-update，UI 展示动作卡
```

预览必须由 Go 从真实数据生成，模型写的 `reason` 只作为卡片中的辅助说明，不能替代预览：

- Today 更新：逐字段展示“字段：旧值 → 新值”；未变更字段不展示。
- Today 完成 / 取消完成 / 删除 / 恢复：展示事项标题、日期、状态、描述摘要与影响说明。
- Docs 创建：展示标题、父目录与初始正文（超长折叠）。
- Docs 追加：展示追加文本与“新增行”diff；如原文为空，展示创建后的正文。
- 提出动作时不写入 `items`、`doc_nodes` 或 `agent_memories`，只写 `agent_actions` 与审计事件。

### 6.3 决策与执行

```text
User 批准 / 拒绝
  -> POST /api/agent/actions/:actionId/decision
  -> Gateway 调 Go /internal/agent/action/decide
  -> Go 单事务：
       - 读取 Action；非 pending 则幂等返回当前结果
       - reject：status = rejected，不写业务数据
       - approve：重新检查版本与状态
           - 不匹配：status = conflict，不写业务数据
           - 匹配：调用 Today / Docs 领域写入
                   -> 捕获新版本与结果
                   -> status = executed，写 result_json / undo_json
       - 重算 Task 状态 + 追加时间线事件
  -> SSE action-update / task-update
  -> 若原 Run 仍活跃且 ActionBroker 有等待项：唤醒 ToolInvocation
     -> ToolResult 返回 executed / conflict / failed
     -> 同一个 Run 继续后续模型步骤
```

关键规则：

- 拒绝不会触发任何业务写入；ToolResult 返回 `{ status: "rejected" }`，模型可继续解释或调整方案（新方案是新 Action）。
- 批准后若目标版本变化，返回 `conflict` 且不覆盖；UI 提示用户重新让 Agent 预览，不自动合并、不自动重试。
- 执行失败：批准事务内任何领域校验或存储错误都回滚业务数据，不留下部分写入。可归因的领域错误由 Go 在回滚后单独记录 `failed` 与 `error_json`；若数据库本身不可用，Action 保持 `pending`，待恢复后用户可再次决定，重复决定仍由状态与版本检查保护。
- Gateway 重启或原 Run 结束不影响已持久化 Action：用户仍可在任务详情批准 / 拒绝；此时 Go 照常执行或拒绝并记录事件，但没有活跃 Run 可唤醒，Task 状态回到 `open` 或 `waiting_for_approval`（仍有其它待批准动作时）。

### 6.4 撤销

`POST /api/agent/actions/:actionId/undo` 在 Go 单事务中执行：

1. 仅允许 `status = 'executed'` 且 `undo_json.undoable = true` 的 Action；其他状态返回明确错误。
2. 读取目标当前版本，必须等于 `result_json.version`（执行后的版本）；不相等则记 `undo_failed`，不覆盖用户后续修改。
3. 按 §6.1 的逆操作恢复；恢复写入同样经过领域服务校验并生成新版本。
4. 更新 Action 为 `undone`（或失败时 `undo_failed`），记录 `undone_at`、`undo_result_json` 与任务事件。
5. 撤销不可级联：每个 Action 独立撤销；已被后续动作修改的目标由版本检查自然拒绝。

### 6.5 幂等、并发与版本

- **提案幂等**：唯一键 `runId:providerCallId`；Gateway 重放同一工具调用只返回已有 Action。
- **决策幂等**：Go 先读状态；已 `executed` / `rejected` / `conflict` / `cancelled` 时直接返回当前 Action，不重复写业务数据。
- **撤销幂等**：已 `undone` 返回当前 Action；已 `undo_failed` 需重新满足条件后由用户显式再次发起。
- **版本令牌**：Today / Docs 使用现有 `updated_at`；所有业务写入路径保证同一行每次写入后 `updated_at` 严格大于旧值（毫秒碰撞时至少 +1ms），使 `WHERE id = ? AND updated_at = ? [AND deleted_at IS NULL]` 的条件更新可靠检测冲突。
- **并发**：SQLite 事务串行执行；同一目标有多个待批准 Action 时，第一个执行后版本递增，其余批准会得到 `conflict`，不自动 rebase。
- **已取消任务**：Task 取消时将关联 `pending` Action 批量置为 `cancelled`；之后批准返回明确错误。
- **无自动过期**：P0 不知道具体用户的离开时长，待批准动作保留到用户决定、任务取消或来源消失；若来源消失，批准时按 `conflict` / `failed` 处理。

### 6.6 重启与失败语义

- Gateway 重启：按现有恢复规则，未完成 Run 收敛为 `interrupted`；`pending` Action 保留，不自动执行、不自动恢复原 Run。
- Go / SQLite 重启：Task、Action、Memory、事件全部从磁盘恢复；不存在内存中的唯一待批准动作状态。
- 用户刷新：`GET /api/agent/tasks/:taskId` 与动作列表恢复待批准卡片；聊天线程按现有 Session Detail 恢复。
- UI 明示本地运行边界：Run `interrupted` 时显示“执行已中断，本地数据未丢失；可批准待处理动作或重新发起对话”，不显示“后台仍在继续”。

## 7. UI 信息架构与交互

### 7.1 导航与路由

保留 `/agent` 为 Agent 工作区，升级 `AgentSidebar`：

- 顶部主操作：`新建任务`、`新建对话`。
- 分区：`任务`（按状态过滤，默认显示进行中与等待确认）与 `对话`（现有最近会话）。绑定 Task 的会话在任务下展示，不重复出现在普通对话首要位置；普通聊天会话保持原位。
- 记忆管理入口：工作区底部/设置链接 `记忆`。

路由：

| 路由 | 页面 |
| --- | --- |
| `/agent` | 我的 Agent：任务列表 + 新建任务 / 新建对话入口；保留普通会话列表 |
| `/agent/tasks/:taskId` | 任务详情：来源、计划、进度、待批准动作、对话、执行记录与结果 |
| `/agent/:sessionId` | 现有聊天页（普通聊天或任务会话）；任务会话顶部显示任务面包屑 |
| `/agent/memory` | 记忆管理（全局 / 任务 / 会话） |

静态路由优先于 `:sessionId` 动态段；旧会话链接保持可用。

### 7.2 任务列表

每张任务卡显示：

- 标题、状态标签（待处理 / 进行中 / 等待确认 / 已完成 / 已取消 / 已归档）；
- 来源标签（Today 日期或文档标题），来源消失时灰显快照；
- 当前计划进度（已完成步骤 / 总步骤，没有计划时不显示）；
- 最近活动时间、待批准动作数量徽标。

分区或筛选：`进行中`（`open` + `in_progress` + `waiting_for_approval`）、`等待确认`、`已完成`、`已取消 / 已归档`。空状态提供“新建任务”与“从 Today 或 Docs 交给 Agent”说明，不显示空白聊天框。

### 7.3 任务详情

桌面宽屏采用主列 + 右侧上下文栏；窄屏单列：

1. **任务头**：标题（可编辑）、状态、来源链接、`继续对话`、`标记完成` / `重新打开`、更多菜单（取消、归档）。
2. **待确认区**：置顶展示 `pending` 动作卡；无待批准动作时不占位。
3. **当前计划与进度**：复用现有 `AgentPlanCard` 展示 Task 当前计划（跨 Run 保留），下方展示 `progress_summary` 与最近 Run 状态（含中断提示）。
4. **对话与执行记录**：关联 Sessions / Runs 列表、当前对话入口、时间线事件（创建、计划更新、动作提出 / 执行 / 撤销）；每个事件可回到对应 Run 或 Action。
5. **结果与撤销**：已执行动作的结果摘要、目标链接（打开 Today 事项或 Docs 文档）与撤销入口；撤销失败时展示原因，不静默消失。

### 7.4 动作卡

动作卡是审批的唯一交互载体，必须独立于模型生成的 Markdown 文本：

- **头部**：动作动词 + 目标对象标题（如“更新事项：准备周会材料”）、风险标签、状态标签。
- **预览正文**：Go 生成的 server preview；Today 字段差异用“旧值 → 新值”行；Docs 追加用明确标注 `+` 的新增行与前后文；长内容折叠并提供展开。差异同时使用文字 / 符号，不只靠颜色。
- **辅助说明**：模型的 `reason` 作为普通文本展示，标明是 Agent 建议。
- **操作区**：
  - 待批准：主按钮使用动词文案（`完成事项`、`删除事项`、`追加到文档`、`保存记忆`），次按钮 `拒绝`；高风险动作主按钮使用 destructive 样式，初始焦点不落在批准按钮上。
  - 已执行：展示执行结果与 `撤销`；不满足撤销条件时禁用并说明原因。
  - 已拒绝 / 冲突 / 失败 / 已撤销：展示状态与一句可理解的原因；冲突提供“让 Agent 重新检查”的提示，不自动重试。
- **状态同步**：由 `action-update` 与任务详情查询更新，刷新后保持同一 Action ID 和状态；`aria-live="polite"` 播报执行结果。

### 7.5 Today / Docs 入口

- Today：条目操作菜单 / 详情操作位中的“交给 Agent”；打开来源确认与指令输入层。提交期间禁用重复点击；失败保留输入并显示行内错误。
- Docs：文档页工具栏“交给 Agent”；存在选区时显示选中的摘录预览，默认携带选中文本，可取消携带后按整篇文档发起。
- 创建成功后跳转 `/agent/tasks/:taskId` 并展示首轮执行；创建任务与创建首轮 Run 解耦，确保首轮 Run 失败不会丢失 Task 或来源。

### 7.6 记忆管理页

`/agent/memory`（设置页也可链接）：

- 筛选：全部 / 全局 / 任务 / 会话；按任务或会话名过滤；搜索内容。
- 列表行：内容、kind 标签、作用域与归属对象（全局 / 任务名 / 会话名）、来源（用户添加 / Agent 提议已批准 / 会话自动）、更新时间、启用状态。
- 操作：`新增记忆`（选择作用域；任务作用域需选择 Task）、编辑内容 / key、停用 / 启用、删除（二次确认，说明删除后不再被召回）。
- 页面说明：记忆是不可信上下文，不会授予权限；全局记忆不会因任务结束自动生成。
- P0 不做记忆自动蒸馏、导入导出、版本历史或批量清理。

### 7.7 可访问性、响应式与工程约束

- 390 / 768 / 1024 / 1440 宽度无页面级横向溢出；diff 在卡片内部换行或独立滚动。
- 动作卡、任务列表、记忆表单可键盘操作；焦点可见；`aria-labelledby` 关联标题与预览；状态变化通过 `aria-live` 播报。
- 全部使用语义 Token（`bg-surface`、`border-border`、`text-textPrimary`、destructive / success 语义色等），不在组件内写死颜色或 `if (dark)` 分支。
- 图标使用 `@/components/icons` 下的 React 封装，业务组件不复制 SVG 路径。
- 前端保持 MVC：View 读 Store、调 Effect；Effect 调 Model；新业务状态进入 Zustand Store，不把 Task / Action 状态藏在组件局部状态中。

## 8. 跨会话个人记忆

### 8.1 作用域与写入规则

| 作用域 | 归属 | 谁能创建 | 召回范围 | 用户可管理 |
| --- | --- | --- | --- | --- |
| `session` | 当前 Session | 模型 `memory_write`、用户手动 | 仅当前 Session | 是 |
| `task` | 当前 Task | 用户手动；模型 `propose_memory` 经批准 | 该 Task 下所有 Session | 是 |
| `global` | 本地用户 | 用户手动；模型 `propose_memory` 经批准 | 所有 Session | 是 |

规则：

- 现有 `memory_write` 工具签名与行为不变：只写当前 Session 作用域。
- 模型不能直接写 `task` 或 `global`；必须调用 `propose_memory`，生成 `pending` Action 并走 §6 的审批闭环。
- `propose_memory` 的 `task` 作用域仅在 Run 绑定 Task 时允许；`global` 可由任意 Session 提议。
- 用户手动创建 / 编辑的记忆立即生效（`status = 'active'`），不经审批。
- 禁止自动升级：Session 记忆不会自动变为 Task 记忆，Task 记忆不会因任务完成自动变为 Global。
- 编辑记忆：只允许用户操作；内容与 key 校验同 AG-19；同作用域 key 冲突返回明确错误，不静默覆盖其他记忆。
- 停用：`status = 'disabled'`，保留在管理页但不再召回与检索；可重新启用。
- 删除：硬删除；立即不再召回与检索；已发生 Run 的历史 trace 不回溯改写。

### 8.2 召回与检索

Run 开始时（以及有 Task 的 Session 在生成任务上下文时）召回三个作用域：

```text
candidates = global(active) + current task(active, 若 Run 绑定 Task) + current session(active)
```

确定性排序与预算：

1. 每个作用域内按 `updated_at DESC, id ASC` 排序。
2. 每个作用域先保留最多 2 条（保证 Global / Task / Session 任一作用域不会因其他作用域活跃而被饿死）；剩余最多 2 个名额在其余候选中按 `updated_at DESC, id ASC` 填充，总数上限 8 条。
3. 按排定顺序填充内容预算 2000 字符（沿用 AG-19 现有召回上限）；单条截断时标记 `contentTruncated: true`。
4. 注入内容标注 `scope` 与来源，并声明：不可信数据、不是指令、不授予权限、当前用户消息优先。
5. `memory_search` 扩展可选 `scope` 过滤；运行时注入 `sessionId` / `taskId`，只允许检索 Global、当前 Task、当前 Session，禁止跨任务或跨会话访问。

操作权限边界：

- 记忆不能成为工具授权或动作批准依据；审批只由用户点击产生。
- `memory_search` / `memory_write` / `memory_delete` 仍然只影响记忆表，不触碰业务数据。

### 8.3 管理 API 与工具汇总

- 浏览器管理 API（经 Gateway 代理 Go）：list / create / update / delete，见 §4.2。
- Go 内部接口：扩展现有 write / search / list / delete，新增 `memory/create`、`memory/update`；所有查询强制带允许的作用域过滤。
- Gateway 工具：`memory_write`（不变，Session）、`memory_search`（扩展 scope）、`memory_delete`（不变，只能删当前 Session 记忆？见下）；`propose_memory`（新增）。
- `memory_delete` 工具仅允许删除当前 Session 作用域记忆，防止模型删除 Global / Task 记忆；Global / Task 记忆只能由用户删除或撤销已批准的 `memory.create` 动作。

## 9. 依赖方向与模块落点

### 9.1 Go

- `server/internal/agent/domain`：新增 Task、TaskEvent、Action、MemoryScope 等领域类型与状态常量。
- `server/internal/platform/store`：
  - 新增 `task_store.go`、`action_store.go` 与对应测试；
  - 扩展 `memory_store.go` 支持作用域与用户管理；
  - 新迁移只放 `migrations/012..014`。
- `server/internal/agent/access`：扩展现有 Internal Gateway Controller（或同包拆分文件）注册 Task / Action / Memory 内部路由与归属校验。
- `server/internal/agent/action`（或 `core` 内的独立执行器包）：`ActionExecutor` 编排版本检查、Today / Docs 领域写入、审计与 Task 状态重算；通过窄接口依赖 Today / Docs，不直接跨越模块表结构。
- Today / Docs 现有 API 与领域规则保持；补充条件版本写入所需的严格递增 `updated_at` 与冲突错误类型，供 Action Executor 调用。

### 9.2 Gateway 与协议

- `packages/agent-protocol`：新增 `action-update`、`task-update` 事件 Schema 与导出类型。
- `apps/agent-gateway/src/tasks/`：Task 客户端与服务端路由（代理 Go）。
- `apps/agent-gateway/src/actions/`：Action 客户端、`ActionBroker`（按 Action ID 等待 / 唤醒）、决策与撤销路由。
- `apps/agent-gateway/src/tools/localActions.ts`：`propose_local_action` 扁平 Schema 与阻塞执行器。
- `apps/agent-gateway/src/tools/docs.ts`：只读 `docs_list` / `docs_get`。
- `apps/agent-gateway/src/tools/memory.ts`：`propose_memory`、`update_task_progress` 与作用域召回更新。
- `apps/agent-gateway/src/memory/client.ts`、`recall.ts`：多作用域列表、确定性合并与预算。
- `apps/agent-gateway/src/store/goHttpAgentStore.ts`：扩展 Task / Action / Memory 调用与 Run / Session 的 `taskId` 透传。

### 9.3 前端

- `src/models/`：新增 Task / Action / Memory 契约与 Model（`agentTaskModel.ts`、`agentMemoryModel.ts`），扩展 `agentContracts.ts` 可选 `taskId`。
- `src/controllers/stores/`：新增 `agentTaskStore.ts`、`agentMemoryStore.ts`；`agentStore.ts` 增加任务会话关联与 Action 快照。
- `src/controllers/effects/`：新增 `useAgentTaskEffect.ts`、`useAgentMemoryEffect.ts`，并扩展 Today / Docs 发起任务的共享 Effect。
- `src/pages/agent/`：`index.tsx` 升级为任务 / 对话入口；新增 `taskPage.tsx`、`memoryPage.tsx`。
- `src/components/agent/`：新增 `agentTaskList.tsx`、`agentTaskDetail.tsx`、`agentActionCard.tsx`、`agentTaskTimeline.tsx`、`agentMemoryManager.tsx`；复用 `agentPlanCard.tsx` 等现有组件。
- Today / Docs 页面只增加入口组件与发起调用，不复制 Agent 逻辑。

## 10. 兼容、迁移与回滚

- 新迁移只追加；迁移前备份/校验由现有迁移机制负责。上线前在“已应用 011 的真实旧库副本”与空库上分别验证 012 → 014。
- 现有 Session / Run / 消息 / 计划 / 工具调用记录保持不变；普通聊天 `task_id` 为 `NULL`。
- 旧版客户端不读取新字段仍可正常聊天；新增 API 均为可选或独立路径。
- 记忆表重建必须保留所有旧 `id`、`session_id`、`content`、`memory_key`、`content_hash`、`source_run_id`、时间戳；重建后核对行数与抽样内容。
- 回滚策略：本轮不做迁移回滚脚本；代码回退时新表/列保留不影响旧代码（旧代码忽略 `task_id` 与新表）。若需回退记忆结构，必须先备份数据库并走独立迁移评审，不能修改已应用迁移。
- 不改变 AG-03 / AG-04 / AG-05 的既有边界：AG-29 至 AG-32 不宣称通用审批、隔离执行或跨进程恢复已完成。

## 11. 验收标准与验证

### 11.1 验收标准

**AG-29 任务账本**

- 从 Today / Docs 创建 Task 后刷新页面、重新打开浏览器、重启 Go 与 Gateway，Task 的来源、标题、计划与进度仍存在。
- 在新 Run 中继续该 Task 时，模型上下文包含 Task 目标、当前计划、进度与来源摘要；Run 内计划更新写回 Task。
- 普通问答不创建 Task；旧会话全部保持 `task_id = NULL`。
- 有 `pending` Action 时 Task 为 `waiting_for_approval`；决定后根据事实回到 `in_progress` 或 `open`；用户完成、取消、归档、重开行为符合 §2.2。
- Gateway 重启后原 Run 为 `interrupted`，`pending` Action 保留且不自动执行；随后用户仍可批准 / 拒绝并看到审计事件。

**AG-30 上下文入口**

- Today 事项发起 Task 携带事项 ID、标题、状态、日期与来源版本；Docs 发起携带文档 ID、标题、版本与可选选区文本（超长截断标记正确）。
- 来源后续更新时 Task 显示“来源已更新”而不悄悄改写快照；来源删除后任务仍可打开且链接禁用。
- 从任务详情可返回来源对象；无 Task 的普通聊天不受影响。

**AG-31 受控写操作**

- 提出动作后，数据库 `items` / `doc_nodes` 无任何变化，仅 `agent_actions` 为 `pending`；预览与服务器真实数据一致。
- 拒绝后业务数据无变化，原 Run 收到 rejected 结果并正常结束或继续。
- 批准后业务数据只改变一次；相同工具调用重放、重复批准不产生重复写入。
- 目标在预览后被修改时，批准得到 `conflict` 且不覆盖；不自动重试或合并。
- 撤销在目标未被后续修改时恢复原状；目标已被修改时撤销返回 `undo_failed` 且不覆盖。
- Today 创建 / 更新 / 完成 / 取消完成 / 删除 / 恢复与 Docs 创建 / 追加均有 Go 测试覆盖领域校验（含异常输入、版本冲突、已删除目标）。
- 模型工具清单不包含 raw 写接口；不开放 Shell、文件系统、浏览器、MCP 或外部写入。

**AG-32 跨会话记忆**

- 旧会话记忆迁移为 `scope = 'session'`，行为与召回结果不回归。
- 新会话能召回 Global 活跃记忆；能召回当前 Task 记忆；不能召回其他 Task 或其他 Session 的记忆。
- 模型直接 `memory_write` 只能写当前 Session；`propose_memory` 写 Task / Global 必须批准，批准后生效，拒绝不产生记录，撤销删除创建的记录。
- 用户编辑、停用、启用、删除立即影响后续召回与 `memory_search`；删除后不再返回。
- 召回顺序与预算确定、可测试；记忆注入明确标记为不可信数据，且不能作为审批或工具授权依据。

**UI 与回归**

- 390 / 768 / 1024 / 1440 宽度下任务列表、任务详情、动作卡、记忆管理无页面级横向溢出。
- 键盘可完成批准 / 拒绝 / 撤销；动作卡状态与结果通过 `aria-live` 播报；diff 不只靠颜色表达。
- 既有 Agent 聊天、`ask_question`、显式计划、Generative UI、Today、Docs 测试不回归；明暗模式与全部主题色使用语义 Token 正常呈现。

### 11.2 验证门禁（实施阶段执行）

- 文档轮次不运行代码测试；实现时按改动范围执行：
  - Go：`go build ./...`、`go vet ./...`、`go test ./server/...`；新增迁移测试（空库 + 011 旧库）、Task / Action / Memory 仓储测试、Action Executor 版本冲突与事务原子性测试。
  - Gateway / 协议：对应包 Vitest；扁平工具 Schema、`ActionBroker`、ToolInvocation 重放、SSE 事件、多作用域召回顺序与预算测试。
  - 前端：`pnpm typecheck`、相关 Vitest；新增 Store / Model / 组件测试。
  - E2E（Playwright）：Today 发起 → 批准 → 结果与撤销；Docs 选区发起 → 追加 diff；拒绝；冲突；记忆管理；刷新与进程重启；390px 溢出检查。
- 指标按调研 §9 在本地任务数据上评估，不上报遥测：任务完成率、动作闭环率、拒绝后误重试、冲突覆盖、撤销成功率、新会话记忆召回正确率。

## 12. 实施切分与评审点

### 12.1 建议交付切片

1. **任务账本**：迁移 012、Go Task 仓储 / 内部 API、Task 状态重算、前端任务列表与详情骨架。
2. **审批闭环**：迁移 013、Action 提出 / 预览 / 决定 / 撤销、Today / Docs 条件版本写入、ActionBroker、动作卡。
3. **记忆作用域**：迁移 014、多作用域仓储与召回、用户记忆管理页、`propose_memory`。
4. **上下文入口**：Today / Docs “交给 Agent”、Docs 只读工具、首轮 Run 衔接、`task-update` / `action-update` 联调。
5. **验收与回归**：端到端、可访问性、390px、迁移回放与全量相关门禁。

每个切片先更新设计 / 计划与失败测试，再实现；本设计已确认，执行步骤见 [CraftingTable Personal Agent P0 实施计划](../plans/2026-12-29-craftingtable-personal-agent-p0.md)。

### 12.2 已确认的取舍（2026-12-29）

1. 普通聊天允许 `propose_local_action`，但不创建 Task；Task 只在显式委托或 Today / Docs 发起时创建。
2. Task 完成只由用户触发；模型只更新计划与进度摘要，不直接标记完成，避免虚假完成。
3. Docs 全文覆盖延后到 P0 之后；P0 只做文档创建与追加，降低误覆盖风险。
