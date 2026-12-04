# Agent Tool Calling 架构

日期：2026-11-07
状态：当前实现
范围：真实模型 API 下的 OpenAI-compatible Tool Calling、参数聚合、校验、执行、持久化和工具续轮

关联设计：

- [Agent Tool Runtime Design](../superpowers/specs/2026-11-06-craftingtable-agent-tool-runtime-design.md)
- [AG-01 Tool Runtime 深度调研](../research/2026-11-06-ag-01-tool-runtime-deep-dive.md)
- [Agent 架构索引](./README.md)

## 总览

![Agent Tool Calling 架构](./agent-tool-calling-flow.png)

源文件：[agent-tool-calling-flow.svg](./agent-tool-calling-flow.svg)

图中按三段阅读：

1. Request and Model Step：用户请求进入 Coordinator，并由真实 Provider 发起模型调用。
2. Stream Normalization and Tool Gate：SSE 分片被还原为完整 ToolCall，然后通过 Registry 和 Executor。
3. Tool Execution, Data and Follow-up：Handler 通过领域 Reader 查询 SQLite，结果变成 `role=tool` 消息并进入下一轮模型请求。

## 1. 模型决定调用工具

这里没有独立的“意图识别服务”。Coordinator 在每次模型请求中发送：

- 当前消息上下文；
- 工具名称和描述；
- 每个工具的 JSON Schema；
- `tool_choice: "auto"`。

模型根据用户消息决定直接回答，还是返回 `tool_calls`。

代码入口：

- [Coordinator 构造 ModelRequest](../../server/internal/agent/core/coordinator.go:335)
- [ProviderToolDefinition](../../server/internal/agent/core/tool_contracts.go:77)

数据流：

```text
Coordinator
  -> ModelRequest { Messages, Tools, ToolChoice="auto" }
  -> Model Provider
```

注意：模型返回 ToolCall 只是“请求执行”，不代表工具已经执行，也不代表参数已经通过业务校验。

## 2. Provider 返回 SSE 分片

Provider 使用 SSE 返回模型增量。一个 ToolCall 可能被拆成多个事件：

```text
data: {"choices":[{"delta":{"tool_calls":[
  {"index":0,"id":"call_abc","type":"function",
   "function":{"name":"today_search","arguments":"{\"date\":\"2026-11-06\","}}
]}}]}

data: {"choices":[{"delta":{"tool_calls":[
  {"index":0,"function":{
    "arguments":"\"timezone\":\"Asia/Shanghai\",\"query\":\"报告\"}"
  }}
]}}]}

data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}
```

`function.arguments` 在协议中是一个字符串。单个分片可能不是完整 JSON，因此不能逐片执行：

```text
分片 1: {"date":"2026-11-06",
分片 2: "timezone":"Asia/Shanghai","query":"报告"}
```

Parser 的生命周期是：

```text
读取 data: 行
  -> 空行表示一个 SSE 事件结束
  -> 解码 upstreamEvent
  -> 处理 reasoning / text / tool_calls
  -> finish_reason 到达后 finalize
```

代码入口：

- [SSE 主循环](../../server/internal/agent/core/stream_parser.go:76)
- [单事件处理](../../server/internal/agent/core/stream_parser.go:165)
- [upstreamEvent 结构](../../server/internal/agent/core/stream_parser.go:29)

## 3. 按 index 聚合 ToolCall

`index` 不是工具数组位置，也不是数据库 ID。它是当前模型响应中“参数应当拼到哪个 ToolCall”的槽位编号。

假设一个响应同时包含两个工具调用，分片可以交错：

| 到达顺序 | index | ID | function.name | arguments 增量 |
|---|---:|---|---|---|
| 1 | 0 | `call_abc` | `today_search` | `{"date":"2026-11-06",` |
| 2 | 1 | `call_def` | `today_summary` | `{"date":"2026-11-06"` |
| 3 | 0 | 空 | 空 | `"timezone":"Asia/Shanghai"}` |
| 4 | 1 | 空 | 空 | `,"timezone":"Asia/Shanghai"}` |

累积器为每个 index 保存一个状态：

