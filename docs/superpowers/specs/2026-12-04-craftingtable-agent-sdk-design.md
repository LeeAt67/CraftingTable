# CraftingTable Agent SDK 与 npm 拆包设计

日期：2026-12-04
状态：设计基线已确认，待实施计划
关联需求：AG-02、AG-10

## 1. 结论

CraftingTable 不再扩展一套与 Vercel AI SDK 平行的 Agent Runtime。

新的职责边界是：

> Vercel AI SDK 负责通用的模型、工具循环和流式消息能力；CraftingTable Agent SDK 负责 Skill 策略、业务工具治理、持久化端口和产品协议。

首版发布三个 npm 包：

- `@craftingtable/agent-protocol`
- `@craftingtable/agent`
- `@craftingtable/agent-react`

CraftingTable 自己的 Agent Gateway 保持私有，不发布 npm。

## 2. 目标

1. 直接使用 Vercel AI SDK 承担模型接入、Tool Calling、多 Step 循环和 UI Message Stream。
2. 把 CraftingTable 真正独有的 Skill、权限、审计和恢复语义做成可复用 SDK。
3. 让协议包可以同时被服务端和浏览器使用。
4. 让主包保持轻量，不绑定具体模型供应商、数据库驱动或 React。
5. 允许 CraftingTable 先通过 workspace 依赖使用，接口稳定后再发布 npm。

## 3. 非目标

- 不复制 Vercel AI SDK 的 Provider、Tool Loop 或 UI Stream 实现。
- 不在首版实现 MCP Client、Market、Subagent、Handoff 或 Multi-Agent。
- 不把模型 API Key 或工具执行放入浏览器。
- 不把 SQLite、PostgreSQL、OpenAI、Anthropic 等具体实现打进主包。
- 不在首版拆出大量只有一个使用方的微包。

## 4. 职责对齐

| 能力 | Vercel AI SDK | CraftingTable Agent SDK | CraftingTable Gateway |
| --- | --- | --- | --- |
| 模型供应商 | Provider 包 | 只接受模型实例 | 读取配置并创建模型 |
| Agent 循环 | `ToolLoopAgent` | 注入 Skill 策略、业务上下文和审计 | 创建 Run |
| Tool Calling | tool、Schema、执行循环 | 权限包装、Run 白名单、审计 | 注册业务工具 |
| 消息流 | `createAgentUIStream`、`createAgentUIStreamResponse` | 增加持久化元数据和产品事件 | 认证、SSE、心跳 |
| React 接入 | `@ai-sdk/react` | 薄封装和工具状态恢复 | 页面业务状态 |
| Skill | 不提供 | 静态定义、版本、工具白名单 | 注册具体 Skill |
| 持久化 | 不提供 | Store 端口和事件语义 | 适配 Go 数据服务 |
| 鉴权与租户 | 不提供 | 业务上下文接口 | 用户、工作区、权限 |

原则：AI SDK 已有职责直接使用；SDK 不负责且 CraftingTable 必须掌握的职责才进入自研包。

### 4.1 Pi Agent 对照结论

Pi Agent 不作为运行时底座，也不与 Vercel AI SDK 同时承担 Tool Loop。它作为框架分层和 Host 设计的只读参考。

参考的 Pi Agent 结构：

| Pi 层 | 主要职责 | 对本项目的启发 |
| --- | --- | --- |
| `pi-ai` | 模型消息与 Provider 适配 | 继续交给 Vercel AI SDK |
| `pi-agent-core` | 消息状态、工具调度和 Agent Loop | 继续交给 Vercel AI SDK |
| `pi-coding-agent` | Session、Skills、资源、扩展和系统提示 | 对应我们的 Host 层 |
| `pi-tui` | 具体交互界面 | 对应我们的 React 和 Gateway |

吸收以下设计：

1. 通用 Runtime 不认识具体业务 Skill、数据库或页面。
2. Skill 发现、渐进披露和资源策略属于 Host，不属于 Agent Loop。
3. Session 生命周期与单次 Run 循环分离。
4. 工具执行策略、审批和审计通过 Host 端口接入。
5. 不假设 Harness 自带安全沙箱，权限由部署环境和 Host 明确提供。

不吸收以下内容：

