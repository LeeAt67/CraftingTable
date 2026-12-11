# CraftingTable Agent 源码衍生 Runtime 与 Studio 设计

日期：2026-12-04
状态：AG-11 历史实现保留；主循环运行时选型已被 [Vercel Runtime 对齐设计](./2026-12-11-craftingtable-agent-vercel-runtime-realignment.md) 取代；AG-12 Studio 与 AG-07 Eval 后续独立实施
关联需求：AG-11、AG-12、AG-07

## 1. 结论

> 2026-12-11 修订：本节关于“Vercel AI SDK 不作为最终运行时依赖”的选型已被
> [Vercel Runtime 对齐设计](./2026-12-11-craftingtable-agent-vercel-runtime-realignment.md)
> 取代。本文继续记录 AG-11 源码衍生 Runtime 的历史实现、Studio 与 Eval 边界；
> 新的生产主循环以 Vercel AI SDK `ToolLoopAgent` 为准。

CraftingTable 不再把 Vercel AI SDK 作为最终运行时依赖。

最终运行链路：

```text
React
  -> Agent Gateway
  -> CraftingTable Agent Core
  -> CraftingTable Model Adapter
  -> Provider HTTP API
```

Vercel AI SDK 的角色：

- 公开行为和架构参考。
- 可复制、裁剪和修改的 Apache-2.0 源码。
- 迁移期行为对照基线。
- 不作为最终运行时依赖。

成熟基础能力继续使用现成库：

- `eventsource-parser`：SSE 解析。
- `eventsource-encoder`：SSE 编码。
- `zod`：运行时 Schema 校验。
- React、Web Streams、`fetch`。

不重复实现已经成熟且边界清楚的底层轮子。

## 2. 源码复用与许可证

### 2.1 上游基线

| 上游包 | 版本 | 用途 |
| --- | ---: | --- |
| `ai` | `7.1.0` | Tool Loop、Generate Text、Prompt、UI Message 参考 |
| `@ai-sdk/provider` | `4.0.40` | Model 类型和 Provider 契约参考 |
| `@ai-sdk/provider-utils` | `5.0.88` | Provider 工具和流处理参考 |
| `@ai-sdk/openai-compatible` | `3.0.99` | OpenAI-compatible Adapter 参考 |
| `@ai-sdk/react` | `4.0.195` | React 接入参考 |
| `eventsource-parser` | `3.1.1` | SSE 解析 |
| `eventsource-encoder` | `1.0.2` | SSE 编码 |

基线与 lockfile 中版本一致，不跟随上游 `main`。

### 2.2 来源记录

复制源码时必须记录：

```text
third_party/vercel-ai/UPSTREAM.md
third_party/vercel-ai/LICENSE
THIRD_PARTY_NOTICES.md
```

每个衍生文件保留：

- 原始版权和许可证头。
- 上游包名和版本。
- 上游文件路径。
- 本地修改说明。

示例：

```text
Derived from vercel/ai packages/ai@7.1.0.
Modified by CraftingTable on 2026-12-04.
```

### 2.3 复制范围

可以复制并裁剪：

- Provider 类型与协议。
- OpenAI-compatible 请求和响应处理。
- Tool Call 增量聚合。
- Tool Loop。
- Generate Text 核心。
- Prompt 转换。
- Stop Condition。
- UI Message 类型作为兼容参考。

不整体复制：

- Embedding、Image、Speech、Video、Batch 等未使用模块。
- 完整 monorepo 工具链。
- 与 CraftingTable 无关的 Provider 实现。

## 3. 包拓扑

```text
packages/
  agent-protocol
  agent-sse
  agent-model
  agent-core
  agent-tools
  agent-skills
  agent-observability
  agent-react
  agent

apps/
  agent-gateway
  agent-studio
```

依赖方向：

```text
agent-protocol
  ├── agent-model
  ├── agent-tools
  ├── agent-skills
  ├── agent-observability
  └── agent-react

agent-sse
  └── agent-model

agent-model
agent-protocol
agent-tools
agent-skills
agent-observability
  └── agent-core

agent-core
agent-model
agent-sse
agent-tools
agent-skills
agent-observability
  └── agent-gateway

agent-core + agent-tools + agent-skills + agent-observability
  └── agent facade

agent-protocol + Gateway API
  └── agent-studio
```

禁止：

- `agent-protocol` 依赖 Node API、Core、Model 或 React。
- `agent-sse` 依赖 Agent 业务协议。
- `agent-react` 依赖 Core、Model 或数据库。
- `agent-tools` 反向依赖 Core。
- Gateway 绕过 Core 执行 ReAct 循环。
- Studio 直接读取数据库。

## 4. Agent Protocol

### 4.1 核心记录

```text
AgentSession
  └── AgentMessage
        └── MessagePart

AgentRun
  ├── AgentStep
  └── ToolInvocation
```

协议包负责：

- Session、Message、MessagePart。
- Run、Step、ToolInvocation、SkillActivation。
- AgentEvent。
- ModelUsage、FinishReason。
- 统一错误结构。
- Zod Schema 和解析函数。

