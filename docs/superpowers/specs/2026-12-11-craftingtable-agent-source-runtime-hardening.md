# CraftingTable Agent Runtime 源码对齐与工具调用硬化设计

日期：2026-12-11
状态：已实现并完成源码对齐验收
关联需求：AG-16
关系：保留 [源码衍生 Runtime 与 Studio 设计](./2026-12-04-craftingtable-agent-source-runtime-design.md) 的运行时架构

## 1. 结论

本次不把 CraftingTable Agent 迁移到 Vercel AI SDK，也不替换现有
`ModelPort`、自写 ReAct 主循环、SSE 协议或 Go 持久化。

目标链路保持不变：

```text
React Agent UI
  -> CraftingTable Agent Gateway
  -> CraftingTable Agent Core
  -> CraftingTable Model Adapter / ModelPort
  -> Provider HTTP API
```

改动限定在 Agent Core 内部。CraftingTable 直接参考 Vercel AI SDK 的源码和
公开文档，把已经验证过的机制改造成适合当前自研 Runtime 的本地实现：

- 显式停止条件与停止原因。
- 每一步开始前计算可用工具和指令，相当于本地 `prepareStep`。
- Skill catalog 渐进披露。
- 标准 `loadSkill` 工具名和受限名称 Schema。
- 工具参数解析失败后的确定性修复。
- 工具调用串行执行、生命周期事件和持久化顺序。
- 单次模型错误恢复、稳定终态和可观测失败原因。

`ask_question` 继续作为阻塞式工具存在，现有问题卡片、SSE 恢复、取消和
Go ToolInvocation 映射不变。

## 2. 上游研究基线

研究快照：

- 仓库：`vercel/ai`
- commit：`79c87ff7263c3d067cadb7c569d3c21dd70bb15f`
- 本地研究副本：`C:\Users\李晓伟\AppData\Local\Temp\codex-skill-research\vercel-ai-20261211`
- 该快照中的 `ai@7.1.4`、`@ai-sdk/openai-compatible@3.0.104`
  只作为阅读版本，**不是新增依赖**。

主要参考：

| 机制 | 上游文件 / 文档 |
| --- | --- |
| 循环停止、`stoppedBy`、`prepareStep`、`activeTools` | `content/docs/03-agents/04-loop-control.mdx` |
| Agent Skills 三级披露、`loadSkill`、Skill catalog | `content/cookbook/00-guides/06-agent-skills.mdx` |
| ToolLoopAgent 配置字段 | `packages/ai/src/agent/tool-loop-agent-settings.ts` |
| 停止条件类型 | `packages/ai/src/generate-text/stop-condition.ts` |
| 步骤准备类型 | `packages/ai/src/generate-text/prepare-step.ts` |
| 动态 active tools | `packages/ai/src/generate-text/active-tools.ts` |
| 工具调用修复钩子 | `packages/ai/src/generate-text/tool-call-repair-function.ts` |
| 工具调用并发控制 | `packages/ai/src/generate-text/tool-call-concurrency.ts` |

仓库内来源记录继续以
[`third_party/vercel-ai/UPSTREAM.md`](../../../third_party/vercel-ai/UPSTREAM.md)
为准；本次不复制或重新分发上游实现。

## 3. 当前实现与目标差异

### 3.1 已经正确的部分

- `packages/agent-core/src/engine.ts` 已有自写 ReAct 主循环。
- `packages/agent-core/src/context.ts` 已把 Zod 工具 Schema 转成模型可见
  JSON Schema。
- 有 Skill 时，首轮只暴露 `skill_load` 与 `ask_question`，激活 Skill 后只暴露
  白名单工具和 `ask_question`。
- `ToolInvocation` 在工具副作用前持久化为 running。
- 工具执行默认串行，`toolCallConcurrency` 固定为 `1`。
- `ask_question` 的模型 Schema 已经压平成单一 object，没有顶层 `anyOf`。
- OpenAI-compatible 流已接受 `function.arguments: null` 分片。
- 包边界测试已禁止 Runtime 包导入或声明 `ai`、`@ai-sdk/*`。

这些行为是本计划必须保持的兼容契约。

### 3.2 需要补强的部分

