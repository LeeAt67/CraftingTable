# CraftingTable Agent 与 Vercel AI SDK Runtime 对齐设计

日期：2026-12-11
状态：待实现
关联需求：AG-16
取代：`2026-12-04-craftingtable-agent-source-runtime-design.md` 中关于生产主循环的运行时选型

## 1. 结论

CraftingTable 的 Agent 主循环直接使用 Vercel AI SDK 7：

```text
React Agent UI
  -> CraftingTable Agent Gateway
  -> Vercel AI SDK ToolLoopAgent
  -> @ai-sdk/openai-compatible
  -> Provider HTTP API
```

保留 CraftingTable 已有产品边界：

- Go 继续是 Session、Message、Run、Step、ToolInvocation 的唯一持久化事实源。
- Gateway 继续拥有 RunManager、QuestionBroker、SSE Journal 和 Go Store Adapter。
- 前端继续消费 CraftingTable `AgentEvent` SSE，不迁移到 Vercel `UIMessage`。
- `ask_question` 的阻塞、取消、刷新恢复和持久化契约保持不变。

替换的仅是 runtime-owned 逻辑：

- 自写 ReAct 主循环由 `ToolLoopAgent` 替换。
- 自写 OpenAI-compatible Provider 由 `@ai-sdk/openai-compatible` 替换。
- 自写 Zod 到 JSON Schema 转换由 AI SDK `tool()` 替换。
- `skill_load` 由标准 `loadSkill` 替换。
- 静态 Skill 工具暴露由 `prepareStep + activeTools` 替换。
- 无工具调用修复由 AI SDK `repairToolCall` 加 CraftingTable 兼容归一化替换。

## 2. 上游基线

本次固定以下版本，不跟随上游 `main`：

| 包 | 版本 |
| --- | ---: |
| `ai` | `7.1.4` |
| `@ai-sdk/openai-compatible` | `3.0.104` |

设计与实现依据：

- Vercel `ToolLoopAgent`：<https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent>
- Loop Control：<https://ai-sdk.dev/docs/agents/loop-control>
- Tools and Tool Calling：<https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling>
- Agent Skills Cookbook：<https://ai-sdk.dev/cookbook/guides/agent-skills>
- Agent Skills Specification：<https://agentskills.io/specification>

## 3. 范围与非目标

### 3.1 本次范围

- 将生产 Agent 主循环迁移到 `ToolLoopAgent`。
- 使用 AI SDK `stream()` 结果流，并桥接为现有 `AgentEvent`。
- 将现有 `ToolRegistry` 包装为 AI SDK ToolSet。
- 将 `skill_load` 迁移为标准 `loadSkill`。
- 在系统提示中注入 Skill catalog。
- 使用 `prepareStep.activeTools` 控制每一步的模型可见工具。
- 使用 `repairToolCall` 和确定性输入归一化处理工具参数错误。
- 保留 `ask_question`、SSE replay、取消、重试和 Go 持久化。
- 删除生产路径中的自写 ReAct loop 与自写 Provider 调用。

### 3.2 非目标

- 不迁移前端到 `useChat`、`UIMessage` 或 `@ai-sdk/react`。
- 不改变 Session、Run、Step、ToolInvocation 的 Go 表结构。
- 不改变现有 `AgentEvent` 事件类型和 React UI。
- 不在本次引入 MCP、Subagent、Handoff、Multi-Agent、工具审批 UI 或沙箱。
- 不在本次引入 `toolSearch`；当前工具数量仍适合 `activeTools`。
- 不删除历史 `agent-model` 包，除非后续确认没有外部消费者。
- 不承诺跨进程恢复执行中的 Run。

## 4. 目标架构

### 4.1 包依赖

```text
@craftingtable/agent-protocol
  <- @craftingtable/agent-core
  <- @craftingtable/agent-gateway

@craftingtable/agent-tools
@craftingtable/agent-skills
  <- @craftingtable/agent-core

ai
  <- @craftingtable/agent-core
  <- @craftingtable/agent-gateway

@ai-sdk/openai-compatible
  <- @craftingtable/agent-gateway

@craftingtable/agent-react
  X- @craftingtable/agent-core
  X- ai
  X- @ai-sdk/openai-compatible
```

约束：

- `agent-protocol`、`agent-tools`、`agent-skills` 和 `agent-react` 不依赖 `ai`。
- 只有 `agent-core` 和 Gateway 可以依赖 `ai`。
- 只有 Gateway 可以依赖 `@ai-sdk/openai-compatible`。
- 浏览器包不依赖 Node API、Provider API Key 或 Tool Handler。

### 4.2 Run 生命周期

每个 Run 创建一个独立 `ToolLoopAgent` 实例：

```ts
const agent = new ToolLoopAgent({
  model,
  instructions: buildInstructions(baseInstructions, skillCatalog),
  tools: createRunTools(runContext),
  stopWhen: [isStepCount(policies.maxSteps), stopForRuntimeTerminal],
  activeTools: initialActiveTools,
  toolCallConcurrency: 1,
  maxRetries: policies.modelRetries,
  repairToolCall,
  prepareStep,
});
```