- Pi 的终端 Coding Agent 产品行为
- 文件编辑、Bash 和 TUI
- Session 树分支、自动压缩和复杂扩展系统
- 把 Pi Core 与 AI SDK 同时作为运行时

结论：运行原语对齐 Vercel AI SDK，框架分层学习 Pi Agent，业务 Host 由 CraftingTable 自己实现。

AI SDK 7 同时提供实验性的 `HarnessAgent` 与 Harness Skills，但它们面向 Claude Code、Codex、Pi 等外部 Harness Adapter。CraftingTable 首版使用稳定的 `ToolLoopAgent` 驱动自己的业务工具，不引入外部 Coding Harness。

## 5. 包拓扑

```text
packages/
  agent-protocol/
    package.json
    src/index.ts

  agent/
    package.json
    src/index.ts
    src/runtime/
      index.ts
      aiSdk.ts
      run.ts
    src/host/
      index.ts
      skill.ts
      policy.ts
      audit.ts
    src/store/
      index.ts
      types.ts
    src/tools/
      index.ts
      wrapper.ts

  agent-react/
    package.json
    src/index.ts
    src/useAgentRun.ts
    src/toolParts.ts

apps/
  agent-gateway/
    package.json
    src/main.ts
    src/tools/
    src/store/
```

后续只有在出现独立使用方时再拆：

- `@craftingtable/agent-sqlite`
- `@craftingtable/agent-postgres`
- `@craftingtable/agent-testkit`

## 6. 依赖方向

```text
@craftingtable/agent-protocol
          ↑
          ├── @craftingtable/agent
          ├── @craftingtable/agent-react
          └── storage adapters

agent-gateway
  ├── @craftingtable/agent
  ├── @craftingtable/agent-protocol
  └── concrete store adapter
```

约束：

- `agent-protocol` 不能依赖 Node.js 或 AI SDK。
- `agent` 可以依赖 `agent-protocol` 和 `ai`。
- `agent-react` 只能依赖 `agent-protocol`，不能导入服务端 `agent`。
- 存储适配器不能反向依赖 Gateway。
- 业务工具保留在 Gateway 或业务包中，不进入公共 SDK。
- `runtime` 不导入具体 `host` 实现，Host 通过准备步骤、工具包装器和 Store 端口注入策略。
- Gateway 负责组合 `runtime`、`host` 和具体 Adapter，不能把业务权限藏在 Runtime 内部。

## 7. `@craftingtable/agent-protocol`

### 7.1 职责

- Message、Part、Run、Step、Tool Invocation 类型
- Zod Schema
- SSE 帧和 UI Message 扩展
- 工具状态、错误码和截断语义
- 协议版本
- 浏览器安全的序列化辅助函数

### 7.2 不负责

- 模型请求
- Tool Handler
- 数据库
- 文件系统
- 认证
- React

### 7.3 依赖

```json
{
  "peerDependencies": {
    "zod": "^3.25.0"
  }
}
```

该包必须保持 ESM、`sideEffects: false`、浏览器安全。

## 8. `@craftingtable/agent`

### 8.1 职责

- `createAgent`
- `defineSkill`
- `defineBusinessTool`
- Run 级工具白名单
- Skill 加载和下一步工具暴露
- 工具调用前后的权限与审计钩子
- Run 生命周期、中止和恢复端口
- Agent Store 接口
- 把 AI SDK Step 结果映射为持久化事件

### 8.2 内部边界

`runtime/`：

- 包装 AI SDK `ToolLoopAgent` 的模型与多 Step 能力
- 管理单次 Run 的启动、取消和结束
- 调用 Host 提供的准备步骤和工具包装器
- 把 AI SDK 生命周期事件转换为持久化事件
- 不直接读取数据库、不识别 Today 等业务工具

`host/`：

- Skill Registry 和渐进披露
- Run 级工具白名单
- 业务上下文和工具权限
- 工具调用审计
- Store 端口的业务装配
- 不实现另一套模型循环

依赖方向是 `host` 依赖 `runtime` 暴露的端口，`runtime` 不反向导入 `host`。Gateway 负责最终组装。

### 8.3 不负责

- 自写 OpenAI-compatible HTTP Provider
- 自写 SSE Tool Call 增量解析
- 自写模型多 Step 循环
- 数据库驱动
- HTTP 路由
- 用户认证
- 具体业务工具

### 8.4 依赖