```text
map[index] {
  id
  type
  name
  strings.Builder(arguments)
}
```

合并规则：

- 第一次出现时创建累积对象；
- 非空 ID、type、name 写入身份字段；
- 后续同 index 分片只追加参数；
- 同一 index 后续出现不同 ID、type 或 name 时，视为协议冲突；
- 每个参数分片按到达顺序直接拼接；
- `finish_reason=tool_calls` 后按 index 排序并 finalize。

代码入口：

- [累积状态](../../server/internal/agent/core/stream_parser.go:256)
- [按 index 追加分片](../../server/internal/agent/core/stream_parser.go:279)
- [最终化 ToolCall](../../server/internal/agent/core/stream_parser.go:310)

最终化会检查：

1. ID 必须存在；
2. function name 必须存在；
3. 空参数按 `{}` 处理；
4. 完整参数必须是合法 JSON；
5. JSON 顶层必须是 object；
6. 多个调用保持 Provider index 顺序。

## 4. Coordinator 接收完整 ProviderTurn

SSE 流结束后，Parser 返回：

```text
ProviderTurn {
  Text
  Reasoning
  FinishReason
  ToolCalls []ProviderToolCall
}
```

其中：

```json
{
  "id": "call_abc",
  "type": "function",
  "function": {
    "name": "today_search",
    "arguments": {
      "date": "2026-11-06",
      "timezone": "Asia/Shanghai",
      "query": "报告"
    }
  }
}
```

代码内部将 `arguments` 保存为 `json.RawMessage`，内容仍是 JSON object。

Coordinator 在交给 Executor 前继续检查：

- ToolCall type 只能是 `function`；
- 同一次 Run 内 Provider Call ID 不能重复；
- 当前 Run 不能超过最大 ToolCall 数量；
- 当前 Run 不能超过最大 Model Step 数量。

代码入口：

- [ProviderTurn](../../server/internal/agent/core/stream_parser.go:48)
- [ProviderToolCall](../../server/internal/agent/core/ports.go:21)
- [Coordinator 工具循环](../../server/internal/agent/core/coordinator.go:322)

## 5. 从 Provider Call 到服务端 ToolCall

Provider 的 `call_abc` 必须在后续 assistant/tool 消息中原样保留。服务端另有自己的稳定执行 ID：

```text
ProviderCallID = call_abc
ServerToolCallID = sha256(runID + "\x00" + providerCallID)
```

两者职责不同：

| ID | 来源 | 用途 |
|---|---|---|
| Provider Call ID | 模型服务 | 关联 assistant `tool_calls` 与 `role=tool` 消息 |
| Server Tool Call ID | CraftingTable | 执行、日志和内部结果关联 |
| Tool Step ID | SQLite | 一次工具执行的生命周期 |
| Tool Invocation ID | SQLite | 一次工具请求和结果的审计记录 |

代码入口：

- [生成服务端 ToolCall ID](../../server/internal/agent/core/coordinator.go:559)
- [构造服务端 ToolCall](../../server/internal/agent/core/coordinator.go:485)

## 6. Schema 校验先于 Handler

模型给出的函数名不能直接调用任意 Go 函数。Executor 先通过 Registry 解析工具，再校验参数。

执行顺序：

```text
ToolCall
  -> Registry.Resolve(name, version)
  -> 输入字节上限
  -> JSON Schema 校验
  -> 参数规范化
  -> 计算 canonical arguments hash
  -> 创建 Tool timeout context
  -> 调用已注册 Handler
  -> recover panic
  -> 限制和编码 ToolResult
```

主要边界：

- 未知工具不会进入 Handler；
- 参数不符合 Schema 不会进入 Handler；
- Handler 超时返回结构化 ToolError；
- Run 取消继续向上传播；
- Handler panic 不泄露堆栈；
- 超大结果被截断并标记 `truncated=true`。

代码入口：

- [ToolExecutor.Execute](../../server/internal/agent/core/tool_executor.go:24)
- [Schema 校验和规范化](../../server/internal/agent/core/tool_executor.go:45)
- [工具超时](../../server/internal/agent/core/tool_executor.go:57)
- [Handler panic 边界](../../server/internal/agent/core/tool_executor.go:110)

