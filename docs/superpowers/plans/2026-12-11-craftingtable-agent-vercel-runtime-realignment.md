# CraftingTable Agent Vercel Runtime Realignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 CraftingTable Agent 的生产主循环直接迁移到 Vercel AI SDK `ToolLoopAgent`，同时保留现有 Go 持久化、`AgentEvent` SSE、React UI 和阻塞式 `ask_question`。

**Architecture:** `ToolLoopAgent` 负责模型、工具调用和多 Step 循环；CraftingTable 保留 Run 生命周期、ToolRegistry 执行管道、Skill 策略、Go Store Adapter 和 SSE 协议。Runtime 将 AI SDK stream parts 与 Tool 生命周期桥接为现有 `AgentEvent`，用 `prepareStep/activeTools` 渐进暴露 Skill 工具。

**Tech Stack:** TypeScript 5.9、Node.js 24、React 19、Zod 3.25、Vercel AI SDK 7.1.4、`@ai-sdk/openai-compatible` 3.0.104、Vitest 3、Playwright、Go 1.24、SQLite。

**Spec:** `docs/superpowers/specs/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md`

## Global Constraints

- 精确版本：`ai@7.1.4`、`@ai-sdk/openai-compatible@3.0.104`。
- Node.js 保持 `>=24`，不跟随 AI SDK 的更低最低版本。
- Go 是 Session、Message、Run、Step、ToolInvocation 的唯一持久化事实源。
- 前端继续消费 CraftingTable `AgentEvent` SSE，不迁移到 `UIMessage`、`useChat` 或 `@ai-sdk/react`。
- 保留现有 `run-start`、`step-*`、`text-*`、`reasoning-*`、`skill-*`、`tool-*`、`usage`、`error`、`run-finish` 事件契约。
- 每个 Run 创建独立 `ToolLoopAgent`，不得跨 Run 复用 active Skill、tool-call 计数、invocation ID 或 repair 状态。
- `toolCallConcurrency` 固定为 `1`。
- 默认 `maxSteps = 8`、`maxToolCalls = 16`、`maxActiveSkills = 1`。
- Skill 工具名统一使用标准 `loadSkill`。
- `ask_question` 的模型可见 Schema 保持单一扁平 object，顶层不得出现 `anyOf`。
- ToolInvocation 必须先持久化 `running`，再执行副作用。
- 浏览器包不得依赖 `ai`、`@ai-sdk/openai-compatible`、Node API 或 Tool Handler。
- `@craftingtable/agent-protocol`、`agent-tools`、`agent-skills` 不依赖 `ai`。
- API Key 只从 `CRAFTINGTABLE_AGENT_API_KEY` 读取，不进入 URL、SSE、数据库或错误详情。
- 所有文档和源码使用 LF。
- 不修改已应用的数据库迁移；本计划不新增迁移。
- 不删除历史 `agent-model` 包；只把生产 Gateway 从该包解绑。
- 提交信息使用 `type(scope): summary`。

## Review Focus

- `ask_question` 在阻塞等待答案前，Gateway 必须已经发出 `tool-start`，否则问题卡片无法出现。由 Task 3 固定。
- MiMo 把 boolean、array 或 object 写成 JSON 字符串时，只能做一次确定性修复；修复失败必须把错误反馈给模型。由 Task 5 固定。
- `prepareStep.activeTools` 第一轮只能暴露 `loadSkill` 与 `ask_question`；Skill 激活后的下一步才暴露白名单工具。由 Task 4 固定。
- `finishToolInvocation` 必须使用 Go 返回并持久化的 Tool Step ID，而不是模型 Step ID。由 Task 3 和 Task 7 固定。
- 客户端首个 SSE chunk 后断开不能让 Run 取消；Run 是否取消只由显式 AbortSignal 决定。由 Task 7 固定。
- 只有 reasoning、没有 text，或 stream 没有终态时，仍必须写确定终态。由 Task 2 和 Task 7 固定。

## File Structure

```text
packages/agent-core/src/
  ai/
    eventQueue.ts
    instructions.ts
    skills.ts
    toolAdapter.ts
    toolCallRepair.ts
    toolLoopRuntime.ts
  engine.ts
  run.ts
  store.ts
  policies.ts
  core.test.ts
  ai/*.test.ts

packages/agent-core/package.json

apps/agent-gateway/src/
  config.ts
  provider.ts
  main.ts
  runtime/builtin.ts
  runtime/builtin.test.ts
  provider.test.ts
  server.test.ts
  tools/askQuestion.test.ts

apps/agent-gateway/package.json

tests/unit/sdk/package-boundaries.test.ts
scripts/agentRuntimeRealEval.mjs
package.json
```

---

### Task 1: 固定依赖、需求与包边界

**Files:**
- Modify: `docs/requirements.md`
- Create: `docs/superpowers/specs/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md`
- Create: `docs/superpowers/plans/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md`
- Modify: `docs/superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md`
- Modify: `tests/unit/sdk/package-boundaries.test.ts`
- Modify: `packages/agent-core/package.json`
- Modify: `apps/agent-gateway/package.json`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: 已确认的 AG-16 设计。
- Produces: `@craftingtable/agent-core` 可依赖 `ai@7.1.4`；Gateway 可依赖 `ai@7.1.4` 和 `@ai-sdk/openai-compatible@3.0.104`；其他 runtime 包保持隔离。

- [ ] **Step 1: 写失败的包边界测试**

把 `tests/unit/sdk/package-boundaries.test.ts` 中“禁止所有 runtime 包导入 AI SDK”的测试替换为以下边界测试：

```ts
it("allows AI SDK only in the server runtime and gateway", () => {
  const core = readManifest("packages", "agent-core");
  const gateway = readManifest("apps", "agent-gateway");
  const isolatedPackages = [
    readManifest("packages", "agent-protocol"),
    readManifest("packages", "agent-tools"),
    readManifest("packages", "agent-skills"),
    readManifest("packages", "agent-react"),
  ];

  expect(core.dependencies).toMatchObject({
    ai: "7.1.4",
  });
  expect(gateway.dependencies).toMatchObject({
    ai: "7.1.4",
    "@ai-sdk/openai-compatible": "3.0.104",
  });

  for (const manifest of isolatedPackages) {
    const allDependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    };
    expect(allDependencies).not.toHaveProperty("ai");
    expect(allDependencies).not.toHaveProperty("@ai-sdk/openai-compatible");
    expect(allDependencies).not.toHaveProperty("@ai-sdk/react");
  }
});
```

同时保留并收紧浏览器协议测试：

```ts
it("keeps protocol and react packages browser-safe", () => {
  for (const path of ["packages/agent-protocol", "packages/agent-react"]) {
    const manifest = readManifest(path);
    const allDependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    };
    expect(allDependencies).not.toHaveProperty("ai");
    expect(allDependencies).not.toHaveProperty("@ai-sdk/openai-compatible");
  }
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm check:boundaries
```

Expected: FAIL，`agent-core` 和 `agent-gateway` 尚未声明 AI SDK 依赖。

- [ ] **Step 3: 安装精确版本**

Run:

```powershell
pnpm --filter @craftingtable/agent-core add ai@7.1.4
pnpm --filter @craftingtable/agent-gateway add ai@7.1.4 @ai-sdk/openai-compatible@3.0.104
```

Expected: `packages/agent-core/package.json`、`apps/agent-gateway/package.json` 和 `pnpm-lock.yaml` 更新；`ai` 仍只允许出现在这两个包。

