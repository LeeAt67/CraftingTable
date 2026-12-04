# CraftingTable Agent SDK Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用 Vercel AI SDK 7 替换 CraftingTable 自写的 Provider、Tool Loop 和 UI Stream 协议，交付三个可发布 npm 包和一个私有 Agent Gateway。

**Architecture:** AI SDK 的 `ToolLoopAgent` 负责模型、工具调用和多 Step 循环；CraftingTable Agent SDK 只负责 Skill 策略、Run 级工具白名单、权限、审计、持久化端口和产品协议。Node Gateway 组合模型、SDK、业务工具与 Go HTTP Store Adapter；Go 继续作为 Session、Run、Step、Tool Invocation 和业务数据的事实源。

**Tech Stack:** TypeScript 5.9、React 19、Vite 7、Vitest 3、Playwright、Zod 3.25、Vercel AI SDK 7.1.0、Node HTTP、Go 1.24、SQLite。

**Spec:** `docs/superpowers/specs/2026-12-04-craftingtable-agent-sdk-design.md`

## Global Constraints

- 精确版本：`ai@7.1.0`、`@ai-sdk/openai-compatible@3.0.99`、`@ai-sdk/react@4.0.195`。
- 根项目要求 Node.js 24；AI SDK 7 的最低 Node.js 22 不降低项目声明。
- 三个公开包保持 `0.1.0` lockstep 版本，使用 ESM 和 `sideEffects: false`。
- `@craftingtable/agent-protocol` 不得依赖 `ai`、React、Node.js 内置模块或数据库驱动。
- `@craftingtable/agent` 可依赖协议包、`ai` 和 `zod`，不得依赖 Provider、React、Gateway 或数据库驱动。
- `@craftingtable/agent-react` 可 peer 依赖 `ai`、`@ai-sdk/react` 和 React，但不得导入服务端 `@craftingtable/agent`。
- `apps/agent-gateway` 必须设置 `"private": true`。
- 每个 `ToolLoopAgent` 实例只服务一个 Run；新 Run 不继承旧 Run 的 Skill 或工具白名单。
- 首轮只暴露 `skill_load`；Skill 激活后只增加该 Skill 声明的工具。
- Go 是 Session、Message、Part、Run、Step 和 Tool Invocation 的唯一持久化事实源。
- Gateway 不直接读取 SQLite、Agent 表或业务表。
- 浏览器不接触模型 API Key、Tool Handler 或数据库连接。
- Go 内部 Token 只能放在 `X-CraftingTable-Internal-Token`，不得进入 URL、日志或错误 body。
- 模型 Key 只从 `CRAFTINGTABLE_AGENT_API_KEY` 读取。
- `onStepEnd` 只结束 Model Step；Run 终态只由 Gateway 的 UI Message Stream `onEnd` 提交。
- Part ID 由 Go 按 `runId` 重新读取并校验，任何进程内 `runId -> partId` 索引都不是事实源。
- 首版不实现 MCP Client、Market、Subagent、Handoff、Multi-Agent、文件编辑、Bash 或 TUI。
- Mico 只读参考；不得修改或启动 Mico。
- 不重置、覆盖或丢弃当前工作区已有改动。
- PowerShell 中统一用 `& 'D:\nodejs\pnpm.cmd' <command>`。

## Review Focus

- 客户端在首个 SSE chunk 后断开时，Run 必须继续执行；浏览器断线不能被当作 Run cancelled。由 Task 7 固定。
- 相同 `clientRequestId` 与相同请求必须返回同一 Run，内容不同必须返回 `409`。由 Task 6 和 Task 7 固定。
- 只有 reasoning、没有 text，或 outcome 为 `unknown` 的流仍必须进入确定终态。由 Task 7 固定。
- 未知 UI message chunk 和未知 Tool 状态只能被忽略或降级显示，不能让历史解析失败。由 Task 2 和 Task 8 固定。
- Gateway 重启后必须从 Go 重新校验 Run、Assistant Part 和 Reasoning Part 的归属。由 Task 6 固定。

## File Structure

```text
packages/agent-protocol/src/{errors,metadata,records,product-parts,parse-product-part,index}.ts
packages/agent/src/runtime/{types,aiSdk,lifecycle}.ts
packages/agent/src/host/{skill,policy,audit}.ts
packages/agent/src/store/types.ts
packages/agent/src/tools/wrapper.ts
packages/agent-react/src/{transport,toolParts,useAgentRun,index}.ts

apps/agent-gateway/src/{config,provider,server,main}.ts
apps/agent-gateway/src/store/{goHttpAgentStore,memoryAgentStore}.ts
apps/agent-gateway/src/runs/{journal,manager}.ts
apps/agent-gateway/src/tools/today.ts

server/internal/agent/access/internal_gateway_controller.go
server/internal/agent/access/internal_gateway_controller_test.go
server/internal/agent/core/repository.go
server/internal/agent/domain/run.go
server/internal/platform/store/agent_store.go
server/internal/platform/store/tool_store.go
server/internal/platform/store/migrations/007_agent_tool_skill.sql
server/cmd/craftingtabled/main.go

src/controllers/AgentRunProvider.tsx
src/models/agentSdkAdapter.ts
src/pages/agent/index.tsx
src/controllers/effects/useAgentEffect.ts
src/controllers/stores/agentStore.ts
src/models/agentModel.ts
```

## Contracts

`@craftingtable/agent-protocol` 导出：

```ts
export const AGENT_PROTOCOL_VERSION = "1.0";
export type AgentSession = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};
export type SessionDetail = {
  session: AgentSession;
  messages: AgentMessage[];
  messageParts: MessagePart[];
  toolInvocations: ToolInvocationRecord[];
  activeRun: ActiveRun | null;
  nextMessageCursor: string | null;
};
export type ParsedProductPart =
  | { kind: "known"; value: ProductPart }
  | { kind: "unknown"; type: string }
  | { kind: "invalid"; error: AgentProtocolError };
export function parseProductPart(value: unknown): ParsedProductPart;
```

`@craftingtable/agent` 的核心契约：

