# 参考项目 Coordinator 架构借鉴笔记

- **日期：** 2026-11-07
- **状态：** 调研记录，当前不进入实现
- **关联需求：** [AG-10](../requirements.md#37-agent-能力ag)
- **CraftingTable 基线：** `leeatMvp@046baa0`
- **参考项目对照基线：** `fb894a8f639`
- **范围：** Agent Run 的调度、执行、观察、事件发布、终态收敛和恢复边界

## 1. 结论

参考项目最值得借鉴的不是 Daemon、任务队列、Lease 或 Attempt 这些分布式设施，而是以下职责纪律：

1. 控制面与执行面分开：Server 决定任务状态和持久化，Runtime 负责实际执行。
2. 投递、准备、执行、观察和终态收敛各有明确 owner，不让一个对象同时解析模型协议、执行工具、发布事件和裁决终态。
3. Watchdog 只发出一次性信号，不直接修改终态。
4. 终态只由一个仲裁点决定，持久化成功后才发布终止事件。
5. 恢复流程有独立边界，只收敛事实，不伪装成原执行仍然存活。

这些原则可以迁移到 CraftingTable 的单进程架构。当前阶段不应照搬参考项目的分布式执行引擎。

另一个需要正视的事实是：参考项目的 `coordinator.go` 仍有约 5,009 行。它并没有通过拆文件消灭 Coordinator，而是把可独立演进的控制、执行、观察和恢复流程拆给不同对象，Coordinator 主要保留接线和共享运行时原语。这比单纯追求文件行数更值得参考。

## 2. 参考项目的实际架构

### 2.1 中心调度，分布式执行

参考项目的公开架构说明把职责固定为：

- Server 不执行 Agent，只负责任务排队、状态持久化和事件广播。
- Daemon 领取 Task Attempt，获得 Lease，并启动对应 Provider。
- Runtime 在自己的机器上执行，不成为 Server 请求生命周期的一部分。
- 同一 Task 同一时间只能由一个 Runtime 持有。

完整链路可以概括为：

```text
Issue / Chat / IM
  -> Task 入队
  -> Attempt 被 Runtime 领取并取得 Lease
  -> Daemon Dispatcher
  -> Runtime Worker
  -> bounded AssignmentInbox
  -> managedExecutionOwner
  -> Provider CLI
  -> Transcript 事件
  -> Renew / Finish
  -> Server 持久化、广播和恢复
```

在这条链路里，模型循环和 ToolCall 循环由 Provider CLI 完成。参考项目 Coordinator 不负责聚合 OpenAI-compatible ToolCall SSE 分片，也不直接执行每个工具。这和 CraftingTable 当前由服务端自己驱动模型与工具循环有本质区别。

### 2.2 Coordinator 周围的关键组件

| 组件 | 主要职责 | 不负责 |
| --- | --- | --- |
| Server TaskQueue | Task / Attempt 状态、Lease、排队、过期回收和持久化 | 启停 Provider、执行工具 |
| Daemon Dispatcher | 按 Runtime 和空闲执行槽批量领取 Assignment | 模型推理、工具业务逻辑 |
| Runtime Worker | 单 Runtime 的执行循环、恢复、投递确认和 Provider 生命周期 | Server 的全局任务状态 |
| `reliableAssignmentInbox` | pending delivery、ACK、恢复、执行 slot、重试编排 | 模型事件解释、终态业务判断 |
| `managedExecutionOwner` | 环境准备、启动、Provider witness 交接、恢复顺序 | 全局调度和队列持久化 |
| `managedActiveExecution` | 观察运行中的 Provider、Renew、watchdog 信号消费和终态收口 | HTTP/API 协议解析 |
| `activityMonitor` | 根据 Transcript 活动产生一次性 `watchdogSignal` | 取消 Provider、写最终状态 |
| Provider Runtime | Launch、Start、Inspect、Cancel 和 Provider 事件转换 | Task 队列和用户权限 |
| Run Journal / Event Sink | 运行恢复载体和事件上传 | 决定业务成败 |

对应代码入口：

- `server/internal/参考项目/daemon/coordinator.go:244`：Coordinator 依赖和共享运行时原语。
- `server/internal/参考项目/daemon/coordinator.go:705`：生产入口通过可靠 inbox 启动。
- `server/internal/参考项目/daemon/coordinator.go:1604`：分配执行交给 `managedExecutionOwner`。
- `server/internal/参考项目/daemon/reliable_assignment_inbox.go:13`：投递可靠性、执行槽和恢复编排。
- `server/internal/参考项目/daemon/managed_execution_owner.go:10`：准备、启动、witness 交接和恢复顺序。
- `server/internal/参考项目/daemon/managed_active_execution.go:16`：观察、续租、终态仲裁和资源清理。
- `server/internal/参考项目/daemon/activity_monitor.go:44`：watchdog 只报告信号，由 Coordinator 决定后续动作。

### 2.3 为什么 Coordinator 仍然很大

参考项目 Coordinator 仍然承担了大量共享依赖的接线、兼容路径、观察回调、诊断字段和恢复边界。它并没有被消灭，主要改进是把以下高风险职责移出了同一个执行函数：

- 领取任务不等于执行任务。
- Provider 进程存在不等于 Agent 已经成功。
- Watchdog 观察失败不等于终态已经写入。
- 本地执行完成不等于 Server 已经接受 Finish。
- 恢复运行中的资源不等于重新生成原模型输出。

因此可以借鉴的是职责和状态所有权，而不是“把所有东西都拆成微服务”。

## 3. CraftingTable 当前实现

### 3.1 当前执行链

```text
Agent Service
  -> Coordinator
       -> activeRun registry
       -> StreamProvider
       -> CollectProviderTurn
       -> ToolRegistry / ToolExecutor
       -> tool invocation persistence
       -> runStream
       -> EventJournal
       -> terminal arbitration
       -> Finalize / Interrupt retry
       -> startup recovery
```

当前 `server/internal/agent/core/coordinator.go` 约 955 行，包含以下职责：

| 职责 | 当前入口 | 问题 |
| --- | --- | --- |
| 活跃 Run 注册与查询 | `Coordinator.Start`、`Snapshot`、`Subscribe`、`RemoveJournal` | 执行所有权、订阅和对账混在一个容器里 |
| 取消与终态竞争 | `Cancel`、`claimFinish` | 取消控制器和终态仲裁没有独立边界 |
| 运行上下文与 idle watchdog | `activeRun.startIdleTimer`、`touch` | Timer 回调直接设置超时并取消 Context |
| Model Step 循环 | `executeModelToolLoop` | 模型请求、预算、ToolCall 收集和续轮驱动都在一起 |
| ToolCall 执行与持久化 | `executeToolCall` | ToolExecutor 之外还承担记录创建、参数哈希、步骤持久化和上下文编码 |
| SSE / UI chunk 状态机 | `runStream` | Reasoning、Text 的开始/结束和终态 chunk 与 Coordinator 绑定 |
| 实时事件日志 | `EventJournal` | 已拆出，但 Coordinator 仍直接控制 Journal 生命周期 |
| 终态仲裁与持久化 | `finishSuccess`、`finishCompleted`、`finishCancelled`、`finishFailure`、`finishInterrupted` | 终态裁决、Finalize 重试、Interrupt 兜底和终止事件发布都在同一个对象 |
| 启动恢复 | `Recover` | 恢复语义与运行期生命周期同处一个类型 |

相关代码：

- `server/internal/agent/core/coordinator.go:52`：Coordinator 与 activeRun 状态。
- `server/internal/agent/core/coordinator.go:96`：注册 Run 并启动执行。
- `server/internal/agent/core/coordinator.go:322`：Model / Tool 循环。
- `server/internal/agent/core/coordinator.go:451`：ToolCall 持久化和执行。
- `server/internal/agent/core/coordinator.go:601`：终态收敛。
- `server/internal/agent/core/coordinator.go:767`：Finalize 重试入口。
- `server/internal/agent/core/coordinator.go:842`：idle timer。
- `server/internal/agent/core/event_journal.go:28`：已独立的实时事件日志。
- `server/internal/agent/core/run_persistence.go:8`：已独立的 Finalize / Interrupt 重试。
- `server/internal/agent/core/tool_executor.go`：已独立的 Schema 校验和工具 Handler 执行边界。

### 3.2 当前的问题不是“Coordinator 存在”

Coordinator 作为 Agent Run 的生命周期入口是合理的。问题在于它同时拥有太多可独立变化的原因：

- Provider 协议变化会修改它。
- ToolCall 持久化变化会修改它。
- SSE 事件顺序变化会修改它。
- 超时策略变化会修改它。
- 终态事务和恢复策略变化也会修改它。

这会导致单元测试难以只验证一个边界，也容易在新增 Provider、审批暂停或恢复能力时形成条件分支堆叠。

## 4. 对照与借鉴判断

| 参考项目机制 | 解决的问题 | CraftingTable 的本地对应 | 决策 | 原因 |
| --- | --- | --- | --- | --- |
| Server / Runtime 控制面与执行面分离 | 执行进程不应拥有服务端业务状态 | Coordinator 管生命周期，AgentLoop 管模型与工具执行 | 借鉴 | 当前就能降低协议和业务状态耦合 |
| 每 Runtime 一个有界 Inbox | 投递不能无限堆积，慢消费者不能拖垮执行 | 当前只有单 Session 单 Run；保留有界 Event Journal 和订阅缓冲 | 部分借鉴 | 不需要引入队列，但继续坚持有界队列和慢订阅隔离 |
| `managedExecutionOwner` 的准备 / 启动 / 恢复顺序 | 每个边界成功与否必须可观察 | 可拆为 RunStartup / RunExecutor 的显式阶段 | 借鉴 | 避免 `execute()` 变成一个巨大函数 |
| 运行中持续观察 Provider | 进程存活不等于语义正在推进 | ActivityMonitor 产生 idle timeout 信号 | 借鉴 | Watchdog 不应直接修改终态 |
| Watchdog 只发一次性信号 | 观察和终态裁决分离 | Timer 只发出 `idleTimedOut`，Coordinator 决定取消和收敛 | 直接借鉴 | 当前 Timer 已经在做状态标记，但可以明确边界 |
| 单一终态仲裁 | 取消、完成、超时和失败不能互相覆盖 | `activeRun.claimFinish` / RunFinalizer | 保留并抽离 | 这是现有可靠性的核心，不应重写语义 |
| 持久化成功后才交付终止事件 | 客户端不能先看到成功，数据库却仍是 running | 先 Finalize，再 append terminal chunk | 保留并强化 | 当前设计正确，拆分时不能破坏 |
| Provider CLI 负责模型和工具循环 | Runtime 只负责执行适配 | 当前由服务端 AgentLoop 负责 OpenAI-compatible 循环 | 不照搬 | 产品执行模型不同，不能为了架构相似而引入 CLI |
| Task / Attempt / Lease / Renew | 多进程和多实例下的执行所有权 | 当前单进程内存所有权 + Session 唯一 running Run | 暂不引入 | 没有分布式触发条件，提前引入只会增加状态面 |
| pending delivery / ACK / Sweeper | 跨进程可靠投递和孤儿回收 | 当前使用 SQLite 幂等键、启动中断收敛和 Event Journal | 暂不引入 | 单进程断点只需 interrupted，不恢复原 Provider 流 |
| Server 合成成功终态 | 解决投递丢失后的晚到回调 | 当前没有跨进程回调链 | 不引入 | 会制造新的“无正文成功”判断，超出当前需求 |

## 5. 建议的目标边界

这不是本次要实现的结构，而是后续拆分时用于控制职责的方向。

```text
Agent Service
  -> Coordinator
       -> RunRegistry
       -> CancellationController
       -> RunRecovery
       -> AgentLoop
            -> StreamProvider
            -> ToolCallRunner
                 -> ToolRegistry
                 -> ToolExecutor
       -> RunEventPublisher
            -> EventJournal
       -> ActivityMonitor
            -> timeout signal
       -> RunFinalizer
            -> Repository
```

### 5.1 RunRegistry

职责：

- 注册和移除活跃 Run。
- 保证同一 Run ID 不重复注册。
- 提供当前 Run 的快照、订阅入口和执行所有权查询。
- 持有 Run 的 Context / CancelFunc 以及活跃 Map。

不负责：

- 调用 Provider。
- 执行工具。
- 写终态事务。
- 计算 SSE chunk。

### 5.2 AgentLoop

职责：

- 驱动 Model Step。
- 校验 Model Step 和 ToolCall 预算。
- 调用 `StreamProvider`。
- 调用 `CollectProviderTurn` 获取文本、Reasoning 和 ToolCall。
- 组织 assistant / tool 消息续轮。
- 把可展示事件交给 `RunEventPublisher`。

不负责：

- Run 最终状态裁决。
- Finalize / Interrupt 事务。
- HTTP 路由和 SSE 编码。

### 5.3 ToolCallRunner

职责：

- 计算服务端 ToolCall ID 和参数摘要。
- 调用 Registry 完成参数规范化和校验。
- 创建 Tool Step / Invocation。
- 调用已有 `ToolExecutor`。
- 完成 Tool Invocation 持久化。
- 把 ToolResult 编码为下一次模型上下文。

不负责：

- 判断 Run 是否最终失败。
- 发布 SSE 终态。
- 决定重试策略。

这层是把当前 `executeToolCall` 从 Coordinator 中移出，不取代已有 `ToolExecutor`。`ToolExecutor` 负责单个 Handler 的边界，`ToolCallRunner` 负责一次 ToolCall 的完整业务闭环。

### 5.4 RunEventPublisher

职责：

- 管理 Reasoning / Text Part 的开始和结束状态。
- 生成 `StreamChunk`。
- 处理 `start`、`start-step`、`reasoning-*`、`text-*`、`finish-step`、`finish` 和 `error` 的发布顺序。
- 持有或注入 `EventJournal`。

不负责：

- 模型请求。
- 工具执行。
- 数据库终态提交。
- 判断 Run 是否成功。

### 5.5 ActivityMonitor

职责：

- 观察 Provider 是否持续产生可观察事件。
- 在 idle 超时或未来扩展的“无进展”条件成立时发出一次性信号。
- 信号携带触发原因、最后活动时间和相关诊断信息。

不负责：

- 直接调用 Repository 修改 Run 状态。
- 直接发布成功或失败事件。
- 在信号之后继续驱动模型循环。

本地首版不需要移植参考项目的工具失败循环检测、成功侧循环检测或复杂语义分类。先保持现有的 30 秒 idle timeout 语义，只借鉴“观察者不改终态”的边界。

### 5.6 RunFinalizer

职责：

- 对 completed / failed / cancelled / interrupted 做唯一一次终态裁决。
- 从 Event Journal 读取最终 Text / Reasoning 快照。
- 调用现有 `finalizeRunWithRetry` 或 `interruptRunWithRetry`。
- Finalize 失败时回退到 Interrupted。
- 持久化成功后，才要求 EventPublisher 发布终止 chunk。
- 调度 Journal TTL 清理。

不负责：

- Provider 调用。
- 工具参数校验。
- 续轮预算。
- HTTP 取消请求解析。

### 5.7 RunRecovery

职责：

- 启动时读取遗留 running Run。
- 只将无法继续原 Provider 流的 Run 收敛为 interrupted。
- 保留最终已提交文本和结构化失败原因。

不负责：

- 重新发起模型请求。
- 伪造缺失的 token。
- 把“进程重启”伪装成可续接的执行。

### 5.8 CancellationController

职责：

- 接受用户取消意图。
- 取消 Run Context。
- 等待或查询终态结果。
- 与完成、超时竞争时统一交给 RunFinalizer 裁决。

不负责：

- 直接写 cancelled 状态。
- 绕过 Finalize 事务。

### 5.9 Coordinator 保留的职责

拆分完成后，Coordinator 只负责：

- 接收 Service 创建的 RunExecution。
- 通过 RunRegistry 注册执行所有权。
- 启动 AgentLoop。
- 把取消、超时信号和恢复请求路由到对应组件。
- 在 AgentLoop 结束后调用 RunFinalizer。
- 暴露 Snapshot / Subscribe 所需的组合入口。

Coordinator 不应再直接：

- 解析 Provider 事件。
- 计算 ToolCall 参数哈希。
- 调用 ToolExecutor。
- 写 ToolCall 持久化记录。
- 拼接 ToolResult 上下文。
- 决定具体终态事务记录。

## 6. 不能破坏的现有不变量

后续拆分必须继续满足现有 ADR 和设计约束：

1. HTTP 请求断开不能取消 Run。
2. 同一 Session 同时最多一个 running Run。
3. 每个 Run 只能有一个事件 writer。
4. completed、failed、cancelled、interrupted 只能提交一个终态。
5. 终态事务成功后，才能发布成功终止流事件。
6. Finalize 失败时必须回退为 interrupted，不能永久停留在 running。
7. durable RunEvent sequence 与 Event Journal SSE 游标不能混用。
8. 进程重启只把遗留 running Run 收敛为 interrupted，不续接原 Provider 流。
9. 取消、超时、Provider 失败和正常完成必须在同一个终态裁决点竞争。
10. ToolCall 必须有稳定的 Provider Call ID 映射，重复调用不能生成两个 ToolInvocation。
11. 工具业务失败以 ToolResult 回填模型，不能绕过协议直接覆盖 Run 终态。
12. 部分 Text / Reasoning 在失败、取消和中断时仍按现有策略保存。

## 7. 分阶段拆分建议

采用“先固定行为，再移动边界”的顺序。每一阶段都必须是独立可回滚的重构，不允许一次重写整个 Coordinator。

| 阶段 | 动作 | 产出 | 验证重点 |
| --- | --- | --- | --- |
| 0 | 固化现有契约测试 | 建立 Coordinator 行为矩阵 | 成功、失败、取消、超时、Finalize 失败、恢复、Tool 续轮、SSE 顺序 |
| 1 | 抽出 RunRegistry | 活跃 Map、Context、快照和订阅 delegate | 重复注册、取消、Journal 查找、同 Session 单 Run |
| 2 | 抽出 RunFinalizer | 终态裁决、Finalize/Interrupt 重试、终止发布顺序 | 完成/取消/超时竞争，持久化失败回退 |
| 3 | 抽出 RunEventPublisher | Reasoning / Text 状态机与 terminal chunk | 事件顺序、游标单调、无重复 start/end |
| 4 | 抽出 ActivityMonitor | 一次性 idle 超时信号 | 超时只发信号，最终状态仍由 Finalizer 决定 |
| 5 | 抽出 ToolCallRunner | ToolCall 持久化、执行和上下文编码闭环 | Schema 失败、Handler 失败、重复 Call ID、结果截断 |
| 6 | 抽出 AgentLoop | Model Step + ToolCall 续轮驱动 | 步数/工具数上限、Provider 协议错误、ToolResult 续轮 |
| 7 | 抽出 RunRecovery | 启动恢复和 running 收敛 | 只收敛 interrupted，不创建新 Run |
| 8 | 重新评估分布式执行 | 仅在出现多实例、跨进程接管或审批暂停恢复需求时设计 | 不因借鉴外部项目而提前引入 |

推荐先做 0 至 4 阶段。它们主要移动所有权和副作用位置，不改变模型循环语义。ToolCallRunner 和 AgentLoop 的改动面最大，应放在终态和事件边界稳定之后。

## 8. 验收标准

拆分不以“Coordinator 少于多少行”作为唯一目标，但必须同时满足以下条件：

1. 所有现有 Go、Vitest、集成和 E2E 测试不回归。
2. 新增行为矩阵用例，覆盖终态竞争、Finalize 失败、Journal 溢出、取消后的部分文本和 Tool 续轮。
3. Coordinator 不再直接依赖 ToolExecutor、参数哈希或具体 ToolCall 持久化记录。
4. Provider 协议解释集中在 AgentLoop / Provider Adapter，不散落在生命周期对象中。
5. ActivityMonitor 只能发出信号，不能直接提交终态。
6. RunFinalizer 是唯一提交 Run 终态的业务入口。
7. RunEventPublisher 在执行期间只有一个 writer，任何 Journal 订阅都不能反向修改 Run。
8. 恢复路径仍只产生 interrupted，不生成 Provider 重放或伪造内容。
9. 组件之间通过窄接口协作，测试可以注入 fake Provider、fake Registry、fake Repository 和 fake Clock。
10. 每个阶段单独合并，不把行为变化、Provider 扩展和目录重排混在一次重构中。

代码行数可以作为 review 信号，但不作为机械门禁。例如 `coordinator.go` 再次超过 500 行时，应检查是否新增了本应属于 AgentLoop、ToolCallRunner 或 RunFinalizer 的职责，而不是直接按行数拆文件。

## 9. 明确不做

- 不引入 Daemon、Runtime Pool、Heartbeat 或 Machine Dispatcher。
- 不引入 TaskQueue、Attempt、Lease、Renew、Sweeper 或跨进程 delivery ACK。
- 不为单进程 CraftingTable 复制参考项目的 5,000 行 Coordinator。
- 不把 Provider CLI 模型循环搬到 CraftingTable；当前仍由服务端 AgentLoop 驱动。
- 不在本次修改代码、迁移、协议或前端状态。
- 不在多供应商重构前提前绑定某个 Provider 的循环实现。
- 不把终态判断藏在 Timer、Journal、SSE Encoder 或 ToolExecutor 中。

## 10. 后续 TODO

- 需求入口：[AG-10](../requirements.md#37-agent-能力ag)。
- 当前状态：提案，等待体验升级和多供应商重构之后重新评估。
- 下次启动条件：AgentLoop 或 ToolCall 逻辑继续增长，出现需要在多个 Provider 间共享同一执行骨架，或终态/恢复测试难以隔离。
- 下次先补设计文档和实施计划，再写失败测试，不直接重构现有 Coordinator。
- 多供应商归一化仍由 [AG-08](../requirements.md#37-agent-能力ag) 承接；本调研不提前设计 Provider 统一字段。

## 11. 参考资料

### 参考项目文档

- `docs/architecture/agent-runtime-and-task-queue.md`
- `docs/参考项目/agent-conversation-server.md`
- `docs/参考项目/agent-platform.md`

### 参考项目代码

- `server/internal/参考项目/daemon/coordinator.go`
- `server/internal/参考项目/daemon/reliable_assignment_inbox.go`
- `server/internal/参考项目/daemon/managed_execution_owner.go`
- `server/internal/参考项目/daemon/managed_active_execution.go`
- `server/internal/参考项目/daemon/activity_monitor.go`
- `server/internal/参考项目/taskqueue/types.go`
- `server/internal/参考项目/taskqueue/postgres.go`

### CraftingTable 文档和代码

- [Agent Run Recovery ADR](../architecture/ADR-001-agent-run-recovery.md)
- [Agent Persistence And Recovery Design](../superpowers/specs/2026-11-05-craftingtable-agent-persistence-recovery-design.md)
- [Agent Tool Runtime Design](../superpowers/specs/2026-11-06-craftingtable-agent-tool-runtime-design.md)
- `server/internal/agent/core/coordinator.go`
- `server/internal/agent/core/event_journal.go`
- `server/internal/agent/core/run_persistence.go`
- `server/internal/agent/core/tool_executor.go`
- `server/internal/agent/core/service.go`
- `server/internal/agent/core/repository.go`
