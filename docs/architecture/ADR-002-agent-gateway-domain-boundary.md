# ADR-002: Agent Gateway Owns Model Orchestration, Durable Data Stays in Go

- **Status:** Accepted
- **Date:** 2026-12-21
- **Decision owner:** leeat
- **Related:** [Agent Run Recovery ADR](./ADR-001-agent-run-recovery.md), [Ask Question design](../superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md), [Generative UI design](../superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md)

## Context

CraftingTable 同时包含两类完全不同的能力：一类是模型推理、工具调用和多步编排，另一类是 Session、Message、Tool Invocation、Today 和 Documents 等需要持久化、审计和恢复的业务数据。

如果让模型编排直接访问 SQLite，Go API 的持久化边界会被穿透，Gateway 也会持有数据库语义。反过来，如果把模型循环放进 Go 服务，Provider 密钥、模型输入归一化和 UI 交互状态会进入 Go 的单体职责，前端也无法以同一条协议承载流式 UI 交互。因此需要明确哪一侧拥有哪类事实。

## Decision

1. **Agent Gateway owns model orchestration.** Gateway 负责模型调用、Step 循环、Tool Registry、Skill 激活、Prompt 组装，以及 `ask_question` / `render_ui` 这类交互工具。Provider API Key 只由 Gateway 读取。
2. **Go service owns durable business data.** Go 服务是 Session、Message、Part、Run、Step、RunEvent、Tool Invocation、Today 和 Documents 的持久化事实源。Gateway 不直接访问 SQLite，只通过内部 API 读写。
3. **The browser only talks to Gateway.** 前端通过 `/api/agent/*` 发送请求和接收 SSE；交互结果通过 Gateway 的 `/api/agent/question/answer` 或 `/api/agent/ui/submit` 作为原 Tool Invocation 的结果回到同一个 Run，不创建新的 Agent Run。前端可以把已提交结果显示为用户消息样式，但不会新增持久化 Message。
4. **Tools are capability boundaries, not database clients.** 工具通过项目 Registry 注册；工具输入、超时、取消、结果大小和错误码由 Registry / Executor 治理，持久化由 Gateway 调用 Go API 完成。
5. **Generative UI is host-controlled declarative data.** 模型只能提交白名单块、字段和动作；宿主负责校验、渲染和提交。模型生成的 HTML、JavaScript、CSS、iframe、任意组件名或外部资源不得进入运行路径。

## Consequences

正向：

- 模型供应商替换不会改变 Go 领域模型和 SQLite 迁移语义。
- 工具调用有统一的执行和审计边界，Tool Invocation 可以持久化到与 Session 同一事实源。
- Ask Question 与 Generative UI 都是 Run 内的阻塞式交互，刷新后可通过 Session Detail 和活动 Run 恢复，不会重复启动模型请求。
- 交互协议可以复用 `ToolInvocation`、`MessagePart`、SSE 和 Zustand，不需要新增数据库迁移、AgentEvent 或 MessagePart 类型。

代价：

- Gateway 和 Go API 之间存在内部 HTTP 往返，Gateway 故障不会自动恢复已丢失的 Provider 流。
- Gateway 必须维护 Broker 的归属校验、幂等指纹和终态清理；`QuestionBroker` 与 `UiBroker` 的实现需要保持一致的生命周期语义。
- Go API 的契约变化需要同步 Gateway、协议包和前端，不能单侧修改。
- 模型参数 Schema 必须保持简单、扁平和可被真实 Provider 稳定生成；复杂 `anyOf` / `oneOf` 会把模型能力问题转成重试消耗。

## Rejected Alternatives

### Let Agent Gateway access SQLite directly

Gateway 会绕过 Go 服务的持久化事务和迁移校验，Session、Run 和 Tool Invocation 可能出现两套事实源。模型服务也不能独立替换为远程进程。

### Put the Agent Loop inside the Go service

模型 Provider、密钥管理和流式 UI 交互会被拉进 Go 单体；前端无法保持 Experience / Access / Application / Core 的清晰依赖方向，也不利于以后独立部署 Gateway。

### Let the model generate HTML, JavaScript, or arbitrary React components

虽然实现成本更低，但安全边界无法证明，刷新恢复、无障碍、移动端布局和提交结果都无法由宿主统一约束。因此采用受控声明式组件树，不从模型字符串拼接组件名、`style`、`className` 或 `href`。

## Invariants

- Gateway 不直接读写数据库；Go API 是 Session / Message / Run / Tool Invocation 的持久化事实源。
- 同一个 Session 最多只有一个 Active Run；同一 Run 只有一个事件 writer。
- `render_ui` 的工具结果必须区分 `displayed`、`submitted`、`skipped`；`ask_question` 必须区分 `answered`、`skipped`。失败通过工具错误返回，两者都回到原 Run。
- 交互提交必须携带 `sessionId`、`runId`、`invocationId`、`providerCallId` 和 `clientRequestId`，服务端按归属和指纹拒绝伪造、重复或冲突提交。
- 模型生成的任何 HTML、JavaScript、CSS、iframe、任意组件名和外部资源请求都不进入渲染路径。
- 刷新或重连不得重新执行已提交的交互，也不得把缺失的历史工具结果伪造成成功。
