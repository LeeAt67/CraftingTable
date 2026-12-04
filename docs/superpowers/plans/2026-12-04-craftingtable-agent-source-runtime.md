# CraftingTable Agent 源码衍生 Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Vercel AI SDK runtime with self-contained CraftingTable Agent packages that expose protocol, SSE, model, core, tools, skills, observability, and React adapters.

**Architecture:** Keep the existing AI SDK path as a migration baseline while adding a source-derived builtin runtime behind `AGENT_RUNTIME=builtin`. Protocol and transport packages stay provider-neutral; model and core packages own provider normalization and the ReAct loop; Gateway and React compose them.

**Tech Stack:** TypeScript, Node.js 24, Web Streams, Zod, `eventsource-parser`, `eventsource-encoder`, React 19, Vitest, Go persistence API.

## Global Constraints

- Upstream baseline is `ai@7.1.0`, `@ai-sdk/provider@4.0.40`, `@ai-sdk/provider-utils@5.0.88`, `@ai-sdk/openai-compatible@3.0.99`, and `@ai-sdk/react@4.0.195`.
- Copied or adapted upstream files must retain copyright/license notices and be recorded in `third_party/vercel-ai/UPSTREAM.md`.
- Final runtime packages must not import `ai` or `@ai-sdk/*`; those packages may only appear in migration comparison tests until removal.
- SSE parsing must use `eventsource-parser@3.1.1`; SSE encoding must use `eventsource-encoder@1.0.2`.
- `agent-protocol` must remain browser-safe and dependency-free except Zod.
- `agent-react` must not import `agent-core`, `agent-model`, or `agent-gateway`.
- Critical lifecycle records persist before side effects; token deltas are journal-only.
- Every task must pass its focused tests before the next task starts.

---

### Task 1: Source Provenance and Package Skeleton

**Files:**
- Create: `third_party/vercel-ai/UPSTREAM.md`
- Create: `third_party/vercel-ai/LICENSE`
- Create: `THIRD_PARTY_NOTICES.md`
- Create: `packages/agent-sse/package.json`
- Create: `packages/agent-model/package.json`
- Create: `packages/agent-core/package.json`
- Create: `packages/agent-tools/package.json`
- Create: `packages/agent-skills/package.json`
- Create: `packages/agent-observability/package.json`
- Modify: `tests/unit/sdk/package-boundaries.test.ts`
- Modify: `vitest.config.ts`
- Modify: `tsconfig.json`

**Interfaces:**
- Produces package names `@craftingtable/agent-sse`, `@craftingtable/agent-model`, `@craftingtable/agent-core`, `@craftingtable/agent-tools`, `@craftingtable/agent-skills`, and `@craftingtable/agent-observability`.
- Produces path aliases for every package in TypeScript and Vitest.

- [x] **Step 1: Write failing boundary assertions**

```ts
const packageNames = [
  "@craftingtable/agent-sse",
  "@craftingtable/agent-model",
  "@craftingtable/agent-core",
  "@craftingtable/agent-tools",
  "@craftingtable/agent-skills",
  "@craftingtable/agent-observability",
];

it("declares every source-derived runtime package", () => {
  for (const name of packageNames) {
    expect(readManifest("packages", name.replace("@craftingtable/", ""))).name)
      .toBe(name);
  }
});
```

- [x] **Step 2: Run the boundary test and verify it fails**

Run: `& 'D:\nodejs\pnpm.cmd' check:boundaries`

Expected: FAIL because the new package manifests do not exist.

- [x] **Step 3: Create provenance and package scaffolding**

`third_party/vercel-ai/UPSTREAM.md` must record:

```text
repository: https://github.com/vercel/ai
baseline: ai@7.1.0
license: Apache-2.0
local use: source study, selective code adaptation, and behavior comparison
```

Each manifest uses ESM, `version: 0.1.0`, `sideEffects: false`, and the standard `dist/index.js` / `dist/index.d.ts` export.

- [x] **Step 4: Add aliases and verify**

Run:

```text
& 'D:\nodejs\pnpm.cmd' install
& 'D:\nodejs\pnpm.cmd' check:boundaries
```

Expected: PASS.

- [x] **Step 5: Commit**