- [ ] **Step 4: 更新需求与历史设计状态**

确认 `docs/requirements.md` 包含：

```markdown
| AG-16 | Agent 主循环直接迁移到 Vercel AI SDK `ToolLoopAgent`，采用标准 `loadSkill`、`prepareStep/activeTools` 动态工具暴露和工具调用修复 | P0 | 待实现 | `docs/superpowers/specs/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md`、`docs/superpowers/plans/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md` |
```

确认反向索引同时包含新设计和新计划；旧 source-runtime 设计顶部保留“主循环选型已被取代”的说明。

- [ ] **Step 5: 运行文档与边界检查**

Run:

```powershell
pnpm check:boundaries
git diff --check
```

Expected: 两条命令均通过，`git diff --check` 无输出。

- [ ] **Step 6: 提交**

```powershell
git add docs/requirements.md docs/superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md docs/superpowers/specs/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md docs/superpowers/plans/2026-12-11-craftingtable-agent-vercel-runtime-realignment.md tests/unit/sdk/package-boundaries.test.ts packages/agent-core/package.json apps/agent-gateway/package.json pnpm-lock.yaml
git commit -m "docs(agent): plan vercel runtime migration"
```

---

### Task 2: 建立 AI SDK ToolLoopAgent 与事件桥

**Files:**
- Create: `packages/agent-core/src/ai/eventQueue.ts`
- Create: `packages/agent-core/src/ai/toolLoopRuntime.ts`
- Create: `packages/agent-core/src/ai/eventQueue.test.ts`
- Create: `packages/agent-core/src/ai/toolLoopRuntime.test.ts`
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `packages/agent-core/src/run.ts`
- Modify: `packages/agent-core/src/index.ts`
- Modify: `packages/agent-core/src/core.test.ts`

**Interfaces:**
- Consumes: `LanguageModel` from `ai`；现有 `AgentRunStore`、`AgentEventFactory`、`AgentPolicies`。
- Produces:

```ts
export type AgentEventQueue = {
  push(event: AgentEvent): void;
  close(): void;
  fail(error: unknown): void;
  [Symbol.asyncIterator](): AsyncIterator<AgentEvent>;
};

export function createAgentEventQueue(): AgentEventQueue;

export function createToolLoopAgentRun(options: {
  model: LanguageModel;
  store: AgentRunStore;
  policies: AgentPolicies;
  events: AgentEventFactory;
  runId: string;
  input: AgentRunInput;
  signal: AbortSignal;
  idFactory(prefix: string): string;
  now(): Date;
}): AsyncIterable<AgentEvent>;
```

- [ ] **Step 1: 写事件队列失败测试**

在 `eventQueue.test.ts` 写入：

```ts
import { expect, it } from "vitest";
import { createAgentEventQueue } from "./eventQueue";

it("wakes a waiting consumer when a concurrent producer pushes", async () => {
  const queue = createAgentEventQueue();
  const iterator = queue[Symbol.asyncIterator]();
  const waiting = iterator.next();

  queue.push({ type: "text-delta" } as never);
  queue.close();

  await expect(waiting).resolves.toMatchObject({
    done: false,
    value: { type: "text-delta" },
  });
  await expect(iterator.next()).resolves.toMatchObject({ done: true });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/eventQueue.test.ts
```

Expected: FAIL，`./eventQueue` 不存在。

- [ ] **Step 3: 实现事件队列**

`createAgentEventQueue()` 必须：

- 使用数组保存尚未消费的 `AgentEvent`。
- 使用 `waiters` 数组唤醒 `next()`。
- `push()` 在队列已关闭或失败后抛错。
- `close()` 只关闭一次。
- `fail(error)` 先清空阻塞 waiter，再让后续 `next()` reject。
- 支持生产者在工具 `execute` 内立即 push，消费者无需等待下一个 AI SDK chunk。

- [ ] **Step 4: 写最小无工具 Run 测试**

在 `toolLoopRuntime.test.ts` 定义通用 stream helper：

```ts
function streamFrom<T>(parts: readonly T[]): ReadableStream<T> {
  return new ReadableStream<T>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
      }
      controller.close();
    },
  });
}
```

测试：

```ts
it("runs a no-tool model through ToolLoopAgent and emits existing events", async () => {
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: streamFrom([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "text-1" },
        { type: "text-delta", id: "text-1", delta: "hello" },
        { type: "text-end", id: "text-1" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: {
              total: 2,
              noCache: 2,
              cacheRead: undefined,
              cacheWrite: undefined,
            },
            outputTokens: {
              total: 1,
              text: 1,
              reasoning: undefined,
            },
          },
          providerMetadata: {},
        },
      ]),
    }),
  });
  const store = new RecordingStore();
  const core = createAgentCore({
    model,
    tools: new ToolRegistry(),
    store,
    now: () => new Date("2026-12-11T00:00:00.000Z"),
    idFactory: (prefix) => `${prefix}-1`,
  });

  const events = await collect(
    core.run({
      sessionId: "session-1",
      runId: "run-1",
      userMessage: "hello",
    }),
  );

  expect(events.map((event) => event.type)).toEqual([
    "run-start",
    "step-start",
    "text-start",
    "text-delta",
    "text-end",
    "usage",
    "step-finish",
    "run-finish",
  ]);
  expect(events.at(-1)?.data).toMatchObject({ status: "completed" });
});
```

从 `ai/test` 导入 `MockLanguageModelV4`。

- [ ] **Step 5: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/toolLoopRuntime.test.ts
```

Expected: FAIL，`createToolLoopAgentRun` 尚未实现。

- [ ] **Step 6: 实现最小 ToolLoopAgent runtime**

`createAgentCore` 的 `model` 类型改为 `LanguageModel`。`engine.ts` 只保留：

- `createAgentCore(options)`。
- Run 创建与 `run-start`。
- 调用 `createToolLoopAgentRun()`。
- 终态持久化与 `run-finish`。

`toolLoopRuntime.ts` 创建：

```ts
const agent = new ToolLoopAgent({
  model: options.model,
  instructions,
  tools: {},
  stopWhen: isStepCount(options.policies.maxSteps),
  toolCallConcurrency: 1,
  maxRetries: options.policies.modelRetries,
  onStepStart: async ({ stepNumber }) => {
    const stepId = options.idFactory(`step-${stepNumber}`);
    state.currentStep = { stepId, stepNumber };
    await options.store.startStep({
      runId: options.runId,
      stepId,
      kind: "model",
      index: stepNumber,
      createdAt: options.now().toISOString(),
    });
    queue.push(events.create(
      "step-start",
      { kind: "model", index: stepNumber },
      { stepId },
    ));
  },
  onStepEnd: async ({ stepNumber, finishReason, text, reasoningText }) => {
    const step = state.currentStep!;
    await options.store.finishStep({
      runId: options.runId,
      stepId: step.stepId,
      kind: "model",
      index: stepNumber,
      status: "completed",
      assistantText: text,
      reasoningText,
      finishReason,
      finishedAt: options.now().toISOString(),
    });
    queue.push(events.create(
      "step-finish",
      { kind: "model", finishReason },
      { stepId: step.stepId },
    ));
  },
});
```

消费 `result.stream` 并将 text、reasoning、tool part、usage、finish、abort、error 映射为现有事件。忽略无关 metadata、raw 和 ping part。

- [ ] **Step 7: 处理无输出与中止终态**

测试必须覆盖：

```ts
it("fails deterministically when the stream ends without a finish", async () => {
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: streamFrom([
        { type: "stream-start", warnings: [] },
      ]),
    }),
  });

  const events = await collect(
    createAgentCore({
      model,
      tools: new ToolRegistry(),
      store: new RecordingStore(),
    }).run({
      sessionId: "session-1",
      runId: "run-1",
      userMessage: "hello",
    }),
  );

  expect(events.at(-1)?.data).toMatchObject({
    status: "failed",
    error: { code: "RUNTIME_NO_TERMINAL_STATE" },
  });
});