1. 停止条件散落在主循环多个分支，终态和 `stoppedBy` 没有单一决策点。
2. Skill 名称和描述没有进入系统指令，模型只能猜测是否应该加载 Skill。
3. `skill_load` 名称不符合 Vercel/Agent Skills 生态的 `loadSkill` 约定。
4. `skill_load.name` 是任意非空字符串，模型可能提交不存在或禁用的名称。
5. 工具参数只做 Zod `safeParse`，参数结构错误时直接成为一次失败 Tool 调用；
   MiMo 把 boolean、array、object 写成 JSON 字符串时会白白消耗 Step。
6. 修复策略没有单次、确定性、可测试的边界，也没有防止无限修复的 Run 状态。
7. `ask_question` 已有端到端测试，但需要明确锁住“先发 `tool-start`、再阻塞等待”
   与参数修复后的同一行为。

## 4. 目标机制

### 4.1 显式步骤规划

新增纯函数 `prepareAgentStep`，在每个模型 Step 开始前计算：

- 当前 Step 索引。
- 当前可见工具名。
- 基础指令与 Skill catalog 合并后的系统指令。
- `toolChoice`。
- 当前活跃 Skill。

建议接口：

```ts
export type AgentStepPlan = {
  stepIndex: number;
  activeSkills: readonly SkillDefinition[];
  activeToolNames: readonly string[];
  instructions: string | undefined;
  toolChoice: ModelToolChoice;
};

export function prepareAgentStep(input: {
  stepIndex: number;
  baseInstructions?: string;
  toolNames: readonly string[];
  skills: readonly SkillDefinition[];
  activeSkills: readonly SkillDefinition[];
  maxActiveSkills: number;
}): AgentStepPlan;
```

规则：

- 没有已注册 Skill 时，所有已注册工具可见。
- 有 Skill 但尚未激活时，只暴露 `loadSkill` 与 `ask_question`。
- Skill 激活后，只暴露当前 Skill 白名单工具与 `ask_question`。
- 达到 `maxActiveSkills` 后不再暴露 `loadSkill`。
- 工具名去重并稳定排序，保证 Provider 请求可缓存、测试可重放。

这是对 Vercel `prepareStep + activeTools` 的本地等价改造，不引入 SDK 类型或
依赖。

### 4.2 显式停止决策

新增纯函数 `evaluateAgentStop`，在主循环每轮工具处理完成后返回唯一停止原因：

```ts
export type AgentStopReason =
  | "model-finished"
  | "max-steps"
  | "max-tool-calls"
  | "cancelled"
  | "fatal-error";

export type AgentStopDecision =
  | { stopped: false }
  | {
      stopped: true;
      reason: AgentStopReason;
      finishReason?: string;
    };
```

映射：

| 停止原因 | Run 状态 | 错误码 |
| --- | --- | --- |
| `model-finished` | `completed` | 无 |
| `max-steps` | `failed` | `RUNTIME_MAX_STEPS` |
| `max-tool-calls` | `failed` | `RUNTIME_MAX_TOOL_CALLS` |
| `cancelled` | `cancelled` | `RUNTIME_CANCELLED` |
| `fatal-error` | `failed` | 原错误码 |

Step 与 Run 仍分开持久化。显式停止原因只作为 Core 的内部决策结果存在，
不改变 `AgentEvent` SSE Schema；现有 `run-finish.data.status`、
`finishReason` 和 `error` 仍是前端契约。

`RUNTIME_NO_TERMINAL_STATE` 是主循环退出时的防御性兜底，不属于
`evaluateAgentStop` 的返回原因；正常轮次必须由上述五个原因之一收口。

### 4.3 Skill catalog 与 `loadSkill`

采用三级披露：

1. Discovery：系统指令只包含已注册且 enabled 的 Skill 名称、标题和描述。
2. Activation：模型调用 `loadSkill` 后，把完整 instructions 放入下一步上下文。
3. Execution：模型只能调用该 Skill 白名单中的工具和 `ask_question`。

系统指令格式：

```text
## Skills

Use the loadSkill tool when the user's request matches an available Skill.
Load a Skill before using tools that belong to it.

Available Skills:
- today: Today - Read tasks, events, and daily summaries.
```

没有 enabled Skill 时不注入该段，也不注册 `loadSkill`。

`loadSkill` 模型可见输入必须是注册名称枚举：

```json
{
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "enum": ["today"]
    }
  },
  "required": ["name"],
  "additionalProperties": false
}
```

执行规则：

- 名称大小写保持精确匹配。
- 重复加载同一 Skill 是幂等成功。
- 加载禁用、未注册或超出 `maxActiveSkills` 的 Skill 返回可恢复错误。
- 不把完整 Skill instructions 放入 catalog。