```text
git add third_party THIRD_PARTY_NOTICES.md packages tests/unit/sdk/package-boundaries.test.ts vitest.config.ts tsconfig.json pnpm-lock.yaml
git commit -m "chore(agent): scaffold source-derived runtime packages"
```

### Task 2: Protocol Events and Run Records

**Files:**
- Create: `packages/agent-protocol/src/events.ts`
- Create: `packages/agent-protocol/src/runs.ts`
- Modify: `packages/agent-protocol/src/records.ts`
- Modify: `packages/agent-protocol/src/errors.ts`
- Modify: `packages/agent-protocol/src/index.ts`
- Test: `packages/agent-protocol/src/events.test.ts`

**Interfaces:**
- Produces `AgentEventSchema`, `AgentEvent`, `AgentRunSchema`, `AgentStepSchema`, `AgentErrorSchema`, and `parseAgentEvent(input): AgentEvent`.
- `AgentEvent` fields are `version`, `id`, `seq`, `type`, `sessionId`, `runId`, `traceId?`, `stepId?`, `timestamp`, and `data`.

- [x] **Step 1: Write failing event tests**

```ts
it("round-trips a text delta event", () => {
  const event = AgentEventSchema.parse({
    version: 1,
    id: "event-1",
    seq: 1,
    type: "text-delta",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: { text: "hello" },
  });
  expect(parseAgentEvent(event)).toEqual(event);
});

it("rejects a negative sequence", () => {
  expect(() => AgentEventSchema.parse({
    version: 1,
    id: "event-1",
    seq: -1,
    type: "run-start",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: {},
  })).toThrow();
});
```

- [x] **Step 2: Run the protocol test and verify it fails**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-protocol/src/events.test.ts`

- [x] **Step 3: Implement discriminated event data schemas**

Implement the event types from the design spec. Unknown event types parse through a compatibility envelope but are never treated as known events.

- [x] **Step 4: Run protocol tests**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-protocol/src`

Expected: PASS.

- [x] **Step 5: Commit**

```text
git add packages/agent-protocol
git commit -m "feat(agent-protocol): add runtime event and record schemas"
```

### Task 3: SSE Integration

**Files:**
- Create: `packages/agent-sse/src/types.ts`
- Create: `packages/agent-sse/src/errors.ts`
- Create: `packages/agent-sse/src/parse.ts`
- Create: `packages/agent-sse/src/encode.ts`
- Create: `packages/agent-sse/src/connect.ts`
- Create: `packages/agent-sse/src/index.ts`
- Test: `packages/agent-sse/src/sse.test.ts`
- Modify: `packages/agent-sse/package.json`

**Interfaces:**
- Produces `parseSseResponse(response, options): AsyncIterable<SseMessage>`.
- Produces `connectSse(request, options): Promise<SseConnection>`.
- Produces `encodeSseMessage(message): Uint8Array`.
- `SseMessage` matches `EventSourceMessage`.

- [x] **Step 1: Write a failing parser integration test**

```ts
it("parses split events with the standard parser", async () => {
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("id: 1\\ndata: hel"));
        controller.enqueue(new TextEncoder().encode("lo\\n\\n"));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
  const messages = [];
  for await (const message of parseSseResponse(response)) {
    messages.push(message);
  }
  expect(messages).toEqual([{ id: "1", data: "hello" }]);
});
```

- [x] **Step 2: Run the test and verify it fails**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-sse/src/sse.test.ts`

- [x] **Step 3: Implement the package**

Use:

```ts
response.body
  .pipeThrough(new TextDecoderStream())
  .pipeThrough(new EventSourceParserStream({
    maxBufferSize: options.maxBufferSize ?? 8 * 1024 * 1024,
    onError: "terminate",
  }));
```

Map HTTP, timeout, abort, and parse failures to `SseError`.

- [x] **Step 4: Add reconnect and abort tests**

Cover `Last-Event-ID`, `AbortSignal`, non-2xx status, and exhausted reconnect attempts.

- [x] **Step 5: Run focused tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-sse/src
git add packages/agent-sse pnpm-lock.yaml
git commit -m "feat(agent-sse): add event source transport"
```

### Task 4: Model Port and OpenAI-Compatible Adapter