it("maps an abort signal to cancelled", async () => {
  const controller = new AbortController();
  controller.abort();
  const model = new MockLanguageModelV4();
  const events = await collect(
    createAgentCore({
      model,
      tools: new ToolRegistry(),
      store: new RecordingStore(),
    }).run(
      { sessionId: "session-1", runId: "run-1", userMessage: "hello" },
      { signal: controller.signal },
    ),
  );

  expect(events.at(-1)?.data).toMatchObject({
    status: "cancelled",
  });
});
```

- [ ] **Step 8: 运行聚焦测试**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/eventQueue.test.ts packages/agent-core/src/ai/toolLoopRuntime.test.ts
pnpm typecheck
```

Expected: 两组测试和 TypeScript 检查通过。

- [ ] **Step 9: 提交**

```powershell
git add packages/agent-core/src/ai/eventQueue.ts packages/agent-core/src/ai/eventQueue.test.ts packages/agent-core/src/ai/toolLoopRuntime.ts packages/agent-core/src/ai/toolLoopRuntime.test.ts packages/agent-core/src/engine.ts packages/agent-core/src/run.ts packages/agent-core/src/index.ts packages/agent-core/src/core.test.ts
git commit -m "feat(agent): run core through vercel tool loop"
```

---

### Task 3: 迁移 ToolRegistry 并保留副作用前持久化

**Files:**
- Create: `packages/agent-core/src/ai/toolAdapter.ts`
- Create: `packages/agent-core/src/ai/toolAdapter.test.ts`
- Modify: `packages/agent-core/src/ai/toolLoopRuntime.ts`
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `packages/agent-core/src/core.test.ts`
- Modify: `apps/agent-gateway/src/tools/askQuestion.test.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.test.ts`

**Interfaces:**
- Consumes: `ToolRegistry`、`executeTool()`、`AgentRunStore`、Run event queue。
- Produces:

```ts
export type RunToolState = {
  readonly runId: string;
  readonly sessionId: string;
  readonly permissions: readonly string[];
  currentStepId: string;
  currentStepNumber: number;
  toolCallCount: number;
  fatalError?: AgentError;
  readonly invocationIds: Map<string, string>;
  readonly handledToolCallIds: Set<string>;
};

export function createAiSdkTools(options: {
  registry: ToolRegistry;
  store: AgentRunStore;
  state: RunToolState;
  queue: AgentEventQueue;
  events: AgentEventFactory;
  signal: AbortSignal;
  policies: AgentPolicies;
  idFactory(prefix: string): string;
  now(): Date;
  activeTools(): readonly string[];
  resolveSkillMetadata(toolName: string): {
    skillName: string;
    skillVersion: string;
  };
}): ToolSet;
```

- [ ] **Step 1: 写副作用顺序失败测试**

在测试文件顶部定义最小 Store：

```ts
class RecordingStore implements AgentRunStore {
  readonly log: string[] = [];

  async createRun() {}
  async startStep() {}
  async finishStep() {}
  async startToolInvocation() {
    this.log.push("start");
  }
  async finishToolInvocation() {
    this.log.push("finish");
  }
  async finishRun() {}
}
```

在 `toolAdapter.test.ts` 写：

```ts
it("persists the tool invocation before executing the tool", async () => {
  const order: string[] = [];
  const store = new RecordingStore();
  store.startToolInvocation = async () => {
    order.push("start");
  };
  store.finishToolInvocation = async () => {
    order.push("finish");
  };
  const tool = defineTool({
    name: "today_search",
    version: "1.0.0",
    description: "Search today",
    inputSchema: z.object({ query: z.string() }),
    sideEffect: false,
    idempotent: true,
    execute: async () => {
      order.push("execute");
      return { items: [] };
    },
  });
  const tools = createAiSdkTools({
    registry: new ToolRegistry([tool]),
    store,
    state: {
      runId: "run-1",
      sessionId: "session-1",
      permissions: [],
      currentStepId: "step-0",
      currentStepNumber: 0,
      toolCallCount: 0,
      invocationIds: new Map(),
      handledToolCallIds: new Set(),
    },
    queue: createAgentEventQueue(),
    events: eventFactory(),
    signal: new AbortController().signal,
    policies: DEFAULT_AGENT_POLICIES,
    idFactory: (prefix) => `${prefix}-fixed`,
    now: () => new Date("2026-12-11T00:00:00.000Z"),
  });

  await tools.today_search.execute!(
    { query: "today" },
    { toolCallId: "call-1", messages: [], abortSignal: new AbortController().signal },
  );

  expect(order).toEqual(["start", "execute", "finish"]);
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/toolAdapter.test.ts
```

Expected: FAIL，`createAiSdkTools` 不存在。

- [ ] **Step 3: 实现 Tool Adapter**

每个 Tool 使用 AI SDK `tool()` 创建：

```ts
const aiTool = tool({
  description: definition.description,
  inputSchema: definition.inputSchema,
  execute: async (input, execution) => {
    if (!state.currentStepId) {
      throw new Error("Tool executed without an active Step");
    }

    state.toolCallCount += 1;
    if (state.toolCallCount > policies.maxToolCalls) {
      state.fatalError = runtimeError(
        "RUNTIME_MAX_TOOL_CALLS",
        `Run exceeded maxToolCalls=${policies.maxToolCalls}`,
      );
      return { error: state.fatalError };
    }

    const providerCallId = execution.toolCallId;
    const invocationId =
      state.invocationIds.get(providerCallId) ??
      idFactory(`tool-${state.currentStepNumber}-${providerCallId}`);
    state.invocationIds.set(providerCallId, invocationId);
    state.handledToolCallIds.add(providerCallId);

    await store.startToolInvocation({
      invocationId,
      runId: state.runId,
      stepId: state.currentStepId,
      providerCallId,
      toolName: definition.name,
      toolVersion: definition.version,
      ...options.resolveSkillMetadata(definition.name),
      arguments: input,
    });

    queue.push(events.create(
      "tool-start",
      {
        invocationId,
        providerCallId,
        toolName: definition.name,
        toolVersion: definition.version,
        ...options.resolveSkillMetadata(definition.name),
        arguments: input,
      },
      { stepId: state.currentStepId },
    ));

    const result = await executeTool({
      registry,
      toolName: definition.name,
      input,
      context: {
        runId: state.runId,
        sessionId: state.sessionId,
        stepId: state.currentStepId,
        invocationId,
        providerCallId,
        permissions: state.permissions,
      },
      signal: execution.abortSignal ?? signal,
      activeTools: options.activeTools(),
      grantedPermissions: state.permissions,
    });

    await store.finishToolInvocation({
      invocationId,
      runId: state.runId,
      stepId: state.currentStepId,
      providerCallId,
      toolName: result.toolName,
      status: result.isError
        ? result.error?.code === "TOOL_CANCELLED"
          ? "cancelled"
          : "failed"
        : "completed",
      ...(result.isError
        ? { error: toAgentError(result) }
        : { result: result.output }),
      isError: result.isError,
      truncated: result.truncated,
      encodedBytes: result.encodedBytes,
      durationMs: result.durationMs,
      finishedAt: now().toISOString(),
    });

    const eventType = result.isError ? "tool-error" : "tool-result";
    queue.push(events.create(
      eventType,
      result.isError
        ? {
            invocationId,
            error: toAgentError(result),
            truncated: result.truncated,
            encodedBytes: result.encodedBytes,
          }
        : {
            invocationId,
            result: result.output ?? null,
            truncated: result.truncated,
            encodedBytes: result.encodedBytes,
          },
      { stepId: state.currentStepId },
    ));

    if (
      result.error?.code === "TOOL_CANCELLED" ||
      result.error?.code === "TOOL_PERMISSION_DENIED"
    ) {
      state.fatalError = toAgentError(result);
    }

    return result.isError
      ? { error: toAgentError(result) }
      : result.output ?? null;
  },
});
```