```json
{
  "dependencies": {
    "@craftingtable/agent-protocol": "workspace:*"
  },
  "peerDependencies": {
    "ai": "^7.1.0",
    "zod": "^3.25.76"
  }
}
```

AI SDK 版本在 2026-12-04 锁定为：

| 包 | 版本 |
| --- | --- |
| `ai` | `7.1.0` |
| `@ai-sdk/openai-compatible` | `3.0.99` |
| `@ai-sdk/react` | `4.0.195` |

实施时通过 lockfile 固定精确版本。AI SDK 7 要求 Node.js 22 以上，CraftingTable 当前要求 Node.js 24，满足运行条件。

### 8.5 核心对象

```ts
type SkillDefinition = {
  name: string
  version: string
  instructions: string
  tools: string[]
}

type AgentRuntimeOptions<Context> = {
  model: unknown
  tools: ToolSet
  skills: SkillDefinition[]
  store: AgentStore
  context: Context
  maxSteps: number
}
```

实际类型直接复用 AI SDK 的模型和 Tool 类型，不复制一套等价类型。

## 9. `@craftingtable/agent-react`

### 9.1 职责

- 订阅 Agent Gateway 的 SSE
- 使用协议包解析事件
- 合并实时工具状态和历史工具状态
- 提供 `useAgentRun`
- 为工具卡片提供无样式状态模型

### 9.2 不负责

- 模型请求
- Tool 执行
- 数据库
- CraftingTable 的 Zustand 业务 Store
- 具体页面样式

### 9.3 依赖

```json
{
  "dependencies": {
    "@craftingtable/agent-protocol": "workspace:*"
  },
  "peerDependencies": {
    "@ai-sdk/react": "^4.0.195",
    "react": "^19.0.0"
  }
}
```

## 10. Runtime 流程

```text
Gateway 创建 Run
  -> 初始化空 Run 工具白名单
  -> 调用 AI SDK ToolLoopAgent
  -> 首轮仅暴露 skill_load
  -> 模型调用 skill_load
  -> SDK 返回 Skill 指令和工具集合
  -> Runtime 在下一步准备阶段更新可见工具
  -> AI SDK 执行被允许的工具
  -> 业务 Tool Wrapper 写入审计事件
  -> AI SDK 继续下一步
  -> Runtime 持久化 Step 和 UI 事件
  -> Gateway 通过 SSE 推送
```

Skill 激活只存在当前 Run 内。新 Run 不恢复旧 Run 的工具白名单。

## 11. 工具执行与审计

业务工具必须经过统一包装：

```text
参数校验
  -> 用户/工作区鉴权
  -> Skill 白名单检查
  -> beforeToolCall 审计
  -> AI SDK tool.execute
  -> afterToolCall 审计
  -> 结果截断
  -> protocol event
```

拒绝执行不是模型错误，而是稳定的 Tool Error：

- `TOOL_NOT_FOUND`：当前 Run 未暴露该工具。
- `SKILL_NOT_FOUND`：Skill 不存在。
- `PERMISSION_DENIED`：业务上下文不允许。
- `TOOL_TIMEOUT`：工具超时。
- `TOOL_RESULT_TRUNCATED`：结果被截断。

## 12. 持久化端口

主包只定义端口，不提供具体数据库实现：

```ts
type AgentStore = {
  createRun(input: CreateRunInput): Promise<RunRecord>
  completeRun(input: CompleteRunInput): Promise<void>
  appendStep(input: AppendStepInput): Promise<void>
  startToolInvocation(input: StartToolInvocationInput): Promise<void>
  completeToolInvocation(input: CompleteToolInvocationInput): Promise<void>
  getSession(input: GetSessionInput): Promise<SessionDetail>
}
```

CraftingTable 首版继续让 Go 数据服务作为事实源。`agent-gateway` 实现一个 HTTP Store Adapter，把上述操作映射到 Go 内部持久化接口。Gateway 不能直接绕过 Go 读写 Agent 表或业务表。

## 13. 协议与事件

协议包在 AI SDK UI Message Stream 之上增加以下产品语义：

- `runId`
- `stepId`
- 持久化工具调用 ID
- Skill 名称和版本
- 工具参数和结果摘要
- 失败、截断和中断状态
- 可重放版本号

首版事件至少包括：