```ts
export type AgentToolResult =
  | { type: "result"; output: unknown }
  | { type: "error"; error: { code: string; message: string } };

export type CreateRunResult = {
  runId: string;
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  assistantPartId: string;
  reasoningPartId?: string;
  initialModelStepId: string;
};

export type UpdateAssistantPartsInput = {
  runId: string;
  assistantText: string;
  reasoningText: string;
};

export type CompleteRunInput = {
  runId: string;
  status: "completed" | "failed" | "cancelled" | "interrupted";
  assistantText: string;
  reasoningText: string;
  errorCode?: string;
  errorMessage?: string;
};

export type AgentStore = {
  createSession(input: {
    clientRequestId: string;
  }): Promise<{ session: AgentSession }>;
  listSessions(): Promise<AgentSession[]>;
  getSession(input: { sessionId: string }): Promise<SessionDetail>;
  createRun(input: CreateRunInput): Promise<CreateRunResult>;
  startModelStep(input: StartModelStepInput): Promise<StepRecord>;
  completeModelStep(input: CompleteModelStepInput): Promise<void>;
  startToolInvocation(input: StartToolInvocationInput): Promise<void>;
  completeToolInvocation(input: CompleteToolInvocationInput): Promise<void>;
  updateAssistantParts(input: UpdateAssistantPartsInput): Promise<void>;
  completeRun(input: CompleteRunInput): Promise<void>;
};

export function createAgent<TOOLS extends ToolSet, CONTEXT extends AgentContext>(
  options: CreateAgentOptions<TOOLS, CONTEXT>,
): Agent<never, TOOLS, CONTEXT>;
```

Go 内部 API：

```text
POST /internal/agent/session/create
GET  /internal/agent/session/list
GET  /internal/agent/session/get?sessionId=...
POST /internal/agent/run/create
POST /internal/agent/model-step/create
POST /internal/agent/model-step/complete
POST /internal/agent/tool-call/create
POST /internal/agent/tool-call/complete
POST /internal/agent/run/update-parts
POST /internal/agent/run/complete
POST /internal/agent/run/interrupt
POST /internal/agent/run/recover-interrupted
```

`run/create` 返回完整的 `CreateRunResult`。`run/update-parts` 只接收
`runId`、`assistantText`、`reasoningText`；`run/complete` 只接收 `runId`、
终态、累计文本和可选的安全错误。Part ID 必须由 Go 根据 `runId` 查询。

Gateway 公共 API：

```text
POST /api/agent/session/create
GET  /api/agent/session/list
GET  /api/agent/session/get?sessionId=...
POST /api/agent/chat
GET  /api/agent/session/:sessionId/stream
POST /api/agent/run/cancel
```

`POST /api/agent/chat` 在响应头返回 `x-craftingtable-run-id`。活动 Run 的
reconnect 从头重放 SSE；没有活动 Run 返回 `204`。

### Design Refinements

- 设计中的 `AgentStore` 增加 `createSession`、`listSessions`、`updateAssistantParts`，用于 Gateway 代理 Session API 和每个 UI Step 的中间持久化。
- `@craftingtable/agent-react` 直接使用 AI SDK 的 `DefaultChatTransport` 和类型，因此把 `ai` 声明为 peer dependency。
- Run 终态使用 AI SDK 7 的 `onEnd`，不使用已弃用的 `onFinish`。

---

### Task 0: 保存现有原型基线

**Files:** 当前分支全部 Agent 相关改动、设计文档、本计划。

**Interfaces:** Consumes 旧 Go 内嵌 Skill/ReAct 原型；Produces 可追溯 WIP checkpoint。

- [ ] **Step 1: 检查工作区边界**

```powershell
git diff --check
git status --short
```

Expected: 第一条无输出；第二条只包含 Agent、requirements、设计和计划文档。

- [ ] **Step 2: 验证旧原型**

```powershell
go test ./server/... ./tests/e2e/integration/...
& 'D:\nodejs\pnpm.cmd' typecheck
& 'D:\nodejs\pnpm.cmd' test
```

Expected: 全部 exit code 为 0。

- [ ] **Step 3: 提交**

```powershell
git add server src tests docs
git commit -m "chore(agent): checkpoint embedded skill prototype"
```

---

### Task 1: 建立 Workspace 包和依赖边界