Coordinator 和 Executor 都会调用 Registry 校验，但目的不同：

- Coordinator 在持久化 Tool Invocation 前校验并规范化参数；
- Executor 在真正执行边界再次校验，避免绕过 Registry 直接调用。

## 7. Tool Step 与 Invocation 持久化

每次工具调用有独立 Tool Step，并通过 Invocation 保存参数和结果。

```text
Model Step
  ├─ ToolCall call_abc
  │    ├─ Agent Step(kind=tool)
  │    └─ Tool Invocation(provider_call_id=call_abc)
  └─ ToolCall call_def
       ├─ Agent Step(kind=tool)
       └─ Tool Invocation(provider_call_id=call_def)
```

关键一致性约束：

- `agent_tool_invocations.step_id` 唯一；
- `(run_id, provider_call_id)` 唯一；
- Tool Step 与 Invocation 在同一事务创建；
- Invocation 完成与 Tool Step 终止在同一事务提交；
- 服务重启不会自动重放未完成工具。

代码入口：

- [创建 Tool Step 和 Invocation](../../server/internal/platform/store/tool_store.go:96)
- [完成 Tool Invocation](../../server/internal/platform/store/tool_store.go:185)
- [数据库约束](../../server/internal/platform/store/migrations/005_agent_tools.sql:1)

## 8. Today Tool 不直接持有 SQL

`today_search` 的 Handler 接收已经通过 Schema 校验的 JSON 参数，然后调用 `TodayReader`：

```text
Today Tool
  -> TodayReader.ListToday(ctx, startAt, endAt)
  -> SQLiteStore.ListToday(ctx, startAt, endAt)
  -> SQL
  -> []today.Item
  -> Today 领域过滤和聚合
  -> ToolResult
```

三层职责：

| 层 | 职责 |
|---|---|
| Today Tool | 模型可见契约、参数解码、业务结果裁剪 |
| Today Reader | 稳定的领域读能力 |
| SQLite Store | SQL、事务和持久化 |

代码入口：

- [today_search Schema 和 Handler](../../server/internal/agent/tools/today_tools.go:41)
- [Handler 调用 Reader](../../server/internal/agent/tools/today_tools.go:151)
- [SQLite ListToday](../../server/internal/platform/store/sqlite_store.go:217)

因此“工具查询 SQL”更准确的说法是：Tool Handler 调用领域 Reader，Reader 的生产实现执行 SQL。

## 9. ToolResult 如何编码

Executor 返回稳定的 `ToolResult`：

```json
{
  "callId": "server-tool-call-id",
  "content": [
    {
      "type": "json",
      "json": {
        "items": []
      }
    }
  ],
  "isError": false,
  "truncated": false,
  "encodedBytes": 123,
  "createdAt": "2026-11-07T..."
}
```

Coordinator 再把它编码成模型可见内容：

```json
{
  "content": [
    {
      "type": "json",
      "json": {
        "items": []
      }
    }
  ],
  "isError": false,
  "truncated": false
}
```

模型不会看到：

- SQL；
- 数据库表名；
- Handler 堆栈；
- 内部文件路径；
- 原始 Provider 异常。

代码入口：

- [ToolResult 契约](../../server/internal/agent/core/tool_contracts.go:52)
- [ToolResult 编码](../../server/internal/agent/core/tool_executor.go:143)
- [转成模型上下文](../../server/internal/agent/core/coordinator.go:564)

## 10. 工具结果不是 user_message

工具完成后，Coordinator 向本轮内存上下文追加两条协议消息：

```json
{
  "role": "assistant",
  "content": "",
  "tool_calls": [
    {
      "id": "call_abc",
      "type": "function",
      "function": {
        "name": "today_search",
        "arguments": "{\"date\":\"2026-11-06\",\"timezone\":\"Asia/Shanghai\",\"query\":\"报告\"}"
      }
    }
  ]
}
```

```json
{
  "role": "tool",
  "tool_call_id": "call_abc",
  "content": "{\"content\":[...],\"isError\":false,\"truncated\":false}"
}
```