其中：

```ts
function toAgentError(result: ToolExecutionResult): AgentError {
  return result.error
    ? {
        code: result.error.code,
        kind: "tool",
        message: result.error.message,
        retryable: result.error.retryable,
      }
    : {
        code: "TOOL_EXECUTION_FAILED",
        kind: "tool",
        message: `Tool ${result.toolName} failed`,
        retryable: false,
      };
}
```

- [ ] **Step 4: 保证 `ask_question` 立即可见**

增加测试：

```ts
it("emits tool-start before a blocking tool resolves", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tools = createAiSdkTools({
    registry: new ToolRegistry([
      defineTool({
        name: "ask_question",
        version: "1.0.0",
        description: "Ask",
        inputSchema: z.object({ question: z.string() }),
        timeoutMs: null,
        sideEffect: false,
        idempotent: false,
        execute: async () => {
          await blocked;
          return { status: "skipped" };
        },
      }),
    ]),
    store: new RecordingStore(),
    state: runToolState(),
    queue,
    events: eventFactory(),
    signal: new AbortController().signal,
    policies: DEFAULT_AGENT_POLICIES,
    idFactory: (prefix) => `${prefix}-fixed`,
    now: () => new Date("2026-12-11T00:00:00.000Z"),
  });

  const execution = tools.ask_question.execute!(
    { question: "Continue?" },
    { toolCallId: "call-1", messages: [], abortSignal: new AbortController().signal },
  );
  const first = await queue[Symbol.asyncIterator]().next();

  expect(first.value.type).toBe("tool-start");
  release();
  await execution;
});
```

Expected: first queue item is `tool-start` while `execute` is still blocked.

- [ ] **Step 5: 处理 AI SDK 在 `execute` 前产生的 invalid input**

在 `toolLoopRuntime.ts` 的 stream bridge 中处理 `tool-error` part：

- 如果 `state.handledToolCallIds` 已包含 `toolCallId`，说明 Tool Adapter 已负责持久化和事件，忽略重复 part。
- 否则记录 failed ToolInvocation：
  - 生成稳定 `invocationId`。
  - `startToolInvocation`。
  - `finishToolInvocation`，错误码为 `TOOL_INVALID_ARGUMENTS`。
  - 只发出 `tool-error`，不执行 Tool。

- [ ] **Step 6: 运行 Tool Adapter 测试**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/toolAdapter.test.ts packages/agent-core/src/core.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/runtime/builtin.test.ts
```

Expected: PASS；副作用顺序为 `start -> execute -> finish`，`ask_question` 在阻塞时已经发出 `tool-start`。

- [ ] **Step 7: 提交**

```powershell
git add packages/agent-core/src/ai/toolAdapter.ts packages/agent-core/src/ai/toolAdapter.test.ts packages/agent-core/src/ai/toolLoopRuntime.ts packages/agent-core/src/engine.ts packages/agent-core/src/core.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/runtime/builtin.test.ts
git commit -m "feat(agent): bridge tool registry into ai sdk"
```

---

### Task 4: 用 `loadSkill` 和 `prepareStep` 实现渐进式 Skill

**Files:**
- Create: `packages/agent-core/src/ai/instructions.ts`
- Create: `packages/agent-core/src/ai/skills.ts`
- Create: `packages/agent-core/src/ai/skills.test.ts`
- Modify: `packages/agent-core/src/ai/toolLoopRuntime.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/builtins/skill-load.ts`
- Modify: `packages/agent-core/src/core.test.ts`
- Modify: `packages/agent-skills/src/types.ts`
- Modify: `packages/agent-skills/src/registry.ts`
- Modify: `packages/agent-skills/src/skills.test.ts`

**Interfaces:**
- Consumes: `SkillRegistry`、`ToolRegistry`、Run event queue。
- Produces:

```ts
export type RunSkillState = {
  readonly activeSkills: SkillDefinition[];
  readonly maxActiveSkills: number;
};

export function createRunSkillState(options: {
  maxActiveSkills: number;
}): RunSkillState;

export function buildSkillCatalog(registry: SkillRegistry): string;

export function buildInstructions(options: {
  base?: string;
  catalog?: string;
  activeSkills: readonly SkillDefinition[];
}): string | undefined;

export function createLoadSkillTool(options: {
  registry: SkillRegistry;
  state: RunSkillState;
  queue: AgentEventQueue;
  events: AgentEventFactory;
  stepId(): string;
  idFactory(prefix: string): string;
}): Tool | undefined;

export function createLoadSkillInputSchema(
  registry: SkillRegistry,
): z.ZodType<{ name: string }>;

export function buildActiveToolNames(options: {
  registeredTools: readonly string[];
  skillsEnabled: boolean;
  state: RunSkillState;
}): string[];
```

- [ ] **Step 1: 写失败的 Skill catalog 与 activeTools 测试**

在 `skills.test.ts` 写：

```ts
it("exposes only loadSkill and ask_question before activation", () => {
  const tools = new ToolRegistry([
    namedTool("today_search"),
    namedTool("ask_question"),
  ]);
  const skills = new SkillRegistry().register(
    {
      name: "today",
      title: "Today",
      description: "Read tasks and events.",
      version: "1.0.0",
      instructions: "Use today_search.",
      allowedTools: ["today_search"],
      enabled: true,
    },
    tools,
  );

  expect(
    buildActiveToolNames({
      registeredTools: tools.list().map((tool) => tool.name),
      skillsEnabled: true,
      state: createRunSkillState({ maxActiveSkills: 1 }),
    }),
  ).toEqual(["ask_question", "loadSkill"]);

  expect(buildSkillCatalog(skills)).toContain("- today: Today");
  expect(buildSkillCatalog(skills)).toContain("Read tasks and events.");
});

it("exposes allowed tools after activation and hides loadSkill at the limit", () => {
  const state = createRunSkillState({ maxActiveSkills: 1 });
  state.activeSkills.push({
    name: "today",
    title: "Today",
    description: "Read tasks and events.",
    version: "1.0.0",
    instructions: "Use today_search.",
    allowedTools: ["today_search"],
    enabled: true,
  });

  expect(
    buildActiveToolNames({
      registeredTools: ["today_search", "ask_question"],
      skillsEnabled: true,
      state,
    }),
  ).toEqual(["ask_question", "today_search"]);
});
```

- [ ] **Step 2: 写失败的 `loadSkill` 幂等与 enum 测试**

```ts
it("constrains loadSkill names to enabled skills", () => {
  const schema = createLoadSkillInputSchema(todaySkillRegistry());

  expect(
    schema.safeParse({ name: "missing" }).success,
  ).toBe(false);
  expect(schema.safeParse({ name: "today" }).success).toBe(true);
});