**Files:**
- Modify: `package.json`、`pnpm-workspace.yaml`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts`
- Create: `tsconfig.packages.json`、`.changeset/config.json`
- Create: `packages/{agent-protocol,agent,agent-react}/package.json`
- Create: 三个包的 `tsconfig.json`、`tsconfig.build.json`、`src/index.ts`
- Test: `tests/unit/sdk/package-boundaries.test.ts`

**Interfaces:**
- Consumes: TypeScript 5.9、Vitest 3、React 19、Zod 3.25。
- Produces: 三个 `@craftingtable/*` workspace 包、lockstep 版本脚本和边界测试。

- [ ] **Step 1: 写失败的边界测试**

断言 `agent-protocol` 无 `ai`/`react`，`agent-react` 无服务端 `agent` 且把
`ai` 放在 peerDependencies，Gateway 为 `private: true`，三个包版本均为 `0.1.0`。

- [ ] **Step 2: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run tests/unit/sdk/package-boundaries.test.ts
```

Expected: FAIL，包目录不存在。

- [ ] **Step 3: 创建包和脚本**

公开包统一使用 `type: module`、`version: 0.1.0`、`sideEffects: false`、ESM
exports。根脚本新增 `check:boundaries`、`build:packages`、`test:gateway`、
`dev:gateway`。Changesets 配置 lockstep 更新三个公开包。

- [ ] **Step 4: 验证**

```powershell
& 'D:\nodejs\pnpm.cmd' check:boundaries
& 'D:\nodejs\pnpm.cmd' build:packages
```

Expected: PASS。

- [ ] **Step 5: 提交**

```powershell
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json tsconfig.packages.json vite.config.ts vitest.config.ts .changeset packages tests/unit/sdk
git commit -m "feat(sdk): establish agent package boundaries"
```

---

### Task 2: 实现浏览器安全的协议包

**Files:**
- Create: `errors.ts`、`metadata.ts`、`records.ts`、`product-parts.ts`、`parse-product-part.ts`
- Modify: `packages/agent-protocol/src/index.ts`
- Test: `packages/agent-protocol/src/protocol.test.ts`

**Interfaces:**
- Consumes: Zod；不消费 AI SDK、React 或 Node API。
- Produces: `AgentSession`、`SessionDetail`、`AgentMessageMetadata`、`ToolInvocationRecord`、`ProductPart`、`parseProductPart(value)`。

- [ ] **Step 1: 写失败的协议测试**

```ts
expect(AGENT_PROTOCOL_VERSION).toBe("1.0");
expect(parseProductPart(knownToolPart).kind).toBe("known");
expect(parseProductPart({ type: "data-future-feature", data: {} }))
  .toEqual({ kind: "unknown", type: "data-future-feature" });
expect(parseProductPart({ type: "data-craftingtable-tool", data: {} }).kind)
  .toBe("invalid");
```

- [ ] **Step 2: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent-protocol/src/protocol.test.ts
```

Expected: FAIL，导出不存在。

- [ ] **Step 3: 实现 Schema 和类型**

`ToolInvocationRecord` 必须包含 `id`、`runId`、`providerCallId`、`toolName`、
`toolVersion`、`skillName`、`skillVersion`、`arguments`、`result?`、`status`、
`isError`、`truncated`、`encodedBytes`、`errorCode?`。状态限定为
`running/completed/failed/cancelled/interrupted`。

`parseProductPart` 顺序固定为 known -> unknown -> invalid，未知类型不得抛异常。

- [ ] **Step 4: 验证浏览器安全**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent-protocol/src/protocol.test.ts
& 'D:\nodejs\pnpm.cmd' --filter @craftingtable/agent-protocol typecheck
& 'D:\nodejs\pnpm.cmd' --filter @craftingtable/agent-protocol build
```

Expected: 测试、类型和构建 PASS；产物无 Node.js 内置模块。

- [ ] **Step 5: 提交**

```powershell
git add packages/agent-protocol
git commit -m "feat(agent-protocol): add browser-safe agent records"
```

---

### Task 3: 用 `ToolLoopAgent` 建立最小 Runtime

**Files:**
- Create: `runtime/types.ts`、`runtime/aiSdk.ts`、`runtime/lifecycle.ts`、`store/types.ts`
- Modify: `packages/agent/src/index.ts`
- Test: `packages/agent/src/runtime/aiSdk.test.ts`

**Interfaces:**
- Consumes: AI SDK `ToolLoopAgent`、`isStepCount`、`ToolSet`、`AgentStore`。
- Produces: `createAgent(options)`；单 Run Agent；Model Step 生命周期；中间文本持久化端口。

- [ ] **Step 1: 写失败的双 Step 测试**

使用 `MockLanguageModelV4` 顺序返回一次 `tool-call` 和一次文本。断言：

```ts
expect(executed).toEqual(["hello"]);
expect(result.text).toBe("echo complete");
expect(model.doGenerateCalls).toHaveLength(2);
expect(store.completeRun).not.toHaveBeenCalled();
expect(store.completeModelStep).toHaveBeenCalledTimes(2);
```

`createAgent` 入参包含 `initialModelStepId: "step-1"`、`maxSteps: 4` 和无状态
Skill 数组。

- [ ] **Step 2: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent/src/runtime/aiSdk.test.ts
```

Expected: FAIL，`createAgent` 未导出。

- [ ] **Step 3: 定义 Runtime 与 Store 契约**

`CreateAgentOptions` 精确包含 `model`、`instructions?`、`tools`、`skills`、
`store?`、`context`、`initialModelStepId`、`maxSteps`。

`CompleteToolInvocationInput.result` 使用 `AgentToolResult`，不得导入 AI SDK
中不存在的工具结果类型。

- [ ] **Step 4: 实现单 Run 生命周期**

1. 创建 `ToolLoopAgent`，`stopWhen = isStepCount(options.maxSteps)`。
2. Step 0 使用 `initialModelStepId`；后续 Step 调用 `startModelStep`。
3. `onStepEnd` 只调用 `completeModelStep`。
4. Runtime 不调用 `completeRun`。
5. `runId`、当前 Model Step ID 和未来 Skill 状态保存在单 Agent 闭包内。

- [ ] **Step 5: 验证**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent/src/runtime/aiSdk.test.ts
& 'D:\nodejs\pnpm.cmd' --filter @craftingtable/agent typecheck
```

Expected: 双 Step、Model Step 生命周期和类型检查 PASS。

- [ ] **Step 6: 提交**

```powershell
git add packages/agent
git commit -m "feat(agent): add ai sdk tool loop runtime"
```

---

### Task 4: 实现 Skill Registry 和 Run 级动态工具白名单

**Files:**
- Create: `packages/agent/src/host/skill.ts`
- Modify: `packages/agent/src/runtime/aiSdk.ts`
- Test: `packages/agent/src/host/skill.test.ts`
- Modify: `packages/agent/src/runtime/aiSdk.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `createAgent` 和 AI SDK `prepareStep.activeTools`。
- Produces: `SkillDefinition`、`defineSkill`、`createSkillLoadTool`、`RunScopedSkillState`。

- [ ] **Step 1: 写失败的 Skill 测试**

```ts
expect(firstStep.activeTools).toEqual(["skill_load"]);
expect(afterLoad.activeTools).toEqual(["skill_load", "today_search"]);
expect(runA.has("today")).toBe(true);
expect(runB.activeTools).toEqual(["skill_load"]);
```

另测 `skill_load({ name: "missing" })` 返回 `SKILL_NOT_FOUND`，白名单不变。

- [ ] **Step 2: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent/src/host/skill.test.ts packages/agent/src/runtime/aiSdk.test.ts
```

Expected: FAIL，Skill API 不存在。

- [ ] **Step 3: 实现 Skill 状态机**

`SkillDefinition` 固定包含：

```ts
type SkillDefinition = {
  name: string;
  title: string;
  description: string;
  version: string;
  instructions: string;
  tools: readonly string[];
};
```

每个 Agent 创建独立 `RunScopedSkillState`。初始 `activeTools` 只有
`skill_load`。加载成功后 `prepareStep` 返回
`[...currentSkillTools, "skill_load"]`。工具名必须在注册的 `ToolSet` 内。

- [ ] **Step 4: 验证 Skill 隔离**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent/src/host/skill.test.ts packages/agent/src/runtime/aiSdk.test.ts
```

Expected: 首轮白名单、激活后白名单、未知 Skill 和 Run 隔离测试 PASS。

- [ ] **Step 5: 提交**

```powershell
git add packages/agent
git commit -m "feat(agent): add run-scoped skill loading"
```

---

### Task 5: 实现工具权限、超时、截断和审计

**Files:**
- Create: `packages/agent/src/host/policy.ts`
- Create: `packages/agent/src/host/audit.ts`
- Create: `packages/agent/src/tools/wrapper.ts`
- Modify: `packages/agent/src/runtime/types.ts`
- Modify: `packages/agent/src/runtime/aiSdk.ts`
- Test: `packages/agent/src/tools/wrapper.test.ts`

**Interfaces:**
- Consumes: Task 3 Store 生命周期、Task 4 Skill 白名单。
- Produces: `defineBusinessTool`、`authorizeTool`、`beforeToolCall`、`afterToolCall`、超时与截断结果。

- [ ] **Step 1: 写失败的工具治理测试**

```ts
expect(handler).not.toHaveBeenCalled();
expect(result.error.code).toBe("PERMISSION_DENIED");
expect(timeoutResult.error.code).toBe("TOOL_TIMEOUT");
expect(truncatedResult).toMatchObject({
  truncated: true,
  encodedBytes: 65536,
});
expect(auditEvents.map((event) => event.phase))
  .toEqual(["before", "after"]);
```

再测 `toolOutput.type === "tool-error"` 读取 `toolOutput.error`，不访问不存在的
`output`。

- [ ] **Step 2: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent/src/tools/wrapper.test.ts
```

Expected: FAIL，wrapper 不存在。

- [ ] **Step 3: 实现治理 wrapper**

执行顺序固定：

```text
输入校验 -> authorize -> beforeToolCall -> timeout -> execute
-> 序列化 -> 截断 -> afterToolCall
```

默认 `timeoutMs = 10_000`、`maxResultBytes = 64 * 1024`。拒绝执行不进入
Handler。稳定错误码为 `TOOL_NOT_FOUND`、`SKILL_NOT_FOUND`、
`PERMISSION_DENIED`、`TOOL_TIMEOUT`、`TOOL_RESULT_TRUNCATED`、
`TOOL_EXECUTION_FAILED`。

- [ ] **Step 4: 接入 AI SDK Tool 生命周期**

`onToolExecutionStart` 写 `startToolInvocation`；`onToolExecutionEnd` 写
`completeToolInvocation`。结果按判别联合处理：

```ts
const failed = toolOutput.type === "tool-error";
const result =
  toolOutput.type === "tool-result"
    ? { type: "result" as const, output: toolOutput.output }
    : {
        type: "error" as const,
        error: {
          code: "TOOL_EXECUTION_FAILED",
          message: String(toolOutput.error),
        },
      };
```

`encodedBytes` 按 `JSON.stringify(result)` 的 UTF-8 字节数计算。

- [ ] **Step 5: 验证**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent/src/tools/wrapper.test.ts packages/agent/src/runtime/aiSdk.test.ts
& 'D:\nodejs\pnpm.cmd' --filter @craftingtable/agent typecheck
```

Expected: 权限、超时、截断、审计和类型检查 PASS。

- [ ] **Step 6: 提交**

```powershell
git add packages/agent
git commit -m "feat(agent): govern business tool execution"
```

---

### Task 6: 增加 Go 内部持久化 API 和 Skill 审计字段

**Files:**
- Create: `server/internal/agent/access/internal_gateway_controller.go`
- Test: `server/internal/agent/access/internal_gateway_controller_test.go`
- Create: `server/internal/platform/store/migrations/007_agent_tool_skill.sql`
- Modify: `server/internal/agent/core/repository.go`
- Modify: `server/internal/agent/domain/run.go`
- Modify: `server/internal/platform/store/agent_store.go`
- Modify: `server/internal/platform/store/tool_store.go`
- Modify: `server/cmd/craftingtabled/main.go`
- Modify: `server/testkit/agent.go`
- Modify: `tests/e2e/integration/support_test.go`
- Modify: `tests/e2e/integration/migrations.integration_test.go`

**Interfaces:**
- Consumes: 现有 `core.Repository`、`SQLiteStore`、Agent 表。
- Produces: Contracts 中全部内部路由；Tool Skill 审计字段；Part 归属校验。

- [ ] **Step 1: 写失败的内部 API 测试**

测试文件定义真实 fixture：

```go
type gatewayFixture struct {
	t      *testing.T
	ctx    context.Context
	sqlite *store.SQLiteStore
	server *httptest.Server
}

func newGatewayFixture(t *testing.T) *gatewayFixture;

func (f *gatewayFixture) request(
	method string,
	path string,
	token string,
	body any,
	target any,
) int;
```

`newGatewayFixture` 使用临时 SQLite 和丢弃日志：

```go
logger := slog.New(slog.NewTextHandler(io.Discard, nil))
router := httpapi.NewRouter(logger)
NewInternalGatewayController(sqlite, "test-token", logger).Register(router)
```

不得调用 `httpapi.NewRouter(nil)`。`request` 设置 JSON Content-Type、
`X-CraftingTable-Internal-Token`，执行请求、解码响应并返回状态码。

测试用例和精确断言：

```text
TestInternalGatewayRejectsBadToken
  session/list 无 Token 或错误 Token -> 401

TestInternalGatewayRejectsMissingSession
  run/create 使用不存在 session -> 404

TestInternalGatewayRunCreateIsIdempotent
  相同 clientRequestId + 相同 body -> 两次 200，runId 相同
  相同 clientRequestId + 不同 body -> 409

TestInternalGatewayPersistsRunPartsToolAndSession
  CreateAgentSession 写 SQLite 获取 session
  run/create -> 200，返回完整 CreateRunResult
  run/update-parts -> 204
  tool-call/create -> 200
  tool-call/complete -> 204
  run/complete -> 204
  session/get -> 200
  最后一条 assistant message status = complete
  assistant part text = 最终文本
  tool invocation skillName/skillVersion = today/1.0.0
```

- [ ] **Step 2: 运行测试确认失败**

```powershell
go test ./server/internal/agent/access -run TestInternalGateway -v
```

Expected: FAIL，`NewInternalGatewayController` 未定义。

- [ ] **Step 3: 新增迁移和领域字段**

`007_agent_tool_skill.sql`：

```sql
ALTER TABLE agent_tool_invocations
ADD COLUMN skill_name TEXT NOT NULL DEFAULT '';

ALTER TABLE agent_tool_invocations
ADD COLUMN skill_version TEXT NOT NULL DEFAULT '';
```

`domain.ToolInvocation` 和 `core.BeginAgentToolCallRecord` 增加 `SkillName`、
`SkillVersion`。`tool_store.go` 的 INSERT、SELECT、Scan 增加两列；旧数据为空。

- [ ] **Step 4: 增加 Repository 方法**

```go
type UpdateAgentRunPartsRecord struct {
	RunID         string
	AssistantText string
	ReasoningText string
}

GetAgentRunExecution(context.Context, string) (domain.RunExecution, error)
UpdateAgentRunParts(context.Context, UpdateAgentRunPartsRecord) error
```

`GetAgentRunExecution` 复用现有 `getRunExecution`。`UpdateAgentRunParts`：

1. 只允许 `status = running` 的 Run。
2. 按 Run 查询 Assistant Part 和 Reasoning Part。
3. 更新 Assistant Part 文本。
4. reasoning 为空时删除空 Reasoning Part；非空时更新原 Part。
5. 不改变 Message、Run 或 Step 终态。
6. Part 不属于该 Run 时返回 `core.ErrRunNotFound`。

`server/testkit/agent.go` 导出新增 record 和别名。

- [ ] **Step 5: 实现内部 Controller**

Controller 直接依赖 `core.Repository`。全部路由先做常数时间 Token 比较；未配置
Token 时只允许 loopback。映射固定：

| 路由 | Repository 操作 |
| --- | --- |
| `session/create` | `CreateAgentSession` |
| `session/list` | `ListAgentSessions` |
| `session/get` | `GetAgentSession` |
| `run/create` | `CreateAgentSendRun` |
| `model-step/create` | `CreateAgentModelStep` |
| `model-step/complete` | `CompleteAgentModelStep` |
| `tool-call/create` | `CreateAgentToolCall` |
| `tool-call/complete` | `CompleteAgentToolCall` |
| `run/update-parts` | `GetAgentRunExecution` + `UpdateAgentRunParts` |
| `run/complete` | `GetAgentRunExecution` + `FinalizeAgentRun` |
| `run/interrupt` | `GetAgentRunExecution` + `InterruptAgentRun` |
| `run/recover-interrupted` | `RecoverInterruptedAgentRuns` |

`run/create` DTO 为 `sessionId`、`clientRequestId`、`userMessage.id` 和 text
parts。Controller 复用现有 `requestHash`，返回完整 `CreateRunResult`。

`run/update-parts` 和 `run/complete` 只接受 `runId` 与文本字段。Controller
必须通过 `GetAgentRunExecution` 获取 Part ID，禁止接受 Gateway 传入 Part ID，
禁止维护进程内 `runId -> partId` 索引。

非法终态返回 `400 VALIDATION_ERROR`；未知 Session/Run 返回 `404`；幂等冲突
返回 `409`。错误统一使用现有 `httpapi.Fail`。

- [ ] **Step 6: 接线和迁移测试**

`main.go` 读取 `CRAFTINGTABLE_INTERNAL_TOKEN`。生产环境为空时拒绝启动；其他
环境为空时只允许 loopback 并打印一次 warning。注册 Controller 时传入真实
logger。

`support_test.go` 隔离 `CRAFTINGTABLE_INTERNAL_TOKEN` 和 `NODE_ENV`。迁移测试
断言 007 可重复打开数据库，旧 Tool Invocation 返回空 Skill 字段。

```powershell
go test ./server/internal/agent/access ./server/internal/platform/store -v
go test ./tests/e2e/integration -run 'TestMigrations|TestInternalGateway' -v
```

Expected: 内部 API、Token、幂等、Part 归属、Skill 审计和迁移 007 PASS。

- [ ] **Step 7: 提交**

```powershell
git add server tests/e2e/integration
git commit -m "feat(agent): add internal gateway persistence api"
```

---

### Task 7: 实现私有 Agent Gateway、Go Store Adapter 和可恢复 SSE

**Files:**
- Create: `apps/agent-gateway/package.json`
- Create: `apps/agent-gateway/tsconfig.json`
- Create: `apps/agent-gateway/src/config.ts`
- Create: `apps/agent-gateway/src/provider.ts`
- Create: `apps/agent-gateway/src/server.ts`
- Create: `apps/agent-gateway/src/main.ts`
- Create: `apps/agent-gateway/src/store/goHttpAgentStore.ts`
- Create: `apps/agent-gateway/src/store/memoryAgentStore.ts`
- Create: `apps/agent-gateway/src/runs/journal.ts`
- Create: `apps/agent-gateway/src/runs/manager.ts`
- Create: `apps/agent-gateway/src/tools/today.ts`
- Test: `apps/agent-gateway/src/store/goHttpAgentStore.test.ts`
- Test: `apps/agent-gateway/src/server.test.ts`
- Modify: `vite.config.ts`、`package.json`、`.env.example`

**Interfaces:**
- Consumes: Task 2 协议、Task 3-5 SDK、Task 6 Go API、AI SDK `createAgentUIStreamResponse`。
- Produces: `createGatewayServer(options)`、Go HTTP Store、SSE Journal、Run Manager、Provider 配置。

- [ ] **Step 1: 写失败的 Store Adapter 测试**

本地 `node:http` 服务器断言：

```ts
expect(recordedToken).toBe("test-token");
expect(requestUrl).toBe("/internal/agent/run/create");
expect(result).toEqual({
  runId: "run-1",
  sessionId: "session-1",
  userMessageId: "user-1",
  assistantMessageId: "assistant-1",
  assistantPartId: "part-1",
  reasoningPartId: "reasoning-1",
  initialModelStepId: "step-1",
});
```

再测非 `2xx` 保留 `code`、`kind`、`message`、`retryable`、`requestId`，且错误
文本不包含 Token。

- [ ] **Step 2: 写失败的 Gateway SSE 测试**

测试文件显式定义：

```ts
async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json(),
  };
}

async function getJson(url: string) {
  const response = await fetch(url);
  return {
    status: response.status,
    body: await response.json(),
  };
}
```

使用 `MemoryAgentStore`、`MockLanguageModelV4`、真实 Node HTTP server。断言：

```ts
expect(chat.status).toBe(200);
expect(chat.headers.get("content-type")).toContain("text/event-stream");
expect(chat.headers.get("x-craftingtable-run-id")).toBeTruthy();
expect(await chat.text()).toContain("你好");
expect(detail.body.messages.at(-1).status).toBe("complete");
expect(detail.body.messageParts.at(-1).content.text).toBe("你好");
```

另测活动 Run reconnect 重放、结束后的 reconnect 返回 `204`、客户端中途断开后
Run 仍为 running、显式 cancel 后为 cancelled。

- [ ] **Step 3: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run apps/agent-gateway/src/store/goHttpAgentStore.test.ts apps/agent-gateway/src/server.test.ts
```

Expected: FAIL，Gateway 文件和导出不存在。

- [ ] **Step 4: 实现 Go HTTP Store Adapter**

`GoHttpAgentStore implements AgentStore`，实现 Contracts 中全部 Store 方法：

```ts
createSession(input: { clientRequestId: string })
listSessions()
getSession(input: { sessionId: string })
createRun(input: CreateRunInput)
startModelStep(input: StartModelStepInput)
completeModelStep(input: CompleteModelStepInput)
startToolInvocation(input: StartToolInvocationInput)
completeToolInvocation(input: CompleteToolInvocationInput)
updateAssistantParts(input: UpdateAssistantPartsInput)
completeRun(input: CompleteRunInput)
```

`command(path, body)` 和 `query(path)` 负责 JSON、`204` 和非 `2xx` 错误映射。
每次请求设置 `X-CraftingTable-Internal-Token`，Token 不进入 URL 和日志。

- [ ] **Step 5: 实现 Run Journal 和 Manager**

`RunJournal` 保存 `{ sequence, sse }[]`，支持 `append`、`replay`、`subscribe`。
`RunManager` 为每个 Run 保存 `AbortController`、Journal、Session ID 和最新
Assistant/Reasoning 文本，保证：

```text
同一 sessionId 只允许一个 running Run
客户端 HTTP 断开不 abort
显式 cancel 才 abort
onEnd 完成后释放 Run
Gateway 启动时调用 Go recover-interrupted
```

`consumeSseStream` 是 AI SDK 的独立 tee，回调不保证被 await。实现必须自行
catch 异步错误，并把完整 SSE chunk 追加到 Journal，不能阻塞主响应。

- [ ] **Step 6: 实现 Gateway 路由**

`POST /api/agent/chat`：

1. 校验 `sessionId`、`clientRequestId` 和 UI Messages。
2. 取最后一条 user message。
3. `store.createRun`。
4. `createAgent` 并传入 `runId`、`initialModelStepId`、Store 和业务 Context。
5. `createAgentUIStreamResponse` 使用 Run 自己的 `AbortController.signal`。
6. 响应头写 `x-craftingtable-run-id`。
7. `onUIMessageStepEnd` 调用 `store.updateAssistantParts`。
8. `onEnd` 才调用 `store.completeRun`。
9. `consumeSseStream` 写 Journal。

`onUIMessageStepEnd` 固定为：

```ts
onUIMessageStepEnd: async ({ responseMessage }) => {
  await store.updateAssistantParts({
    runId,
    ...messagePartsToText(responseMessage),
  });
},
```

`onEnd` 固定映射：

```text
isCancelled = true -> 浏览器断线，不写终态，不释放 Run
isAborted 或 outcome.status = "aborted" -> cancelled
outcome.status = "failed" -> failed
outcome.status = "completed" -> completed
outcome.status = "unknown" -> interrupted
```

`messagePartsToText` 只拼接 text 和 reasoning Part，未知 Part 忽略。`onError`
记录服务端日志并向客户端返回固定安全文本，不能泄漏 API Key。

`POST /api/agent/run/cancel` 校验 `{ sessionId, runId }` 后 abort；`GET
/api/agent/session/:sessionId/stream` 对活动 Run 返回完整重放，对无活动 Run
返回 `204`。

- [ ] **Step 7: 接入 Provider、脚本和代理**

`provider.ts` 只从以下变量创建 OpenAI-compatible model：

```ts
const baseURL = env.CRAFTINGTABLE_AGENT_BASE_URL?.trim();
const apiKey = env.CRAFTINGTABLE_AGENT_API_KEY?.trim();
const modelId = env.CRAFTINGTABLE_AGENT_MODEL?.trim();
```

任一为空时返回 `null`，Gateway 返回 `503 AGENT_NOT_CONFIGURED`。

根脚本新增：

```json
{
  "dev": "concurrently -k \"pnpm dev:api\" \"pnpm dev:gateway\" \"pnpm dev:web\"",
  "dev:gateway": "tsx watch apps/agent-gateway/src/main.ts",
  "test:gateway": "vitest run apps/agent-gateway/src/**/*.test.ts"
}
```

Vite 精确代理 `/api/agent` 到 `http://127.0.0.1:3002`。`.env.example` 增加：