- `run-start`
- `step-start`
- `text-start`
- `text-delta`
- `reasoning-start`
- `reasoning-delta`
- `tool-start`
- `tool-result`
- `step-finish`
- `run-finish`
- `error`

未知事件必须被客户端忽略，不能导致整个流解析失败。

## 14. CraftingTable Gateway

Gateway 是 TypeScript 服务，不发布 npm：

- 读取模型、AI SDK Provider 和数据库配置
- 从 Go 服务获取用户和工作区上下文
- 注册 Today 等业务工具
- 创建和取消 Run
- 持久化 Step 和 Tool Invocation
- 输出 SSE
- 记录日志和指标

Go 继续负责：

- Session、Message 和业务数据
- 业务工具真实操作
- 持久化事实
- 认证授权数据

## 15. 发布策略

- monorepo 内使用 `workspace:*`
- 使用 Changesets 管理版本
- 首版统一 `0.x`
- 三个公开包保持 lockstep 版本
- ESM 优先
- `sideEffects: false`
- `ai`、`zod`、React 使用 peerDependencies
- Provider、数据库驱动和业务工具不进入主包
- Gateway 设置 `"private": true`

建议首发顺序：

1. `@craftingtable/agent-protocol`
2. `@craftingtable/agent`
3. `@craftingtable/agent-react`

## 16. 失败与恢复

| 场景 | 行为 |
| --- | --- |
| 未知 Skill | 返回 `SKILL_NOT_FOUND`，不激活能力 |
| 未加载工具 | 返回 `TOOL_NOT_FOUND`，不执行 Handler |
| 工具超时 | 记录失败 Invocation，模型可继续修正 |
| 结果过大 | 截断并记录 `encodedBytes` |
| SSE 断开 | 不结束 Run，客户端通过 Session Detail 恢复 |
| Gateway 重启 | 从持久化 Run/Step 恢复；进行中 Run 标记 interrupted |
| 权限变化 | 下一次 Tool Call 重新检查，不使用旧授权快照 |

## 17. 测试

### 协议

- Zod 正反向用例
- 未知事件兼容
- 浏览器环境无 Node API

### SDK

- Skill 首轮只暴露 `skill_load`
- 加载 Skill 后下一步只暴露白名单工具
- 未加载工具不执行 Handler
- Run 之间不泄漏 Skill 状态
- Tool Before/After 审计成对出现
- AI SDK 失败、中止和截断语义正确映射

### Gateway

- 用户和工作区上下文不可伪造
- Go HTTP Store Adapter 的幂等性
- SSE 重连和历史恢复
- 模型服务错误不泄漏 API Key

### React

- 实时工具事件与历史 Invocation 按 ID 合并
- 失败和中断状态展示
- 页面刷新后工具记录不丢失

### 包质量

- 主包不打包 Provider、React 和数据库驱动
- 协议包保持浏览器安全
- 依赖大小和导出面在 CI 中检查

## 18. 验收标准

1. 模型供应商、Tool Calling 和多 Step 循环直接由 AI SDK 提供。
2. 我们不再维护自写 Provider 和自写 Tool Loop 作为长期主路径。
3. Skill、工具白名单、审计和持久化语义可以独立测试。
4. `agent-protocol` 可同时被浏览器和 Gateway 使用。
5. `agent` 主包不依赖具体供应商、数据库和 React。
6. CraftingTable 现有 Session、今日任务和文档功能不回归。
7. Go 测试、前端类型检查、单测和构建全部通过。

## 19. 实施顺序

1. 冻结现有未提交 Go 内嵌原型，不继续扩展。
2. 建立三个 workspace 包和依赖边界。
3. 从现有代码抽取纯协议类型与 Schema。
4. 建立最小 Agent Gateway 和 fake model 集成测试。
5. 接入 `@ai-sdk/openai-compatible`、`ToolLoopAgent` 和 `createAgentUIStreamResponse`。
6. 实现 Skill 白名单、工具审计和 Go Store Adapter。
7. 接入 React 工具卡片和历史恢复。
8. 按验收标准验证后再发布 npm。

## 20. 待实施计划确认

本设计只确定包边界和职责，不改变现有运行代码。进入实现前还需要单独产出实施计划，明确：

- Gateway 与 Go 内部 API 的接口
- 数据表是否需要迁移
- 旧 Go Agent Runtime 的退场顺序
- npm 包的 CI、发布权限和版本策略