it("loads a skill once and emits one skill-loaded event", async () => {
  const queue = createAgentEventQueue();
  const state = createRunSkillState({ maxActiveSkills: 1 });
  const loadSkillTool = createLoadSkillTool({
    registry: todaySkillRegistry(),
    state,
    queue,
    events: eventFactory(),
    stepId: () => "step-0",
    idFactory: (prefix) => `${prefix}-fixed`,
  })!;

  const first = await loadSkillTool.execute!(
    { name: "today" },
    { toolCallId: "call-1", messages: [], abortSignal: new AbortController().signal },
  );
  const second = await loadSkillTool.execute!(
    { name: "today" },
    { toolCallId: "call-2", messages: [], abortSignal: new AbortController().signal },
  );
  const events = await drain(queue);

  expect(first).toMatchObject({ ok: true, skillName: "today" });
  expect(second).toEqual(first);
  expect(state.activeSkills).toHaveLength(1);
  expect(events.filter((event) => event.type === "skill-loaded")).toHaveLength(1);
});
```

- [ ] **Step 3: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/skills.test.ts
```

Expected: FAIL，新 Skill helper 与 `loadSkill` 不存在。

- [ ] **Step 4: 实现 Skill catalog 与 instructions**

系统指令拼接：

```ts
export function buildInstructions(options: {
  base?: string;
  catalog?: string;
  activeSkills: readonly SkillDefinition[];
}): string | undefined {
  const sections = [
    options.base?.trim(),
    options.catalog?.trim(),
    ...options.activeSkills.map((skill) =>
      [
        `Activated Skill: ${skill.name}@${skill.version}`,
        skill.instructions,
      ].join("\n"),
    ),
  ].filter((value): value is string => Boolean(value));

  return sections.length === 0 ? undefined : sections.join("\n\n");
}
```

Catalog 只包含：

```text
- <name>: <title>
  <description>
```

不得包含完整 `instructions`、Secret 或 Tool 参数 Schema。

- [ ] **Step 5: 实现标准 `loadSkill` Tool**

Tool 名固定为：

```ts
export const LOAD_SKILL_TOOL_NAME = "loadSkill";
```

输入 Schema：

```ts
z.object({
  name: z.enum(enabledSkillNames as [string, ...string[]]),
});
```

执行流程：

1. 发出 `skill-load-start`。
2. 如果 Skill 已激活，直接返回同一结果，不重复 push `skill-loaded`。
3. 如果 active 数达到 `maxActiveSkills`，发出 `skill-load-error`，返回可恢复错误。
4. 调用现有 `loadSkill(registry, name)`。
5. 激活后 push `skill-loaded`。
6. 返回 instructions、version、allowedTools。

- [ ] **Step 6: 用 `prepareStep` 连接 Skill 状态**

`ToolLoopAgent` 创建时：

```ts
prepareStep: async () => ({
  instructions: buildInstructions({
    base: options.instructions,
    catalog,
    activeSkills: skillState.activeSkills,
  }),
  activeTools: buildActiveToolNames({
    registeredTools,
    skillsEnabled,
    state: skillState,
  }),
}),
```

首轮 `activeTools` 不含 Skill 白名单；`loadSkill.execute()` 更新
`skillState` 后，下一步 `prepareStep` 才返回新工具。

- [ ] **Step 7: 更新保留工具名与旧常量**

- 将 `RESERVED_SKILL_TOOL` 更新为 `loadSkill`。
- `builtins/skill-load.ts` 改为兼容导出 `LOAD_SKILL_TOOL_NAME`，
  不再参与生产工具 Schema 生成。
- 删除 `context.ts` 的自写 `zodToJsonSchema()`、`buildModelToolList()` 和
  `skillLoadModelTool`。
- `context.ts` 只保留仍被测试或其他包使用的纯 helper；没有引用时删除文件并
  更新 `index.ts`。

- [ ] **Step 8: 运行 Skill 与 Core 测试**

Run:

```powershell
pnpm vitest run packages/agent-core/src/ai/skills.test.ts packages/agent-core/src/core.test.ts packages/agent-skills/src/skills.test.ts
pnpm typecheck
```

Expected: PASS；首轮工具仅为 `loadSkill` 与 `ask_question`，激活后的下一步出现白名单工具。

- [ ] **Step 9: 提交**

```powershell
git add packages/agent-core/src/ai/instructions.ts packages/agent-core/src/ai/skills.ts packages/agent-core/src/ai/skills.test.ts packages/agent-core/src/ai/toolLoopRuntime.ts packages/agent-core/src/context.ts packages/agent-core/src/builtins/skill-load.ts packages/agent-core/src/core.test.ts packages/agent-skills/src/types.ts packages/agent-skills/src/registry.ts packages/agent-skills/src/skills.test.ts
git commit -m "feat(agent): load skills through active tools"
```

---

### Task 5: 固定 `ask_question` Schema 与 Tool Call Repair

**Files:**
- Create: `packages/agent-core/src/ai/toolCallRepair.ts`
- Create: `packages/agent-core/src/ai/toolCallRepair.test.ts`
- Modify: `packages/agent-core/src/ai/toolLoopRuntime.ts`
- Modify: `apps/agent-gateway/src/questions/schema.ts`
- Modify: `apps/agent-gateway/src/questions/schema.test.ts`
- Modify: `apps/agent-gateway/src/tools/askQuestion.ts`
- Modify: `apps/agent-gateway/src/tools/askQuestion.test.ts`

**Interfaces:**
- Consumes: AI SDK `repairToolCall`、Tool `inputSchema`、`ask_question` 扁平 object。
- Produces:

```ts
export type ToolInputRepairResult =
  | { ok: true; input: unknown }
  | { ok: false; failurePath?: string };

export function repairKnownToolInput(options: {
  toolName: string;
  input: unknown;
  schema: z.ZodType;
}): ToolInputRepairResult;

export function createRepairToolCall(options: {
  schemas: Record<string, z.ZodType>;
  repairedCallIds: Set<string>;
}): ToolCallRepairFunction;
```

- [ ] **Step 1: 写失败的扁平 Schema 测试**

在 `askQuestion.test.ts` 增加：