**Files:**
- Create: `packages/agent-model/src/types.ts`
- Create: `packages/agent-model/src/errors.ts`
- Create: `packages/agent-model/src/collect.ts`
- Create: `packages/agent-model/src/providers/openai-compatible/client.ts`
- Create: `packages/agent-model/src/providers/openai-compatible/request.ts`
- Create: `packages/agent-model/src/providers/openai-compatible/response.ts`
- Create: `packages/agent-model/src/providers/openai-compatible/tool-calls.ts`
- Create: `packages/agent-model/src/index.ts`
- Test: `packages/agent-model/src/openaiCompatible.test.ts`

**Interfaces:**
- Produces `ModelPort.stream(request, options): AsyncIterable<ModelEvent>`.
- Produces `createOpenAICompatibleModel(config): ModelPort`.
- Produces `collectModelStream(events): Promise<ModelResult>`.

- [x] **Step 1: Write failing text and tool-call tests**

```ts
it("normalizes text and a fragmented tool call", async () => {
  const model = createOpenAICompatibleModel({
    baseURL: "http://fake",
    apiKey: "secret",
    modelId: "test",
    fetch: fakeFetchWithSse([
      { choices: [{ delta: { content: "hi" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call-1", function: { name: "create_item", arguments: "{\\\"title\\\":" } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "\\\"Learn\\\"}" } }] }, finish_reason: "tool_calls" }] },
      "[DONE]",
    ]),
  });
  const events = [];
  for await (const event of model.stream(request, { signal: new AbortController().signal })) {
    events.push(event);
  }
  expect(events).toContainEqual({
    type: "tool-call",
    providerCallId: "call-1",
    toolName: "create_item",
    arguments: { title: "Learn" },
  });
});
```

- [x] **Step 2: Run the model test and verify it fails**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-model/src/openaiCompatible.test.ts`

- [x] **Step 3: Implement request mapping and stream normalization**

Use `agent-sse` for response parsing. Aggregate Tool Call arguments by `index` before emitting `tool-call`.

- [x] **Step 4: Add error mapping tests**

Cover `401`, `429`, `500`, invalid JSON, interrupted stream, and abort.

- [x] **Step 5: Run tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-model/src
git add packages/agent-model
git commit -m "feat(agent-model): add openai-compatible model adapter"
```

### Task 5: Tools and Skills

**Files:**
- Create: `packages/agent-tools/src/types.ts`
- Create: `packages/agent-tools/src/registry.ts`
- Create: `packages/agent-tools/src/execute.ts`
- Create: `packages/agent-tools/src/truncate.ts`
- Create: `packages/agent-tools/src/index.ts`
- Create: `packages/agent-skills/src/types.ts`
- Create: `packages/agent-skills/src/registry.ts`
- Create: `packages/agent-skills/src/load.ts`
- Create: `packages/agent-skills/src/index.ts`
- Test: `packages/agent-tools/src/tools.test.ts`
- Test: `packages/agent-skills/src/skills.test.ts`

**Interfaces:**
- Produces `defineTool`, `ToolRegistry`, `executeTool`.
- Produces `defineSkill`, `SkillRegistry`, and `loadSkill`.
- Tool errors use stable `TOOL_*` codes; Skill errors use stable `SKILL_*` codes.

- [x] **Step 1: Write failing tool validation and skill activation tests**

```ts
it("rejects a skill that references an unknown tool", () => {
  expect(() => new SkillRegistry().register({
    name: "today",
    version: "1.0.0",
    title: "Today",
    description: "Manage today",
    instructions: "Use task tools.",
    allowedTools: ["missing-tool"],
    enabled: true,
  }, new ToolRegistry())).toThrowError("SKILL_UNKNOWN_TOOL");
});
```

- [x] **Step 2: Run tests and verify they fail**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-tools/src packages/agent-skills/src`

- [x] **Step 3: Implement registries and execution pipeline**

Validate with Zod, enforce Skill whitelist and permissions, apply timeout, truncate results, and return stable errors.

- [x] **Step 4: Run focused tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-tools/src packages/agent-skills/src
git add packages/agent-tools packages/agent-skills
git commit -m "feat(agent): add tool and skill registries"
```

### Task 6: Observability Contracts