Run 内状态不得跨 Run 复用：

- active Skill 集合。
- tool-call 计数。
- invocation ID 映射。
- 已修复 tool-call 集合。
- 当前 Step ID。
- 致命运行错误。

### 4.3 事件桥

AI SDK 的 `agent.stream()` 返回 `StreamTextResult`。生产路径消费
`result.stream`，不把 AI SDK stream chunk 直接暴露给前端。

桥接规则：

| AI SDK 事件 / 回调 | CraftingTable 事件 |
| --- | --- |
| runtime start | `run-start` |
| `onStepStart` / `start-step` | `step-start` |
| `text-start` | `text-start` |
| `text-delta` | `text-delta` |
| `text-end` | `text-end` |
| `reasoning-start` | `reasoning-start` |
| `reasoning-delta` | `reasoning-delta` |
| `reasoning-end` | `reasoning-end` |
| Tool adapter start | `tool-start` |
| Tool adapter success | `tool-result` |
| Tool adapter failure | `tool-error` |
| `onStepEnd` / `finish-step` | `step-finish` 或 `step-error` |
| usage aggregation | `usage` |
| `finish` / `onEnd` | `run-finish` |

工具执行可能阻塞在 `ask_question`，因此工具生命周期事件不能等待下一个
AI SDK stream chunk 才发出。实现使用一个 Run 级事件队列：

- 工具适配器在持久化 invocation 后立即入队 `tool-start`。
- 工具完成后立即入队 `tool-result` 或 `tool-error`。
- Builder 异步消费 `result.stream`，并将 stream part 入同一队列。
- Gateway 只消费该队列产生的 `AgentEvent`。

## 5. Provider

Gateway 使用标准 provider factory：

```ts
const provider = createOpenAICompatible({
  name: "craftingtable",
  baseURL: config.agentBaseURL,
  apiKey: config.agentAPIKey,
});

const model = provider.chatModel(config.agentModel);
```

配置仍从以下环境变量读取：

- `CRAFTINGTABLE_AGENT_BASE_URL`
- `CRAFTINGTABLE_AGENT_API_KEY`
- `CRAFTINGTABLE_AGENT_MODEL`

API Key 不得进入浏览器 bundle、URL、RunJournal 或错误详情。

## 6. Tool Adapter

### 6.1 Tool 包装

当前 `ToolDefinition` 保持不变。AI SDK adapter 负责：

- 将 `inputSchema` 原样交给 AI SDK。
- 将 SDK `toolCallId` 映射为 CraftingTable `providerCallId`。
- 生成并稳定复用 `invocationId`。
- 在副作用前调用 `startToolInvocation`。
- 复用 `executeTool()` 的权限、校验、超时、截断和取消语义。
- 在返回模型前调用 `finishToolInvocation`。
- 将成功和失败都转换为模型可继续处理的结构化 Tool Result。

建议的 Tool Context：

```ts
type RunToolContext = {
  runId: string;
  sessionId: string;
  stepId: string;
  invocationId: string;
  providerCallId: string;
  permissions: readonly string[];
};
```

### 6.2 失败分类

| 失败 | 模型可继续 | Run 终态 |
| --- | --- | --- |
| `TOOL_INVALID_ARGUMENTS` | 是 | 不立刻失败 |
| `TOOL_NOT_FOUND` | 是 | 不立刻失败 |
| `TOOL_TIMEOUT` | 是 | 不立刻失败 |
| `TOOL_EXECUTION_FAILED` | 是 | 不立刻失败 |
| `TOOL_CANCELLED` | 否 | `cancelled` |
| `TOOL_PERMISSION_DENIED` | 否 | `failed` |
| persistence failure | 否 | `failed` |

可恢复错误作为 Tool Result 返回模型。不可恢复错误记录
`runtimeTerminalError`，由 stop condition 在当前 Step 完成后终止 Run。

## 7. Skills

### 7.1 Progressive Disclosure

采用 Agent Skills 的三级披露：

1. 启动时只把已启用 Skill 的 `name`、`title`、`description` 注入系统指令。
2. 模型调用 `loadSkill` 后，把完整 `instructions` 和允许工具注入下一步。
3. Skill 的资源继续通过其允许工具按需访问。

### 7.2 Skill Catalog

系统指令增加：

```text
## Skills

Use the loadSkill tool when a task matches an available Skill.

Available Skills:
- today: Today
  Read tasks, events, and daily summaries.
```

没有已启用 Skill 时不注入该段，也不注册 `loadSkill`。

### 7.3 loadSkill

工具名从 `skill_load` 改为 `loadSkill`。

输入 Schema 使用注册表实际名称的枚举：

```ts
z.object({
  name: z.enum(skillNames),
});
```

返回：

```ts
{
  ok: true,
  skillName: string,
  skillVersion: string,
  instructions: string,
  allowedTools: string[],
}
```

规则：