```ts
import { ToolLoopAgent, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { askQuestionModelSchema } from "../questions/schema";

function streamFrom<T>(parts: readonly T[]): ReadableStream<T> {
  return new ReadableStream<T>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
      }
      controller.close();
    },
  });
}

it("exposes ask_question as one flat object schema", () => {
  const askQuestionTool = tool({
    description: "Ask one blocking question.",
    inputSchema: askQuestionModelSchema,
    execute: async () => ({ status: "skipped" }),
  });
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: streamFrom([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "text-1" },
        { type: "text-delta", id: "text-1", delta: "later" },
        { type: "text-end", id: "text-1" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: {
              total: 1,
              noCache: 1,
              cacheRead: undefined,
              cacheWrite: undefined,
            },
            outputTokens: {
              total: 1,
              text: 1,
              reasoning: undefined,
            },
          },
          providerMetadata: {},
        },
      ]),
    }),
  });
  const agent = new ToolLoopAgent({
    model,
    tools: { ask_question: askQuestionTool },
    activeTools: ["ask_question"],
  });
  const result = agent.stream({
    toolChoice: { type: "tool", toolName: "ask_question" },
    prompt: "ask",
  });
  await result.consumeStream();

  const schema = model.doStreamCalls[0]?.tools?.find(
    (candidate) => candidate.name === "ask_question",
  )?.inputSchema as {
    type?: string;
    anyOf?: unknown;
    properties?: Record<string, unknown>;
  };

  expect(schema.type).toBe("object");
  expect(schema.anyOf).toBeUndefined();
  expect(schema.properties).toMatchObject({
    question: { type: "string" },
    type: {
      type: "string",
      enum: ["text", "single_select", "multi_select"],
    },
    allowCustom: { type: "boolean" },
    options: { type: "array" },
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts
```

Expected: FAIL，Tool 使用 `z.preprocess()` 包装，或测试无法证明顶层为 object。

- [ ] **Step 3: 拆分模型 Schema 与执行归一化**

`apps/agent-gateway/src/questions/schema.ts` 增加：

```ts
export const askQuestionModelSchema = askQuestionObjectSchema;

export function normalizeAskQuestionInput(
  input: z.infer<typeof askQuestionModelSchema>,
): AskQuestionInput {
  if (input.type === "text") {
    const {
      options: _options,
      minSelections: _minSelections,
      maxSelections: _maxSelections,
      ...textQuestion
    } = input;
    return askQuestionInputSchema.parse(textQuestion);
  }
  return askQuestionInputSchema.parse(input);
}
```

`createAskQuestionTool()` 使用 `askQuestionModelSchema`，并在 execute 内先调用
`normalizeAskQuestionInput(input)`。

- [ ] **Step 4: 写失败的字符串化输入修复测试**

在 `toolCallRepair.test.ts` 写：

```ts
it("repairs known JSON-stringified fields before model retry", () => {
  const schema = z.object({
    question: z.string(),
    allowCustom: z.boolean(),
    options: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
      }),
    ),
  });

  expect(
    repairKnownToolInput({
      toolName: "ask_question",
      schema,
      input: {
        question: "继续吗？",
        allowCustom: "true",
        options:
          '[{"id":"continue","label":"继续"},{"id":"stop","label":"停止"}]',
      },
    }),
  ).toEqual({
    ok: true,
    input: {
      question: "继续吗？",
      allowCustom: true,
      options: [
        { id: "continue", label: "继续" },
        { id: "stop", label: "停止" },
      ],
    },
  });
});

it("does not repair the same tool call twice", () => {
  const repairedCallIds = new Set<string>();
  const repair = createRepairToolCall({
    schemas: {
      ask_question: z.object({ allowCustom: z.boolean() }),
    },
    repairedCallIds,
  });

  expect(
    repair({
      toolCall: {
        type: "tool-call",
        toolCallId: "call-1",
        toolName: "ask_question",
        input: '{"allowCustom":"true"}',
      },
      error: { name: "AI_InvalidToolInputError" },
    } as never),
  ).toMatchObject({
    toolCallId: "call-1",
    input: { allowCustom: true },
  });

  expect(
    repair({
      toolCall: {
        type: "tool-call",
        toolCallId: "call-1",
        toolName: "ask_question",
        input: '{"allowCustom":"true"}',
      },
      error: { name: "AI_InvalidToolInputError" },
    } as never),
  ).toBeNull();
});
```

- [ ] **Step 5: 实现确定性输入归一化**

`repairKnownToolInput()`：

1. 如果 input 是 object，递归复制。
2. 对目标 Schema 中类型为 boolean、array、object 的字段：
   - 字符串且以 `{` / `[` 开头时尝试 `JSON.parse()`。
   - `"true"` / `"false"` 仅当字段在 Schema shape 中存在且目标为 boolean
     时转换。
3. 使用 `schema.safeParse()` 验证。
4. 失败时从 `error.issues[0].path.join(".")` 返回 `failurePath`。

`createRepairToolCall()`：

- `NoSuchToolError` 返回 `null`。
- `repairedCallIds.has(toolCallId)` 返回 `null`。
- 修复成功时加入 `repairedCallIds`，返回 `{ ...toolCall, input }`。
- 修复失败时返回 `null`。
- 不得在修复函数中调用模型。

- [ ] **Step 6: 把 repair 配置传入 `ToolLoopAgent`**

```ts
repairToolCall: createRepairToolCall({
  schemas: Object.fromEntries(
    registeredTools.map((tool) => [tool.name, tool.inputSchema]),
  ),
  repairedCallIds: state.repairedToolCallIds,
}),
```

同时在 stream error details 中写入 `toolName`、`toolCallId`、
`schema: "<toolName>.object.v1"`、`repairAttempted`、`failurePath`。

- [ ] **Step 7: 运行 Schema、Repair 和 Ask Question 测试**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/questions/schema.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts packages/agent-core/src/ai/toolCallRepair.test.ts packages/agent-core/src/core.test.ts
```

Expected: PASS；`ask_question` 顶层为 object，无 `anyOf`；字符串 boolean 与
array 在第一次 repair 中修复，第二次 repair 返回 `null`。

- [ ] **Step 8: 提交**

```powershell
git add packages/agent-core/src/ai/toolCallRepair.ts packages/agent-core/src/ai/toolCallRepair.test.ts packages/agent-core/src/ai/toolLoopRuntime.ts apps/agent-gateway/src/questions/schema.ts apps/agent-gateway/src/questions/schema.test.ts apps/agent-gateway/src/tools/askQuestion.ts apps/agent-gateway/src/tools/askQuestion.test.ts
git commit -m "fix(agent): repair ai sdk tool inputs"
```

---

### Task 6: Gateway 切换到标准 Vercel Provider

**Files:**
- Modify: `apps/agent-gateway/src/provider.ts`
- Create: `apps/agent-gateway/src/provider.test.ts`
- Modify: `apps/agent-gateway/src/config.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `apps/agent-gateway/src/server.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.test.ts`
- Modify: `apps/agent-gateway/src/server.test.ts`

**Interfaces:**
- Consumes: `createOpenAICompatible()` 与 `LanguageModel`。
- Produces:

```ts
export type AgentRuntimeKind = "vercel" | "builtin";

export function createGatewayModel(
  config: Pick<
    GatewayConfig,
    "agentBaseURL" | "agentAPIKey" | "agentModel"
  >,
): LanguageModel | null;
```

- [ ] **Step 1: 写失败的 Provider 测试**

```ts
it("creates an OpenAI-compatible chat model with configured credentials", () => {
  const model = createGatewayModel({
    agentBaseURL: "https://provider.example/v1",
    agentAPIKey: "secret",
    agentModel: "mimo",
  });

  expect(model).not.toBeNull();
  expect(model?.modelId).toBe("mimo");
});
```