**Files:**
- Create: `packages/agent-observability/src/types.ts`
- Create: `packages/agent-observability/src/sink.ts`
- Create: `packages/agent-observability/src/redact.ts`
- Create: `packages/agent-observability/src/index.ts`
- Test: `packages/agent-observability/src/observability.test.ts`

**Interfaces:**
- Produces `TraceSink.record(event): void`.
- Produces `InMemoryTraceSink`.
- Produces `redactTraceValue(value, maxBytes)`.

- [x] **Step 1: Write failing redaction and sink tests**

```ts
it("redacts authorization and truncates large values", () => {
  expect(redactTraceValue({
    headers: { authorization: "Bearer secret" },
    text: "x".repeat(100),
  }, 40)).toMatchObject({
    headers: { authorization: "[REDACTED]" },
  });
});
```

- [x] **Step 2: Run the test and verify it fails**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-observability/src`

- [x] **Step 3: Implement typed trace events and in-memory sink**

Keep telemetry best-effort and independent from persistence.

- [x] **Step 4: Run tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-observability/src
git add packages/agent-observability
git commit -m "feat(agent-observability): add trace contracts"
```

### Task 7: ReAct Core

**Files:**
- Create: `packages/agent-core/src/engine.ts`
- Create: `packages/agent-core/src/run.ts`
- Create: `packages/agent-core/src/context.ts`
- Create: `packages/agent-core/src/policies.ts`
- Create: `packages/agent-core/src/store.ts`
- Create: `packages/agent-core/src/events.ts`
- Create: `packages/agent-core/src/builtins/skill-load.ts`
- Create: `packages/agent-core/src/index.ts`
- Test: `packages/agent-core/src/core.test.ts`

**Interfaces:**
- Produces `createAgentCore(options): { run(input, options): AsyncIterable<AgentEvent> }`.
- Consumes `ModelPort`, `ToolRegistry`, `SkillRegistry`, `TraceSink`, and `AgentRunStore`.

- [x] **Step 1: Write failing single-step and tool-loop tests**

```ts
it("runs a tool and asks the model for a final answer", async () => {
  const events = await collect(core.run(input, options));
  expect(events.map(event => event.type)).toEqual([
    "run-start",
    "step-start",
    "tool-start",
    "tool-result",
    "step-finish",
    "step-start",
    "text-start",
    "text-delta",
    "text-end",
    "step-finish",
    "run-finish",
  ]);
});
```

- [x] **Step 2: Run the test and verify it fails**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-core/src/core.test.ts`

- [x] **Step 3: Implement the loop and persistence ports**

Implement model streaming, event sequencing, Skill load interception, sequential tool calls, budgets, cancellation, and terminal-state persistence.

- [x] **Step 4: Add failure, cancel, and budget tests**

Cover model retry before first output, no retry after output, tool timeout, unknown tool, permission denial, max steps, and persistence failure.

- [x] **Step 5: Run tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-core/src
git add packages/agent-core
git commit -m "feat(agent-core): add source-derived react runtime"
```

### Task 8: Gateway Builtin Runtime

**Files:**
- Modify: `apps/agent-gateway/src/config.ts`
- Modify: `apps/agent-gateway/src/main.ts`
- Modify: `apps/agent-gateway/src/server.ts`
- Create: `apps/agent-gateway/src/runtime/builtin.ts`
- Create: `apps/agent-gateway/src/runtime/selectRuntime.ts`
- Create: `apps/agent-gateway/src/runtime/sse.ts`
- Modify: `apps/agent-gateway/src/store/goHttpAgentStore.ts`
- Test: `apps/agent-gateway/src/server.test.ts`

**Interfaces:**
- Produces `AGENT_RUNTIME=builtin|ai-sdk`.
- Builtin runtime consumes the existing Gateway HTTP contract and Store adapter.
- Builtin stream uses `AgentEvent` over SSE and keeps `runId`, `seq`, tool state, and terminal result.

- [x] **Step 1: Write failing runtime selection and builtin chat tests**

```ts
it("uses builtin runtime when configured", async () => {
  const server = createGatewayServer({
    runtime: "builtin",
    core: fakeCore,
    store,
  });
  const response = await postChat(server);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(await response.text()).toContain("event: text-delta");
});
```

- [x] **Step 2: Run gateway tests and verify they fail**

Run: `& 'D:\nodejs\pnpm.cmd' test:gateway`