```dotenv
AGENT_GATEWAY_PORT=3002
AGENT_GATEWAY_URL=http://127.0.0.1:3002
CRAFTINGTABLE_GO_API_URL=http://127.0.0.1:3001
CRAFTINGTABLE_INTERNAL_TOKEN=replace-with-a-local-random-token
CRAFTINGTABLE_AGENT_BASE_URL=
CRAFTINGTABLE_AGENT_API_KEY=
CRAFTINGTABLE_AGENT_MODEL=
```

- [ ] **Step 8: 验证 Gateway**

```powershell
& 'D:\nodejs\pnpm.cmd' test:gateway
& 'D:\nodejs\pnpm.cmd' --filter @craftingtable/agent-gateway typecheck
```

Expected: Store、幂等、SSE、重连、断线和 cancel 测试全部 PASS。

- [ ] **Step 9: 提交**

```powershell
git add apps/agent-gateway package.json pnpm-lock.yaml vite.config.ts .env.example
git commit -m "feat(gateway): run agent sdk behind private gateway"
```

---

### Task 8: 实现 React SDK 并迁移现有 Agent 页面

**Files:**
- Create: `packages/agent-react/src/transport.ts`
- Create: `packages/agent-react/src/toolParts.ts`
- Create: `packages/agent-react/src/useAgentRun.ts`
- Modify: `packages/agent-react/src/index.ts`
- Test: `packages/agent-react/src/transport.test.ts`
- Test: `packages/agent-react/src/toolParts.test.ts`
- Create: `src/controllers/AgentRunProvider.tsx`
- Create: `src/models/agentSdkAdapter.ts`
- Modify: `src/pages/agent/index.tsx`
- Modify: `src/controllers/effects/useAgentEffect.ts`
- Modify: `src/controllers/stores/agentStore.ts`
- Modify: `src/models/agentModel.ts`
- Test: `tests/e2e/unit/agent/agentSdkAdapter.test.ts`
- Test: `tests/e2e/unit/agent/agentSdkPage.test.tsx`