### 4.2 状态

Run、Message、Step、ToolInvocation 的终态：

```text
completed
failed
cancelled
interrupted
```

终态只能写入一次。

### 4.3 AgentEvent

```ts
type AgentEvent = {
  version: 1;
  id: string;
  seq: number;
  type: AgentEventType;
  sessionId: string;
  runId: string;
  traceId?: string;
  stepId?: string;
  timestamp: string;
  data: unknown;
};
```

事件类型：

```text
run-start
run-finish
step-start
step-finish
step-error
text-start
text-delta
text-end
reasoning-start
reasoning-delta
reasoning-end
skill-load-start
skill-loaded
skill-load-error
tool-start
tool-result
tool-error
usage
error
```

`seq` 在每个 Run 内严格递增。

### 4.4 高频事件

关键事件同步映射到持久化记录：

```text
run-start
run-finish
step-start
step-finish
skill-loaded
tool-start
tool-result
tool-error
```

`text-delta`、`reasoning-delta` 只进入有界 Journal，不逐条写数据库。

### 4.5 错误

统一错误类别：

```text
protocol
model
runtime
skill
tool
transport
persistence
```

错误不能包含 API Key、Authorization Header、完整 Prompt 和未脱敏工具结果。

## 5. Agent SSE

`agent-sse` 是 `eventsource-parser` 和 `eventsource-encoder` 的集成层。

负责：

- `response.body` 到 `TextDecoderStream`。
- `EventSourceParserStream`。
- 最大缓冲限制。
- heartbeat 活跃时间。
- 连接和读取超时。
- `AbortSignal`。
- 可恢复订阅的 `Last-Event-ID`。
- 指数退避和重连上限。
- SSE 编码。

不负责：

- JSON 解析。
- `[DONE]`。
- OpenAI delta。
- AgentEvent 语义。
- 业务错误。

模型请求的 POST 流不自动重连。`Run` 的 GET 订阅流允许 `afterSequence` 和 `Last-Event-ID` 重连。

## 6. Agent Model

`agent-model` 负责供应商协议。

```ts
interface ModelPort {
  readonly provider: string;
  readonly modelId: string;
  stream(
    request: ModelRequest,
    options: ModelCallOptions,
  ): AsyncIterable<ModelEvent>;
}
```

首版只实现 OpenAI-compatible Chat Completions。

负责：

- 请求构造。
- SSE 消费。
- 文本和 Reasoning 归一化。
- Tool Call 增量参数聚合。
- Usage、FinishReason、错误映射。
- 模型结果聚合 helper。

ModelEvent：

```text
text-delta
reasoning-delta
tool-call
usage
finish
error
```

Tool Call 参数在完整聚合后再交给 Core。

错误区分：

- 可重试：网络、408、429、5xx。
- 不可重试：401、403、参数错误。
- 已产生内容后的断流不自动重试。
- Abort 不视为供应商故障。

## 7. Agent Core

`agent-core` 负责单 Agent ReAct 循环。

默认策略：

```text
maxSteps = 8
maxToolCalls = 16
maxActiveSkills = 1
toolCallConcurrency = 1
```

流程：

```text
开始 Run
  -> 组装上下文
  -> 调 ModelPort.stream
  -> 输出 text/reasoning
  -> 聚合 Tool Call
  -> 执行 Tool
  -> 回填 Tool Result
  -> 下一 Step
  -> 终态
```

Skill 渐进披露：

```text
Step 1 只暴露 skill_load
  -> 激活 Skill
  -> 下一步注入完整 instructions
  -> 下一步暴露 Skill 白名单工具
```

规则：

- Skill 版本在 Run 内固定。
- Skill 激活状态不跨 Run。
- Tool 执行前再次检查白名单。
- 高权限失败和权限拒绝终止 Run。
- 参数错误和普通 Tool 失败可以回填模型。
- 取消、超时和预算贯穿 Model 与 Tool。

持久化顺序：

```text
startRun
startStep
startToolInvocation
executeTool
finishToolInvocation
finishStep
finishRun
```

ToolInvocation 必须先持久化再执行。

第一版崩溃恢复：

- 不从中途恢复。
- `running` Run、Step、ToolInvocation 标记为 `interrupted`。
- 用户重试创建新 Run。

## 8. Agent Tools

Tool 是部署时代码能力，不是 Studio 上传的任意脚本。

```ts
type ToolDefinition<Context> = {
  name: string;
  version: string;
  description: string;
  inputSchema: ZodType;
  execute(
    input: unknown,
    context: ToolContext,
    signal: AbortSignal,
  ): Promise<unknown>;
  permissions?: string[];
  timeoutMs?: number;
  maxResultBytes?: number;
  sideEffect: boolean;
  idempotent: boolean;
};
```

执行管道：

```text
Tool 存在性
  -> Skill 白名单
  -> 业务权限
  -> 调用预算
  -> Zod 校验
  -> 持久化 running
  -> 执行
  -> 序列化
  -> 截断
  -> 持久化终态
```