- [x] **Step 3: Implement runtime selection and builtin SSE**

Keep AI SDK path behind `AGENT_RUNTIME=ai-sdk`; make `builtin` the default only after all focused tests and the package suite pass.

- [x] **Step 4: Run gateway tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' test:gateway
git add apps/agent-gateway
git commit -m "feat(gateway): add builtin agent runtime"
```

### Task 9: React Agent Adapter

**Files:**
- Create: `packages/agent-react/src/agentEventTransport.ts`
- Create: `packages/agent-react/src/agentEventReducer.ts`
- Create: `packages/agent-react/src/useAgent.ts`
- Modify: `packages/agent-react/src/index.ts`
- Modify: `src/controllers/AgentRunProvider.tsx`
- Modify: `src/models/agentSdkAdapter.ts`
- Test: `packages/agent-react/src/agentEventReducer.test.ts`
- Test: `packages/agent-react/src/agentEventTransport.test.ts`

**Interfaces:**
- Produces `useAgent({ apiBase, sessionId })`.
- Reducer consumes `AgentEvent` and merges with history tool invocations by provider call ID.

- [x] **Step 1: Write failing reducer and transport tests**

```ts
it("merges a live tool event with the history invocation", () => {
  const state = reduceAgentEvent(historyState, {
    version: 1,
    id: "event-2",
    seq: 2,
    type: "tool-result",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: { invocationId: "tool-1", result: { ok: true } },
  });
  expect(state.toolsById["tool-1"].status).toBe("completed");
});
```

- [x] **Step 2: Run focused tests and verify they fail**

Run: `& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-react/src/agentEventReducer.test.ts packages/agent-react/src/agentEventTransport.test.ts`

- [x] **Step 3: Implement `useAgent` over AgentEvent SSE**

Use `agent-sse` and protocol parsing. Preserve `clientRequestId`, cancel, retry, and reconnect behavior.

- [x] **Step 4: Run focused tests and commit**

```text
& 'D:\nodejs\pnpm.cmd' vitest run packages/agent-react/src
git add packages/agent-react src/controllers/AgentRunProvider.tsx src/models/agentSdkAdapter.ts
git commit -m "feat(agent-react): add builtin event transport"
```

### Task 10: Migration Verification and SDK Removal

**Files:**
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `README.md`
- Modify: `docs/requirements.md`
- Test: `tests/unit/sdk/package-boundaries.test.ts`
- Test: `tests/e2e/agent.spec.ts`

**Interfaces:**
- Produces a runtime that no longer imports `ai`, `@ai-sdk/react`, or `@ai-sdk/openai-compatible`.
- Keeps a migration note documenting the removed path.

- [x] **Step 1: Add an import-boundary test**

```ts
it("keeps the builtin runtime independent from vercel runtime packages", () => {
  const source = readRuntimeSourceFiles();
  expect(source).not.toMatch(/from ["'](?:ai|@ai-sdk\/[^"']+)["']/);
});
```

- [x] **Step 2: Run all focused and integration gates**

Run:

```text
& 'D:\nodejs\pnpm.cmd' typecheck
& 'D:\nodejs\pnpm.cmd' test
& 'D:\nodejs\pnpm.cmd' test:go
& 'D:\nodejs\pnpm.cmd' build
& 'D:\nodejs\pnpm.cmd' test:e2e
```

- [x] **Step 3: Remove unused AI SDK runtime dependencies**

Use pnpm to remove dependencies, then regenerate the lockfile. Do not hand-edit `pnpm-lock.yaml`.

- [x] **Step 4: Update requirement status and documentation**

Mark AG-02 and AG-10 with migration notes; mark AG-11 implemented only after all gates pass.

- [x] **Step 5: Commit**

```text
git add package.json pnpm-lock.yaml README.md docs/requirements.md tests
git commit -m "refactor(agent): complete builtin runtime migration"
```

## Self-Review

- Spec sections 2-12 map to Tasks 1-9.
- AG-12 Studio remains a separate follow-up plan after AG-11 is stable.
- Evaluation remains governed by AG-07 and is not mixed into the Gateway.
- All copied source requires the provenance and license work from Task 1.
- Type names used downstream are defined in Tasks 2-7 before Gateway and React consume them.