这两个 ID 必须一致。Provider 通过 `tool_call_id` 确认“这条结果对应哪一个模型调用”。

代码入口：

- [追加 assistant ToolCall](../../server/internal/agent/core/coordinator.go:415)
- [追加 role=tool 结果](../../server/internal/agent/core/coordinator.go:429)
- [ProviderMessage 结构](../../server/internal/agent/core/ports.go:14)

这不是 `user_message`，也不是直接把 ToolResult 包成新的 SSE 事件发回模型。它是下一次普通模型请求的上下文消息。

## 11. 第二轮模型请求

工具结果追加后，Coordinator 创建下一个 Model Step，并再次请求 Provider：

```text
原始 user message
  + assistant message(tool_calls)
  + tool message(tool_call_id=call_abc)
  -> next model request
  -> new SSE stream
  -> final assistant answer
```

如果模型继续发起工具调用，循环重复，但受以下上限约束：

- 最多 4 个 Model Step；
- 最多 8 个 ToolCall；
- 当前实现串行执行工具；
- 不自动重试工具；
- 超过预算时 Run 失败，并映射稳定错误码。

代码入口：

- [ToolCall 循环上限](../../server/internal/agent/core/coordinator.go:330)
- [追加结果后创建下一 Model Step](../../server/internal/agent/core/coordinator.go:437)

## 12. 完整时序

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend
    participant API as Access API
    participant C as Coordinator
    participant P as Model Provider
    participant S as SSE Parser
    participant R as Registry
    participant E as ToolExecutor
    participant T as Today Tool
    participant DB as SQLite

    UI->>API: POST message
    API->>C: start run
    C->>P: ModelRequest with tools + tool_choice=auto
    P-->>S: SSE tool_call fragments
    S->>S: aggregate arguments by index
    S-->>C: ProviderTurn with complete ToolCall
    C->>R: validate name/version/arguments
    R-->>C: canonical arguments
    C->>C: persist Tool Step + Invocation
    C->>E: Execute(ToolCall)
    E->>E: resolve, validate, timeout
    E->>T: Handler(canonical arguments)
    T->>DB: TodayReader query
    DB-->>T: rows
    T-->>E: ToolResult
    E-->>C: bounded encoded ToolResult
    C->>C: append assistant tool_calls + role=tool
    C->>P: next ModelRequest with tool result
    P-->>UI: final answer SSE
```

## 13. 职责边界

| 组件 | 负责 | 不负责 |
|---|---|---|
| Access | HTTP、SSE 编解码、请求协议 | 工具选择、Schema、SQL |
| Coordinator | Model Step、ToolCall 循环、上下文顺序、预算 | 具体工具业务 |
| SSE Parser | 分片聚合、finish_reason、协议错误 | 执行工具 |
| Tool Registry | 工具白名单、版本、Schema、Provider Catalog | 业务查询 |
| ToolExecutor | 解析、校验、超时、panic、结果限制 | Agent 循环 |
| Today Tool | 工具契约、参数解码、结果裁剪 | SQL 和事务 |
| TodayReader | 领域只读能力 | 模型协议 |
| SQLite Store | SQL、执行记录和事务 | 工具选择 |

## 14. 最容易混淆的四点

1. `index` 聚合并发到达的 ToolCall 参数分片，不负责聚合 SSE 文本行。
2. JSON Schema 校验发生在 Handler 执行前，不是工具函数执行后的检查。
3. Tool Handler 调用领域 Reader，不直接持有 SQL。
4. ToolResult 回填为 `role=tool` 消息，不是 `user_message`，也不是新的上游 SSE。

## 重新生成

从 `agent-tool-calling-flow.json` 重新生成 SVG 和 PNG：

```powershell
python C:\Users\李晓伟\.agents\skills\fireworks-tech-graph\scripts\generate-from-template.py `
  agent `
  .\docs\architecture\agent-tool-calling-flow.svg `
  --input .\docs\architecture\agent-tool-calling-flow.json

node .\scripts\exportAgentArchitecturePng.mjs `
  .\docs\architecture\agent-tool-calling-flow.svg `
  .\docs\architecture\agent-tool-calling-flow.png
```