第一版顺序执行。只有显式 `parallelSafe` 的无副作用工具未来才允许并发。

## 9. Agent Skills

Skill 是声明式能力包：

```ts
type SkillDefinition = {
  name: string;
  version: string;
  title: string;
  description: string;
  instructions: string;
  allowedTools: string[];
  enabled: boolean;
};
```

Skill 可以：

- 创建、编辑、发布、停用。
- 引用已注册 Tool。
- 有不可变版本。
- 在 Studio 中测试运行。

Skill 不能：

- 上传可执行代码。
- 绕过 Tool 权限。
- 动态创建未注册 Tool。

## 10. Agent Observability

`agent-observability` 定义：

```text
TraceSink
TraceEvent
Span
Metric
```

记录：

- Run、Step、Model、Tool、Skill 生命周期。
- 首 Token 延迟。
- 模型和工具耗时。
- Token、成本和错误。
- 重试、取消、预算和终止原因。

约束：

- Trace 失败不能导致 Run 失败。
- 持久化失败可以导致 Run 失败。
- 默认不记录 Prompt、工具参数和完整结果。
- 调试采样必须脱敏和截断。

首版使用内存 Trace 和 Gateway 结构化日志，不直接引入 OpenTelemetry SDK。后续增加 OTel adapter。

## 11. Agent Gateway

Gateway 保持私有。

职责：

- HTTP 路由。
- 身份和内部 Token 校验。
- Session 加载。
- RunManager。
- SSE Journal。
- Core 组装。
- 持久化 Store Adapter。
- 取消和重试。
- Studio API。

迁移期支持：

```text
AGENT_RUNTIME=ai-sdk
AGENT_RUNTIME=builtin
```

`ai-sdk` 只用于对照和回退。`builtin` 达到验收后成为默认，随后删除 `ai-sdk` 路径。

Gateway 不直接实现 ReAct、Tool 权限或 Skill 激活。

## 12. Agent React

`agent-react` 不依赖 Vercel `@ai-sdk/react`。

首版提供：

- Fetch SSE Transport。
- AgentEvent 到 UI 状态的 Reducer。
- `useAgent`。
- 历史 Session 与实时事件合并。
- 工具卡片状态。
- 断线恢复。
- 取消和重试。

Zustand 继续作为 CraftingTable 业务状态唯一事实源。`agent-react` 只提供无样式状态模型。

## 13. Agent Studio

Studio 是页面，不是 Runtime 包。

首版包含：

### Skill 管理

- Skill 列表。
- 新建和编辑。
- 版本发布。
- 启停。
- 可用 Tool 选择。
- 测试运行。

### Session 可观测性

- 按 Session 查看 Run。
- Run 时间线。
- Step 和 Tool Invocation。
- 首 Token、耗时、Token、成本和错误。
- Skill 版本。
- 取消和重试入口。

Studio 只调用 Gateway API，不直接访问 SQLite。

## 14. Evaluation

评测平台继续独立：

```text
craftingtable-agent-eval
```

首版先做 CLI 和结构化报告：

- Fake Model 场景。
- 本地事务 Agent 场景。
- Tool 安全。
- Skill 版本回归。
- Baseline 对比。

不在工作台 Gateway 中执行不可信代码或 Docker 评测。

## 15. 迁移顺序

1. 冻结源码基线并建立来源记录。
2. 建立新包骨架和边界测试。
3. 实现 protocol、SSE、model。
4. 实现 tools、skills、observability。
5. 实现 core。
6. 增加 Fake Model/Fake Store 集成测试。
7. Gateway 增加 `builtin` Runtime。
8. React 接入新 AgentEvent 流。
9. 对照现有 AI SDK 行为。
10. 默认切换 `builtin`。
11. 增加 Studio。
12. 稳定后移除运行时 AI SDK 依赖。

## 16. 测试门禁

包级：

- 每个包可独立 typecheck/build。
- 依赖方向测试。
- 浏览器安全包不导入 Node API。

协议：

- Zod 正反向测试。
- 未知事件兼容。
- 状态机非法转换。

SSE：

- 解析、编码、取消、超时、重连。

Model：

- 文本、Reasoning、Tool Call 分片、Usage、错误映射。

Core：

- 无 Tool、Tool Loop、Skill 白名单、取消、预算、重试和崩溃恢复。

Gateway：

- 幂等、SSE 重连、取消、持久化失败和密钥隔离。

React：

- 历史与实时合并、工具状态、错误和断线恢复。

端到端：

- Fake Model 完整对话。
- 现有 Today 和 Docs 功能不回归。
- Go、TypeScript、Vitest、Production Build、Playwright 全部通过。

## 17. 非目标

- 首版不做多 Agent、Handoff、MCP Client。
- 首版不做跨进程 Run 接管。
- 首版不做 Studio 远程代码上传。
- 首版不做 OpenTelemetry 全量后端。
- 首版不复制整个 Vercel AI SDK。
- 首版不删除现有 AI SDK 代码，直到 `builtin` 通过验收。