### 4.4 工具输入确定性修复

参考 Vercel `repairToolCall` 的“解析失败后再尝试恢复”思路，但不发起第二次
模型调用。CraftingTable 在持久化 ToolInvocation 之前执行一次纯本地修复：

```ts
export type ToolInputNormalization =
  | {
      ok: true;
      value: unknown;
      repairedPaths: readonly string[];
    }
  | {
      ok: false;
      value: unknown;
      repairedPaths: readonly string[];
      issues: readonly string[];
    };

export function normalizeToolInput(input: {
  schema: z.ZodType;
  value: unknown;
}): ToolInputNormalization;
```

允许的修复只有：

- 整个参数值是 JSON object 字符串时，解析成 object。
- object 字段或 array 元素的目标 Schema 是 boolean 时，把 `"true"` /
  `"false"` 转成 boolean。
- 目标 Schema 是 number 且字符串是有限十进制数时，转成 number。
- 目标 Schema 是 array/object 且字符串是合法 JSON 时，解析后递归修复。
- 目标 Schema 是 optional/nullable/default/effects 时，先解包内层 Schema，
  再按内层类型判断。

禁止的修复：

- 不猜字段名。
- 不把任意字符串强转成对象或数组。
- 不修改 enum、literal、正则或业务约束。
- 不丢弃未知字段后当作成功。
- 不在同一 Tool Call 上反复尝试。
- 修复后必须重新通过原 Zod Schema。

修复成功时，使用修复后的参数：

1. 持久化 `startToolInvocation.arguments`。
2. 发送 `tool-start.arguments`。
3. 执行 `executeTool`。

修复失败时保留原始参数，让现有 `executeTool` 产生
`TOOL_INVALID_ARGUMENTS`，再通过正常 `tool-error` 和 Tool Message 反馈给模型。
这样不需要新增 SSE 事件，也不会绕过持久化。

### 4.5 Ask Question 约束

`ask_question` 保持以下顺序：

```text
normalize arguments
  -> startToolInvocation
  -> emit tool-start
  -> executeTool
  -> QuestionBroker.wait
  -> finishToolInvocation
  -> emit tool-result / tool-error
```

模型仍只看到单一扁平 object，顶层不得出现 `anyOf`。MiMo 输出：

```json
{
  "allowCustom": "true",
  "options": "[{\"id\":\"work\",\"label\":\"工作相关\"}]"
}
```

应在进入 Broker 前确定性转为：

```json
{
  "allowCustom": true,
  "options": [{"id": "work", "label": "工作相关"}]
}
```

### 4.6 Tool 并发与生命周期

保持 `toolCallConcurrency = 1`：

- 同一 Step 的 Tool Call 按模型输出顺序串行执行。
- 每个 Tool Call 独立持久化 invocation、事件和结果。
- 一个 Tool 失败不会并发影响后续 Tool 的持久化顺序。
- 阻塞式 `ask_question` 继续占用当前 Run，直到回答、跳过或取消。

### 4.7 包与依赖边界

Global constraint：

- 不新增 `ai`、`@ai-sdk/*` 运行时或开发依赖。
- `packages/agent-core` 继续依赖 `@craftingtable/agent-model`。
- Gateway 继续通过 `createGatewayModelPort()` 返回 `ModelPort`。
- `packages/agent-protocol`、`agent-react` 不感知 Provider 或 Core。
- 不迁移到 `ToolLoopAgent`、`UIMessage`、`useChat` 或 `@ai-sdk/react`。

### 4.8 模型工具 Schema 兼容性守门

模型可见工具 Schema 使用保守方言，不假设任意 Provider 都能可靠解释完整
JSON Schema：

- 顶层必须是 `type: "object"`。
- 只生成 `type`、`properties`、`required`、`additionalProperties`、`items`、
  `enum`、`const` 和 `description`。
- 不接受 `anyOf` / `oneOf`。联合类型在工具边界改为扁平 object，字段关系由
  运行时 `superRefine` 校验并写入 `.describe()`。
- `ZodOptional`、`ZodDefault` 以及被 `ZodEffects` 包裹的可选字段不进入
  `required`。转换器不把默认值写入模型 Schema，默认值仍由运行时 Zod 补齐。
- 未识别的 Zod 类型必须抛出 `ModelToolSchemaError`，错误包含工具名、Schema
  路径和类型名，禁止静默降级为 `{}`。