该测试只验证 Provider factory 与 model ID，不发起网络请求。

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/provider.test.ts
```

Expected: FAIL，当前 `createGatewayModelPort()` 返回自定义 `ModelPort`。

- [ ] **Step 3: 替换 Provider 实现**

```ts
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export function createGatewayModel(
  config: Pick<
    GatewayConfig,
    "agentBaseURL" | "agentAPIKey" | "agentModel"
  >,
): LanguageModel | null {
  const baseURL = config.agentBaseURL?.trim();
  const modelId = config.agentModel?.trim();
  const providerApiKey = config.agentAPIKey?.trim();
  if (!baseURL || !modelId) {
    return null;
  }

  const provider = createOpenAICompatible({
    name: "craftingtable",
    baseURL,
    ...(providerApiKey ? { apiKey: providerApiKey } : {}),
  });
  return provider.chatModel(modelId);
}
```

- [ ] **Step 4: 增加一个迁移周期 runtime 开关**

`GatewayConfig` 增加：

```ts
agentRuntime: AgentRuntimeKind;
```

解析：

```ts
agentRuntime:
  env.AGENT_RUNTIME === "builtin" ? "builtin" : "vercel",
```

`main.ts`：

- `vercel` 使用新的 `createAgentCore()`。
- `builtin` 仅保留当前实现用于一个迁移周期。
- 启动日志输出实际 runtime。

- [ ] **Step 5: 更新 Gateway 错误码与日志**

将：

```text
AGENT_BUILTIN_RUNTIME_CREATE_FAILED
Agent builtin runtime failed to start
Agent Gateway failed to create builtin runtime
```

改为：

```text
AGENT_RUNTIME_CREATE_FAILED
Agent runtime failed to start
Agent Gateway failed to create runtime
```

保留 503 `AGENT_NOT_CONFIGURED` 给“模型未配置”的路径。

- [ ] **Step 6: 更新初始 Model Step 与 Tool Step 映射测试**

确认 `AgentStoreRunAdapter`：

- AI SDK `stepNumber = 0` 复用 `initialModelStepId`。
- 后续 Step 调 `startModelStep({ stepNumber, provider: "ai-sdk" })`。
- Tool invocation 使用 Go Store 返回的 Tool Step ID。
- SSE invocation ID 与 Session Detail invocation ID 相同。

在 `builtin.test.ts` 直接把断言改为：

```ts
expect(startModelStep).toHaveBeenCalledWith({
  runId: run.runId,
  stepNumber: 1,
  provider: "ai-sdk",
});
```

- [ ] **Step 7: 运行 Gateway 测试**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/provider.test.ts apps/agent-gateway/src/runtime/builtin.test.ts apps/agent-gateway/src/server.test.ts apps/agent-gateway/src/store/goHttpAgentStore.test.ts
pnpm typecheck
```

Expected: PASS；Provider 不再导入 `@craftingtable/agent-model`，模型 Step ID
和 Tool Step ID 保持正确。

- [ ] **Step 8: 提交**

```powershell
git add apps/agent-gateway/src/provider.ts apps/agent-gateway/src/provider.test.ts apps/agent-gateway/src/config.ts apps/agent-gateway/src/main.ts apps/agent-gateway/src/server.ts apps/agent-gateway/src/runtime/builtin.ts apps/agent-gateway/src/runtime/builtin.test.ts apps/agent-gateway/src/server.test.ts
git commit -m "feat(gateway): use vercel agent provider"
```

---

### Task 7: 完成 Ask Question、SSE 与真实 MiMo 回归

**Files:**
- Create: `scripts/agentRuntimeRealEval.mjs`
- Modify: `package.json`
- Modify: `apps/agent-gateway/src/server.test.ts`
- Modify: `apps/agent-gateway/src/questions/broker.test.ts`
- Modify: `apps/agent-gateway/src/tools/askQuestion.test.ts`
- Modify: `tests/e2e/modules/agent/askQuestion.e2e.ts`
- Modify: `packages/agent-core/src/ai/toolLoopRuntime.test.ts`

**Interfaces:**
- Consumes: `.env.local` 中的真实 Provider 配置。
- Produces: `pnpm eval:agent-runtime`，验证 MiMo 生成的 `ask_question` 参数。

- [ ] **Step 1: 写失败的阻塞工具回归测试**

在 `server.test.ts` 增加：

```ts
it("streams ask_question tool-start before the answer is submitted", async () => {
  const fixture = await createGatewayFixture({
    model: askQuestionThenTextModel(),
  });
  const response = await fixture.chat("帮我确认下一步");
  const firstToolStart = await readSseEvent(response, "tool-start");

  expect(firstToolStart.data).toMatchObject({
    toolName: "ask_question",
    providerCallId: "ask-call-1",
  });

  await fixture.answerQuestion({
    invocationId: firstToolStart.data.invocationId,
    action: "answer",
    answer: {
      selectedOptionIds: ["continue"],
      text: undefined,
    },
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/server.test.ts
```

Expected: FAIL，当前新 runtime 尚未把 Tool Adapter 的首个事件接入 SSE。

- [ ] **Step 3: 修复事件顺序与持久化终态**

必须验证：

1. `tool-start` 事件先进入 Journal。
2. `QuestionBroker.wait()` 此时才阻塞。
3. 回答后 `finishToolInvocation` 写 completed。
4. 停止时写 cancelled。
5. Gateway `finalizeObserved()` 不重复写 Run 终态。
6. `questionBroker.clearRun()` 在 abort、error、finish 三条路径都执行。

- [ ] **Step 4: 写 SSE replay 与断线测试**

```ts
it("replays the same tool invocation after reconnect", async () => {
  const fixture = await createGatewayFixture({
    model: blockedAskQuestionModel(),
  });
  const response = await fixture.chat("确认继续吗");
  const started = await readSseEvent(response, "tool-start");
  await response.body?.cancel();

  const replay = await fixture.reconnect({
    sessionId: fixture.sessionId,
    lastEventId: started.seq,
  });
  const next = await readSseEvent(replay, "tool-start");

  expect(next.data.invocationId).toBe(started.data.invocationId);
});
```

Expected: disconnect 不触发 Run cancel；reconnect 从 `Last-Event-ID` 继续。

- [ ] **Step 5: 添加真实 MiMo smoke eval**

`scripts/agentRuntimeRealEval.mjs`：

```js
import { readFile } from "node:fs/promises";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { ToolLoopAgent, isStepCount, tool } from "ai";
import { z } from "zod";

async function readEnvFile(path) {
  const text = await readFile(path, "utf8");
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const separator = line.indexOf("=");
        if (separator < 1) {
          return [line, ""];
        }
        return [
          line.slice(0, separator).trim(),
          line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, ""),
        ];
      }),
  );
}

const env = await readEnvFile(".env.local");
const baseURL = env.CRAFTINGTABLE_AGENT_BASE_URL;
const configuredApiKey = env["CRAFTINGTABLE_AGENT_API_KEY"];
const modelId = env.CRAFTINGTABLE_AGENT_MODEL;

if (!baseURL || !configuredApiKey || !modelId) {
  throw new Error("Missing Agent model env in .env.local");
}

const model = createOpenAICompatible({
  name: "craftingtable",
  baseURL,
  apiKey: configuredApiKey,
}).chatModel(modelId);

const askQuestion = tool({
  description: "Ask one blocking question.",
  strict: true,
  inputSchema: z.object({
    question: z.string().min(1),
    type: z.enum(["text", "single_select", "multi_select"]),
    allowCustom: z.boolean(),
    placeholder: z.string().optional(),
    options: z.array(z.object({
      id: z.string(),
      label: z.string(),
      description: z.string().optional(),
    })).optional(),
    minSelections: z.number().optional(),
    maxSelections: z.number().optional(),
  }),
  execute: async (input) => input,
});

const agent = new ToolLoopAgent({
  model,
  instructions: "You must use ask_question exactly once before answering.",
  tools: { ask_question: askQuestion },
  activeTools: ["ask_question"],
  stopWhen: isStepCount(1),
  toolCallConcurrency: 1,
});

const result = await agent.generate({
  toolChoice: { type: "tool", toolName: "ask_question" },
  prompt: "问用户是否继续，并提供 continue 和 stop 两个选项。",
});

const call = result.toolCalls.find(
  (candidate) => candidate.toolName === "ask_question",
);
if (!call) {
  throw new Error("MiMo did not call ask_question");
}
if (typeof call.input.allowCustom !== "boolean") {
  throw new Error(`allowCustom was ${typeof call.input.allowCustom}`);
}
if (!Array.isArray(call.input.options)) {
  throw new Error(`options was ${typeof call.input.options}`);
}

console.log(JSON.stringify({
  ok: true,
  model: modelId,
  input: call.input,
}, null, 2));
```