**Interfaces:**
- Consumes: AI SDK `DefaultChatTransport`、`useChat`、Task 7 Gateway。
- Produces: 页面唯一 Chat 实例、实时/历史 Tool 合并、现有 Zustand 的只读 UI 投影。

- [ ] **Step 1: 写失败的 Transport 和 Tool 合并测试**

Transport body 断言：

```ts
expect(JSON.parse(body)).toEqual({
  sessionId: "session-1",
  clientRequestId: "request-1",
  messages: [userMessage],
});
```

Tool 合并断言同一 `toolCallId` 只保留一项，completed live state 优先：

```ts
expect(merged).toHaveLength(1);
expect(merged[0].state).toBe("output-available");
```

另测未知 tool part state 降级为 `unknown`，且不抛异常。

- [ ] **Step 2: 运行测试确认失败**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent-react/src/transport.test.ts packages/agent-react/src/toolParts.test.ts
```

Expected: FAIL，导出不存在。

- [ ] **Step 3: 实现 React 包**

`createAgentChatTransport` 使用 `DefaultChatTransport`：

```ts
api: `${apiBase}/chat`
prepareSendMessagesRequest: body = {
  sessionId: id,
  clientRequestId: createRequestId(),
  messages
}
prepareReconnectToStreamRequest: {
  api: `${apiBase}/session/${encodeURIComponent(id)}/stream`
}
```

`useAgentRun` 调用：

```ts
useChat<CraftingTableUIMessage>({
  id: sessionId,
  messages: options.initialMessages,
  transport,
});
```

AI SDK 7 使用 `messages`，不得写 `initialMessages`。`mergeToolParts` 以
`toolCallId` 为键，live 覆盖 persisted。

- [ ] **Step 4: 迁移现有页面**

`AgentRunProvider` 在 `/agent/:sessionId` 页面内只挂载一次，唯一消费
`useAgentRun`。映射规则：

```text
UIMessage text -> 现有 text part
UIMessage reasoning -> 现有 reasoning part
UIMessage tool-* -> 现有 tool part
历史 toolInvocations + 实时 tool part 按 toolCallId 合并
message metadata.runId -> activeRunId
```

`useAgentEffect` 继续负责 Session 列表、创建、历史详情和 cancel，不再发送
消息或 retry。Zustand 保留为 UI 投影，不再作为网络协议事实源。

- [ ] **Step 5: 写页面迁移测试**

`agentSdkAdapter.test.ts` 断言刷新后 running -> completed Tool 只保留一张卡，
最终 result 可见。

`agentSdkPage.test.tsx` 断言：

```text
同一页面只发起一次 chat stream
发送后用户消息只出现一次
工具状态更新不生成重复卡片
停止按钮调用 useAgentRun.stop
今日任务和文档页面不因 AgentProvider 额外发请求
```

- [ ] **Step 6: 验证 React 和前端**

```powershell
& 'D:\nodejs\pnpm.cmd' exec vitest run packages/agent-react/src/transport.test.ts packages/agent-react/src/toolParts.test.ts
& 'D:\nodejs\pnpm.cmd' test -- tests/e2e/unit/agent/agentSdkAdapter.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx
& 'D:\nodejs\pnpm.cmd' typecheck
```

Expected: React SDK、页面适配、Tool 恢复和既有 Agent 单测 PASS。

- [ ] **Step 7: 提交**

```powershell
git add packages/agent-react src tests/e2e/unit/agent
git commit -m "feat(agent-react): migrate chat page to ai sdk stream"
```

---

### Task 9: 让新路径成为默认并退出旧 Go Agent Runtime

**Files:**
- Modify: `server/cmd/craftingtabled/main.go`
- Delete: `server/internal/agent/provider/`
- Delete: `server/internal/agent/core/coordinator.go`
- Delete: `server/internal/agent/core/service.go`
- Delete: `server/internal/agent/core/event_journal.go`
- Delete: `server/internal/agent/core/stream_chunk.go`
- Delete: `server/internal/agent/core/stream_parser.go`
- Delete: `server/internal/agent/core/tool_executor.go`
- Delete: `server/internal/agent/core/tool_registry.go`
- Delete: 旧公开 `/api/v1/agent/*` Controller 和 UI stream 生成文件
- Delete: `server/internal/agent/skills/`、`server/internal/agent/tools/`
- Delete: `src/models/{apiAgentModel,agentRunClient,agentRunMaterializer,agentStreamProtocol,agentStreamReducer,agentStreamSchema}.ts`
- Modify: `src/models/agentModel.ts`
- Modify: `src/controllers/effects/useAgentEffect.ts`
- Modify: `README.md`、`docs/requirements.md`
- Test: `tests/e2e/agent-gateway.spec.ts`

**Interfaces:**
- Consumes: Task 7/8 已工作的 Gateway 和 React 路径。
- Produces: 唯一运行链路 `React -> Agent Gateway -> AI SDK -> Go Store Adapter`。

- [ ] **Step 1: 写默认路径 E2E**

```ts
test("agent uses the gateway by default", async ({ page }) => {
  await page.goto("/#/agent");
  await page.getByRole("button", { name: "新建会话" }).click();
  await page.getByLabel("发送给 Agent").fill("只回复：连接成功");
  await page.getByLabel("发送").click();
  await expect(page.getByText("连接成功")).toBeVisible();
  await expect(page).not.toHaveText(/Agent 模型服务尚未配置/);
});
```

```powershell
& 'D:\nodejs\pnpm.cmd' exec playwright test tests/e2e/agent-gateway.spec.ts
```

Expected: 旧入口仍为默认时 FAIL，证明测试覆盖迁移后路径。

- [ ] **Step 2: 删除前端旧协议实现**

`agentModel.ts` 只保留 Session 管理接口：

```ts
export type AgentSessionClient = {
  listSessions(): Promise<Result<AgentSession[]>>;
  getSession(sessionId: string): Promise<Result<AgentSessionDetail>>;
  createSession(input: {
    clientRequestId: string;
  }): Promise<Result<{ session: AgentSession }>>;
  cancelRun(input: {
    sessionId: string;
    runId: string;
  }): Promise<Result<{ runId: string; status: AgentRunStatus }>>;
};
```

删除旧 `sendMessage`、`retryMessage`、`resumeRun`、自写 SSE Schema、Reducer、
Materializer 和 Client。`fakeAgentModel` 只保留 Session 假实现。

- [ ] **Step 3: 删除旧 Go Runtime**

保留 Repository、domain、SQLiteStore、`runtime_config.go` 和
`internal_gateway_controller.go`。删除旧 Provider、Coordinator、Service、
Event Journal、Stream Parser、Tool Registry、内嵌 Skill、旧公开 Agent Controller。

`main.go` 只创建 SQLiteStore、Today、Docs、InternalGatewayController；模型配置
只由 Gateway 读取。

- [ ] **Step 4: 更新文档**

README 写明：

```text
1. pnpm install
2. 配置 .env.local
3. pnpm dev
4. Go API: http://127.0.0.1:3001
5. Agent Gateway: http://127.0.0.1:3002
6. Web: http://127.0.0.1:5173
```

文档明确：模型 Key 只在 Gateway；Go 不调用模型；SQLite 是事实源；Gateway
重启会把进行中 Run 标记 interrupted；刷新页面通过 Session Detail 和活动
Journal 恢复。`docs/requirements.md` 的 AG-02、AG-10 标记已实现并引用本计划。

- [ ] **Step 5: 全量验证**

```powershell
go test ./server/... ./tests/e2e/integration/...
go build ./...
go vet ./...
& 'D:\nodejs\pnpm.cmd' check:boundaries
& 'D:\nodejs\pnpm.cmd' build:packages
& 'D:\nodejs\pnpm.cmd' typecheck
& 'D:\nodejs\pnpm.cmd' test
& 'D:\nodejs\pnpm.cmd' build
& 'D:\nodejs\pnpm.cmd' test:e2e
```

Expected: 所有命令 exit code 为 0。

- [ ] **Step 6: 运行时验收**

```text
GET Go /healthz -> 200
GET Gateway /healthz -> 200
发送消息 -> 文本流式出现
刷新 -> 历史和 Tool Invocation 恢复
断线后重进 -> 活动 Run 重放或最终历史可见
停止按钮 -> Run cancelled
今日任务和文档 -> 原有读写正常
```

- [ ] **Step 7: 提交并合入主分支**

```powershell
git add -A
git commit -m "refactor(agent): retire embedded runtime for ai sdk"
git switch leeatMvp
git merge --no-ff feat/agent-skills-react
```

Expected: 合并成功；冲突只处理本计划涉及文件，保留目标分支其他改动。

---

## Final Acceptance Matrix

| 验收项 | 任务 |
| --- | --- |
| AI SDK 承担 Provider、Tool Calling、多 Step Loop | 3、7 |
| 首轮只暴露 `skill_load`，加载后开放白名单 | 4 |
| Skill 不跨 Run 泄漏 | 4 |
| 权限拒绝不执行 Handler | 5 |
| Timeout、截断和审计可测试 | 5 |
| Go 是持久化事实源 | 6 |
| Gateway 不直连数据库 | 7 |
| 客户端断线不终止 Run，重连可重放 | 7 |
| React 使用 `@ai-sdk/react`，Tool 历史按 ID 合并 | 8 |
| Session、Today、Docs 不回归 | 8、9 |
| 自写 Provider、Tool Loop、SSE Parser 退出主路径 | 9 |
| 三个包可通过 Changesets 发布 | 1、9 |

## Release Order

1. `@craftingtable/agent-protocol@0.1.0`
2. `@craftingtable/agent@0.1.0`
3. `@craftingtable/agent-react@0.1.0`

发布前执行：

```powershell
& 'D:\nodejs\pnpm.cmd' build:packages
& 'D:\nodejs\pnpm.cmd' pack --recursive --filter "./packages/*"
```

Expected: tarball 只包含 `dist`、`package.json`、`README.md` 和 `LICENSE`；
不包含 Gateway、Provider、测试源码或本地环境文件。