- Agent Core 在调用 Provider 前构造模型工具列表。构造失败时以不可重试的
  `TOOL_INVALID_DEFINITION` 结束 Run，不把宿主契约错误发送给模型或映射成
  `MODEL_STREAM_FAILED`。

这条守门规则修复的是确定性 harness 缺陷：空 Schema、错误 required、未声明
的联合结构和不准确错误分类。模型是否生成正确语义仍具有概率性，不能由静态
Schema 保证；Provider 约束解码和正式评测仍是后续能力。

## 5. 文件边界

```text
packages/agent-core/src/
  builtins/skill-load.ts
  context.ts
  engine.ts
  index.ts
  loop.ts                 # 新增：Step plan 与 stop decision
  loop.test.ts            # 新增
  skills.ts               # 新增：Skill catalog
  skills.test.ts          # 新增
  tool-input.ts           # 新增：确定性输入修复
  tool-input.test.ts      # 新增
  core.test.ts

packages/agent-skills/src/
  types.ts
  registry.ts
  skills.test.ts

apps/agent-gateway/src/
  tools/askQuestion.test.ts
  runtime/sourceAligned.test.ts
  runtime/realMiMo.test.ts
  server.test.ts

tests/unit/sdk/package-boundaries.test.ts
docs/requirements.md
```

## 6. 兼容契约

- `AgentEvent` 类型与顺序不新增必需字段。
- `AgentRunStore` 方法签名不变。
- `ModelPort.stream()` 与 `ModelEvent` 不变。
- `ToolDefinition`、`ToolRegistry`、`executeTool()` 签名不变。
- Go 表结构不新增迁移。
- `ask_question` 阻塞、取消、跳过、回答、刷新恢复不回归。
- SSE replay、客户端断开不取消 Run、显式 AbortSignal 取消 Run 不回归。
- 历史 `skill_load` 配置在迁移期视为保留名，不能成为可调用 Skill Tool。

## 7. 非目标

- 不替换自写主循环。
- 不替换自写 OpenAI-compatible Provider。
- 不引入 Vercel Agent UI 协议。
- 不实现 `WorkflowAgent`、`HarnessAgent`、MCP、Subagent 或 Handoff。
- 不实现第二次模型调用式 `repairToolCall`。
- 不改 `ask_question` 的 UI 设计。
- 不修改已应用数据库迁移。
- 不删除 `packages/agent-model`。

## 8. 验收标准

- 包边界测试确认全部 manifest 和源码均不依赖 `ai`、`@ai-sdk/*`。
- 首轮 Skill 场景系统指令包含 catalog，模型只看到 `loadSkill` 与
  `ask_question`。
- `loadSkill` Schema 的 `name.enum` 与 enabled Skill 名称一致。
- 激活 Skill 后下一步只看到白名单工具与 `ask_question`。
- `maxActiveSkills` 上限、重复加载和禁用 Skill 行为有单元测试。
- MiMo 风格的字符串 boolean、字符串 array 和字符串 JSON object 可单次修复。
- 修复后的参数原样出现在持久化 invocation 和 `tool-start` 中。
- 无法修复的参数仍产生正常 `TOOL_INVALID_ARGUMENTS` 反馈。
- `ask_question` 在任何等待前已经发出 `tool-start`。
- 回答、跳过、取消、客户端断开重连均可完成或取消 Run。
- 真实 MiMo 环境测试至少生成一个合法 `ask_question` Tool Call。
- `pnpm typecheck`、`pnpm test`、`pnpm test:gateway`、`pnpm test:go`、
  `go build ./...`、`go vet ./...`、`pnpm test:e2e` 全部通过。

## 9. 风险与控制

| 风险 | 控制 |
| --- | --- |
| 通用类型强转误改业务字段 | 只按 Zod 内层 Schema 修复，修复后必须重新 safeParse |
| Skill 重命名破坏旧配置 | 旧 `skill_load` 继续作为保留名拒绝，文档和测试同步迁移 |
| 系统提示变长 | catalog 只放名称、标题和描述，完整 instructions 延迟到激活 |
| 循环重构引入事件顺序回归 | 纯函数先行，`core.test.ts` 锁 SSE 事件顺序和 Store 调用顺序 |
| 真实模型不稳定 | 真实 MiMo 测试作为显式 gated eval，不进入默认 CI 判定 |
| 无意引入 AI SDK | 现有 package boundary test 继续作为硬门禁 |