- 同一 Run 重复加载同一 Skill 是幂等的。
- 新 Skill 使 active Skill 数超过 `maxActiveSkills` 时返回可恢复错误。
- `maxActiveSkills = 0` 表示关闭 Skill，所有已注册工具按无 Skill 模式暴露。
- Skill 的完整 instructions 只在激活后进入系统指令。

### 7.4 prepareStep

`prepareStep` 每次返回当前步骤的 `activeTools` 和完整 instructions：

```ts
{
  instructions: buildInstructions(baseInstructions, skillCatalog, activeSkills),
  activeTools:
    activeSkills.length === 0
      ? ["loadSkill", "ask_question"]
      : ["ask_question", ...uniqueAllowedTools],
}
```

达到 `maxActiveSkills` 后不再暴露 `loadSkill`。

## 8. 工具调用正确性

### 8.1 ask_question Schema

`ask_question` 模型可见 Schema 保持单一扁平 object：

- 顶层不使用 `z.discriminatedUnion()`。
- 顶层不使用 `anyOf`。
- `type` 使用 enum。
- `allowCustom` 是 boolean。
- `options` 是 object array。
- `minSelections` 和 `maxSelections` 是 number。

文本问题允许携带无害的 `options` 等字段，执行前由 CraftingTable 归一化，
不再依赖顶层 `z.preprocess()` 改变模型 Schema。

### 8.2 repairToolCall

修复策略按以下顺序执行：

1. 未知工具名不修复，直接返回 `null`。
2. 已修复过的同一 `toolCallId` 不再次修复。
3. 对已知工具执行确定性 JSON 字符串归一化：
   - JSON object 字符串转 object。
   - JSON array 字符串转 array。
   - `"true"` / `"false"` 仅在目标字段已知为 boolean 时转换。
4. 用 Tool 的 Zod Schema 重新校验。
5. 修复成功时返回新的 Tool Call；失败时返回 `null`，让 AI SDK把错误反馈给模型。

首版不做额外的“强模型修复调用”，避免在一次用户 Run 中隐式调用第二次模型。

### 8.3 错误可观测性

最终错误 details 至少包含：

```ts
{
  toolName: "ask_question",
  toolCallId: "call-1",
  schema: "ask_question.object.v1",
  repairAttempted: true,
  failurePath: "allowCustom",
}
```

不得包含 API Key、Authorization Header 或完整 Prompt。

## 9. Stop 与终态

`stopWhen` 至少包含：

- `isStepCount(policies.maxSteps)`。
- Runtime fatal error 已记录。
- Tool-call 总数达到 `maxToolCalls` 后的下一安全停止点。

终态映射：

| 条件 | 状态 | 错误码 |
| --- | --- | --- |
| 模型自然结束 | `completed` | 无 |
| `isStepCount` 触发 | `failed` | `RUNTIME_MAX_STEPS` |
| Tool 数预算触发 | `failed` | `RUNTIME_MAX_TOOL_CALLS` |
| AbortSignal | `cancelled` | `RUNTIME_CANCELLED` |
| 权限拒绝 | `failed` | `TOOL_PERMISSION_DENIED` |
| 持久化失败 | `failed` | `PERSISTENCE_*` |
| Stream 无确定终点 | `failed` | `RUNTIME_NO_TERMINAL_STATE` |

## 10. 持久化顺序

每个工具调用必须遵守：

```text
startToolInvocation
  -> tool-start event
  -> execute side effect
  -> finishToolInvocation
  -> tool-result / tool-error event
```

Step 顺序：

```text
startStep
  -> step-start
  -> model and tools
  -> finishStep
  -> step-finish / step-error
```

Run 终态必须只写一次。Gateway 的 `AgentStoreRunAdapter` 继续负责：

- 复用 Run 创建时的 initial Model Step。
- 映射 runtime Step ID 到 Go Step ID。
- 映射 Tool Invocation 到 Go Tool Step ID。
- 保证 SSE 中 invocation ID 与 Session Detail 一致。

## 11. 切回与删除

迁移期允许一个开关：

```text
AGENT_RUNTIME=builtin
AGENT_RUNTIME=vercel
```

默认值为 `vercel`。`builtin` 只作一个迁移周期的回归对照，不扩展新功能。

满足以下条件后删除 `builtin` 生产路径：

- TypeScript、Vitest、Go、Production Build 全部通过。
- Agent Playwright 通过。
- 真实 MiMo `ask_question` smoke eval 通过。
- SSE replay、取消、刷新恢复通过。
- 一个完整工作日内没有 runtime regression。

## 12. 验收

必须覆盖：

- 无工具文本流。
- 单工具与多工具 Step。
- Tool 持久化发生在副作用前。
- Skill catalog、首次加载、下一步 activeTools、重复加载和上限。
- `ask_question` 阻塞工具在 question card 出现前已发出 `tool-start`。
- 文本、单选、多选、自定义答案、跳过、取消、刷新恢复。
- invalid tool input 自动修复与失败反馈。
- MiMo 真实输出不再把 boolean 和 array 编码为字符串。
- SSE replay 与客户端断开后 Run 继续。
- React UI、Go 持久化和 Session Detail 无回归。