`readEnvFile()` 只解析本地文件，不输出 Secret。

根 `package.json` 增加：

```json
"eval:agent-runtime": "node scripts/agentRuntimeRealEval.mjs"
```

- [ ] **Step 6: 手动运行真实 MiMo eval**

Run:

```powershell
pnpm eval:agent-runtime
```

Expected:

```json
{
  "ok": true,
  "model": "<configured-model>",
  "input": {
    "allowCustom": true,
    "options": [
      {
        "id": "continue",
        "label": "继续"
      },
      {
        "id": "stop",
        "label": "停止"
      }
    ]
  }
}
```

`allowCustom` 必须是原生 boolean，`options` 必须是原生 array。

- [ ] **Step 7: 运行 Agent E2E**

Run:

```powershell
pnpm test:go
pnpm test:e2e -- tests/e2e/modules/agent/askQuestion.e2e.ts
```

Expected: Go 测试通过；Ask Question 文本、单选、多选、跳过、取消和刷新恢复均通过。

- [ ] **Step 8: 提交**

```powershell
git add scripts/agentRuntimeRealEval.mjs package.json apps/agent-gateway/src/server.test.ts apps/agent-gateway/src/questions/broker.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts tests/e2e/modules/agent/askQuestion.e2e.ts packages/agent-core/src/ai/toolLoopRuntime.test.ts pnpm-lock.yaml
git commit -m "test(agent): cover vercel runtime question flow"
```

---

### Task 8: 删除生产旧循环并完成全量验收

**Files:**
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `packages/agent-core/src/run.ts`
- Modify: `packages/agent-core/src/index.ts`
- Modify: `packages/agent-core/src/policies.ts`
- Modify: `packages/agent-core/package.json`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `apps/agent-gateway/src/config.ts`
- Modify: `apps/agent-gateway/src/server.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.test.ts`
- Modify: `docs/requirements.md`

**Interfaces:**
- Consumes: 已通过验收的 Vercel runtime。
- Produces: 生产代码只有一条 `ToolLoopAgent` 执行路径；AG-16 状态更新为 `已实现`。

- [ ] **Step 1: 写失败的单一路径测试**

```ts
it("uses vercel as the only production runtime", () => {
  const config = loadGatewayConfig({
    CRAFTINGTABLE_INTERNAL_TOKEN: "test-token",
  } as NodeJS.ProcessEnv);

  expect(config).not.toHaveProperty("agentRuntime");
});
```

同时搜索：

```powershell
rg -n "AGENT_RUNTIME=|agentRuntime|createAgentCore\\(|createGatewayModelPort|ModelPort" apps/agent-gateway/src packages/agent-core/src
```

Expected: 当前仍能搜到 `agentRuntime` 和 custom ModelPort 分支。

- [ ] **Step 2: 删除旧 Runtime 路径**

删除：

- `apps/agent-gateway` 中 `AGENT_RUNTIME=builtin|vercel` 分支。
- `main.ts` 中对旧 `createAgentCore` 双路径选择。
- `builtin` 命名；文件改名为 `runtime/runStoreAdapter.ts`，类型改为：

```ts
export type RuntimeContext = {
  run: CreateRunResult;
  runStore: AgentRunStore;
  signal: AbortSignal;
  questionBroker: QuestionBroker;
};
```

- `engine.ts` 中自写 model retry、tool loop、skill_load 分支。
- `packages/agent-core` 对 `@craftingtable/agent-model` 的生产依赖。
- `policies.ts` 中“source-derived ReAct runtime”文案，改为
  “ToolLoopAgent runtime”。

- [ ] **Step 3: 保留 agent-model 但移出内核生产路径**

`packages/agent-core/package.json` 移除：

```json
"@craftingtable/agent-model": "workspace:*"
```

保留 `packages/agent-model` 自身和历史测试，供未来 Provider 对照；Gateway 不再
导入它。

- [ ] **Step 4: 更新需求状态**

只有在所有门禁通过后，才把 AG-16 改为：

```markdown
| AG-16 | ... | P0 | 已实现 | ... |
```

- [ ] **Step 5: 运行完整验证**

Run:

```powershell
pnpm typecheck
pnpm test
pnpm build:packages
pnpm build
pnpm test:gateway
pnpm test:go
pnpm test:e2e
pnpm eval:agent-runtime
go build ./...
go vet ./...
git diff --check
```

Expected:

- TypeScript、Vitest、package build、production build 全部通过。
- Gateway 测试通过。
- Go 测试、build、vet 通过。
- 完整 Playwright 通过。
- MiMo eval 输出 `ok: true`。
- `git diff --check` 无输出。

- [ ] **Step 6: 人工验收**

在真实 `.env.local` 环境下验证：

1. 发送普通对话，Markdown 与 Reasoning 正常流式显示。
2. 请求今天数据，首次调用 `loadSkill("today")`，下一步调用 Today Tool。
3. 触发 `ask_question`，问题卡片立即出现。
4. 回答、跳过、自定义答案均可继续 Run。
5. 刷新页面后可恢复未回答问题和已生成内容。
6. 停止 Run 后，回答接口返回 409，Session Detail 显示 cancelled。
7. 外层页面无滚动条，Agent 内容只在内部容器滚动。

- [ ] **Step 7: 提交最终迁移**

```powershell
git add packages/agent-core/src packages/agent-core/package.json apps/agent-gateway/src docs/requirements.md
git commit -m "refactor(agent): remove legacy agent loop"
```

---

## Final Acceptance Matrix

| 能力 | 测试 / 验证 |
| --- | --- |
| Vercel ToolLoopAgent 主循环 | `toolLoopRuntime.test.ts` |
| Tool 副作用前持久化 | `toolAdapter.test.ts` |
| `ask_question` 阻塞可见性 | `server.test.ts`、`askQuestion.e2e.ts` |
| Skill catalog 与渐进工具暴露 | `skills.test.ts`、`core.test.ts` |
| MiMo 参数修复 | `toolCallRepair.test.ts`、`pnpm eval:agent-runtime` |
| SSE replay 与取消 | `server.test.ts`、Agent E2E |
| Go Step / ToolInvocation 映射 | `goHttpAgentStore.test.ts`、`builtin.test.ts` |
| 前端无回归 | `pnpm test`、`pnpm test:e2e` |
| 后端无回归 | `pnpm test:go`、`go build ./...`、`go vet ./...` |
