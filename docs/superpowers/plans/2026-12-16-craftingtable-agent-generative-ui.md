# CraftingTable Agent Generative UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Agent Chat 中实现 ChatGPT 风格的对话内 Generative UI，支持受控卡片、指标、比较、柱状图、测验和阻塞式表单。

**Architecture:** Agent Core 暴露内置工具 `render_ui`；`mode=display` 立即完成并复用 ToolPart 渲染，`mode=form` 由 Gateway `UiBroker` 阻塞等待提交。UI 文档使用单一扁平 Schema，React 通过白名单组件映射渲染，不执行任意 HTML/JavaScript。

**Tech Stack:** React 19、TypeScript、Zustand、Zod、Vitest、Playwright、Node HTTP、Go、SQLite。

**Spec:** `docs/superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md`

## Global Constraints

- 基线为当前 `feat/ask-question-tool` worktree 的已确认提交；实施前重新对齐 `leeatMvp`。
- 不新增数据库迁移或新的 MessagePart / AgentEvent 类型。
- 模型面向 `render_ui` 参数必须是单一扁平 object，不生成 `anyOf`。
- 不渲染模型提供的 HTML、JavaScript、iframe、CSS、图片或外部 URL。
- `mode=display` 不阻塞 Run；`mode=form` 阻塞同一 Run 直到 submit、skip、cancel 或进程退出。
- 所有 UI 字符串按纯文本渲染；未知或非法 schema 回退 `AgentToolPart`。
- `render_ui` 和 `ask_question` 不因 Skill `allowedTools` 白名单而隐藏。
- Zustand 是前端提交和动作状态的唯一业务事实源。
- 390px 视口不得出现横向滚动、控件遮挡或页面外层多滚动条。
- 所有文本文件使用 LF，手工编辑使用 `apply_patch`。
- 每个任务先写失败测试，再写最小实现。
- 未获得用户明确确认前，不提交、不推送、不合并。
- `UiBroker.wait()` 必须接收 `sessionId`、`runId`、`invocationId`、
  `providerCallId`、`input`，并做与 `QuestionBroker` 等价的归属校验。
- 非法表单值必须抛出明确的 `GenerativeUiValidationError`，由 Gateway 稳定映射为
  `AGENT_UI_INVALID_VALUES`。
- 模型面向 Schema 不使用 `ZodDefault`；默认值只在校验通过后由执行层和 UI 补齐。
- 请求指纹必须基于规范化并排序后的 action/values 生成。
- 刷新后收到 `AGENT_UI_ALREADY_SUBMITTED` 时锁定表单并刷新详情，不得自动重试或重新开放提交。
- `send_prompt` 在 Provider 和 UI 两侧都要求 `sendPhase === "idle"` 且无 live Run。
- fake provider 必须识别 `displayed`、`submitted`、`skipped` 三种 `render_ui` 结果。
- quiz 必须明确提交答案后揭示解析；图表样式只能由组件根据已校验数字计算。
- 用户已明确禁止本轮提交、推送和合并；计划中的 commit 步骤记录为未来动作，不执行。

## Review Focus

- 模型提供未知组件、HTML 或恶意样式时，页面必须安全降级且不执行内容。
- MiMo 面对 `render_ui` 时 Schema 若出现 union，可能把数组/对象生成字符串，真实模型参数必须可解析。
- 表单在刷新、网络重试、停止或 Gateway 重启后，必须准确恢复或禁用，不能重复提交。
- 展示卡片的 `send_prompt` 在当前 Run 活动时若触发新 Run，会制造会话忙和重复消息。
- 指标网格、比较项和柱状图在 390px 下若没有换行约束，会撑出横向滚动。

---

### Task 1: Shared Generative UI Contract

**Files:**
- Create: `packages/agent-protocol/src/generative-ui.ts`
- Create: `packages/agent-protocol/src/generative-ui.test.ts`
- Modify: `packages/agent-protocol/src/index.ts`

**Interfaces:**
- Produces: `generativeUiInputSchema`
- Produces: `generativeUiSubmissionRequestSchema`
- Produces: `generativeUiToolResultSchema`
- Produces: `GenerativeUiInput`、`GenerativeUiBlock`、`GenerativeUiField`、`GenerativeUiAction`
- Produces: `GenerativeUiSubmissionRequest`、`GenerativeUiToolResult`
- Produces: `parseGenerativeUiInput(value): GenerativeUiInput | null`
- Produces: `parseGenerativeUiToolResult(value): GenerativeUiToolResult | null`
- Produces: `normalizeGenerativeUiSubmission(input, request): GenerativeUiToolResult`

- [x] **Step 1: Write failing contract tests**

Add tests named:

```ts
it("parses a display document with metric and chart blocks")
it("parses a form document with all supported field types")
it("rejects fields in display mode and blocks in form mode")
it("requires exactly one correct quiz option")
it("normalizes required text, number, date, select, multiselect, and toggle values")
it("rejects unknown fields, invalid option ids, and out-of-range values")
it("throws a typed validation error for invalid submissions")
```

Assertions must cover:

```ts
expect(parseGenerativeUiInput(displayDocument)).toEqual(displayDocument);
expect(parseGenerativeUiInput({ ...displayDocument, fields: [] })).toBeNull();
expect(
  parseGenerativeUiInput({
    ...displayDocument,
    blocks: [
      {
        kind: "quiz",
        id: "quiz",
        options: [
          { id: "a", label: "A", isCorrect: true },
          { id: "b", label: "B", isCorrect: true },
        ],
      },
    ],
  }),
).toBeNull();
```

The normalized form result must be:

```ts
{
  status: "submitted",
  fields: [
    { id: "topic", label: "主题", value: "周报" },
    { id: "days", label: "天数", value: "3" },
    { id: "notify", label: "通知", value: "是" },
  ],
}
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run packages/agent-protocol/src/generative-ui.test.ts
```

Expected: FAIL because `generative-ui.ts` does not exist.

- [x] **Step 3: Implement the flat schema and parser**

Use one object schema with optional `blocks`, `fields`, and `actions`; use
`superRefine` for mode and kind/type branches. Do not use `z.union`,
`z.discriminatedUnion`, `anyOf`, or recursive component schemas.

Do not use `z.default()` or any `ZodDefault` wrapper in the model-facing input
schema. Apply `submitLabel`、`skipLabel`、`allowSkip` and field-level defaults
only after validation in execution/rendering code.

Export these exact functions:

```ts
export function parseGenerativeUiInput(value: unknown): GenerativeUiInput | null;
export function parseGenerativeUiToolResult(
  value: unknown,
): GenerativeUiToolResult | null;
export function normalizeGenerativeUiSubmission(
  input: GenerativeUiInput,
  request: GenerativeUiSubmissionRequest,
): GenerativeUiToolResult;
```

- [x] **Step 4: Export the contract**

Add `export * from "./generative-ui";` to `packages/agent-protocol/src/index.ts`.

- [x] **Step 5: Run contract tests**

Run:

```powershell
pnpm vitest run packages/agent-protocol/src/generative-ui.test.ts
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit after explicit user confirmation**

```powershell
git add packages/agent-protocol/src/generative-ui.ts packages/agent-protocol/src/generative-ui.test.ts packages/agent-protocol/src/index.ts
git commit -m "feat(agent): define generative ui contracts"
```

---

### Task 2: UiBroker

**Files:**
- Create: `apps/agent-gateway/src/ui/broker.ts`
- Create: `apps/agent-gateway/src/ui/broker.test.ts`

**Interfaces:**
- Consumes: `GenerativeUiInput`、`GenerativeUiSubmissionRequest`、`GenerativeUiToolResult`
- Consumes: `normalizeGenerativeUiSubmission()`
- Produces: `new UiBroker()`
- Produces: `wait(registration, signal): Promise<GenerativeUiToolResult>`
- Produces: `submit(request): { invocationId: string; status: "accepted" }`
- Produces: `clearRun(runId): void`
- Produces: `UiBrokerError` with stable code/status

- [x] **Step 1: Write failing broker tests**

Add tests named:

```ts
it("resolves a form once and accepts an identical request retry")
it("rejects a different request after submission")
it("rejects invalid values without resolving the form")
it("maps invalid values to GenerativeUiValidationError")
it("rejects when session, run, or invocation ownership does not match")
it("rejects a pending form when the run aborts")
it("clears pending and resolved entries when the run ends")
it("generates the same fingerprint for normalized values with different key order")
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/ui/broker.test.ts
```

Expected: FAIL because `./broker` does not exist.

- [x] **Step 3: Implement `UiBroker`**

Use `invocationId` as the map key. `wait()` receives the full registration:

```ts
{
  sessionId,
  runId,
  invocationId,
  providerCallId,
  input,
}
```

Validate session/run/invocation ownership before accepting a submission.
`normalizeGenerativeUiSubmission()` throws `GenerativeUiValidationError` for
invalid values. Store a stable fingerprint from the normalized request with
deterministically sorted keys:

```ts
JSON.stringify({
  action: request.action,
  values: canonicalize(request.values ?? null),
})
```

`UiBrokerError` must expose:

```ts
code:
  | "AGENT_UI_NOT_FOUND"
  | "AGENT_UI_ALREADY_SUBMITTED"
  | "AGENT_UI_INVALID_VALUES";
status: 400 | 404 | 409;
```

- [x] **Step 4: Run broker tests**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/ui/broker.test.ts packages/agent-protocol/src/generative-ui.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit after explicit user confirmation**

```powershell
git add apps/agent-gateway/src/ui/broker.ts apps/agent-gateway/src/ui/broker.test.ts
git commit -m "feat(agent): add generative ui broker"
```

---

### Task 3: Gateway Tool and Submit API

**Files:**
- Create: `apps/agent-gateway/src/tools/renderUi.ts`
- Create: `apps/agent-gateway/src/tools/renderUi.test.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`
- Modify: `apps/agent-gateway/src/server.ts`
- Modify: `apps/agent-gateway/src/server.test.ts`
- Modify: `apps/agent-gateway/src/main.ts`

**Interfaces:**
- Consumes: `UiBroker`
- Produces: `createRenderUiTool(broker)`
- Produces: `BuiltinCoreContext.uiBroker`
- Produces: `POST /api/agent/ui/submit`
- Produces: tool name `render_ui`

- [x] **Step 1: Write failing tool tests**

Tests:

```ts
it("returns displayed immediately for display mode")
it("waits for a form submission and returns normalized fields")
it("returns skipped for an allowed skip")
it("rejects form waits without invocation context")
it("cancels a waiting form when the signal aborts")
```

- [x] **Step 2: Write failing Gateway route tests**

Add tests:

```ts
it("submits a generative ui form and resumes the same run")
it("returns AGENT_UI_INVALID_VALUES without resolving the form")
it("returns AGENT_UI_ALREADY_SUBMITTED for a conflicting retry")
it("returns AGENT_RUN_NOT_ACTIVE after the form run stops")
```

- [x] **Step 3: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/tools/renderUi.test.ts apps/agent-gateway/src/server.test.ts
```

Expected: FAIL because the tool and route do not exist.

- [x] **Step 4: Implement the tool**

`createRenderUiTool()` must define:

```ts
name: "render_ui"
version: "1.0.0"
timeoutMs: null
inputSchema: generativeUiInputSchema
sideEffect: false
idempotent: false
description:
  "Render one declarative CraftingTable UI inside the assistant message. " +
  "mode=display requires blocks; mode=form requires fields. " +
  "Supported blocks: text, metric, list, comparison, bar_chart, quiz. " +
  "Use form mode only when the Agent must receive the submitted values. " +
  "Never return HTML, CSS, JavaScript, URLs, images, or arbitrary component names."
```

For `mode=display`, return `{ status: "displayed" }`.
For `mode=form`, require invocation context and call `broker.wait()` with all
five registration fields: `sessionId`、`runId`、`invocationId`、
`providerCallId`、`input`.

- [x] **Step 5: Add the submit route and wire lifecycle**

`createGatewayServer()` owns both `QuestionBroker` and `UiBroker`.

Route validation order:

1. parse request;
2. find active Run;
3. verify session and run ownership;
4. call `uiBroker.submit()`;
5. return `{ invocationId, status: "accepted" }`.

Call `uiBroker.clearRun(runId)` in the same `onEnd` cleanup as
`questionBroker.clearRun(runId)`.

Register the tool in `main.ts`:

```ts
createRenderUiTool(uiBroker)
```

- [x] **Step 6: Run focused tests**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/tools/renderUi.test.ts apps/agent-gateway/src/ui/broker.test.ts apps/agent-gateway/src/server.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit after explicit user confirmation**

```powershell
git add apps/agent-gateway/src/tools/renderUi.ts apps/agent-gateway/src/tools/renderUi.test.ts apps/agent-gateway/src/runtime/builtin.ts apps/agent-gateway/src/server.ts apps/agent-gateway/src/server.test.ts apps/agent-gateway/src/main.ts
git commit -m "feat(agent): expose generative ui tool"
```

---

### Task 4: Agent Core Built-in Visibility and Flat Model Schema

**Files:**
- Create: `packages/agent-core/src/builtins/generative-ui.ts`
- Modify: `packages/agent-core/src/loop.ts`
- Modify: `packages/agent-core/src/loop.test.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/context.test.ts`

**Interfaces:**
- Produces: `RENDER_UI_TOOL_NAME = "render_ui"`
- Produces: `INTERACTIVE_BUILTIN_TOOL_NAMES`
- Guarantees: `toModelToolDefinition()` emits a single object without `anyOf`

- [x] **Step 1: Write failing visibility and schema tests**

Add tests:

```ts
it("keeps render_ui visible before a skill is loaded")
it("keeps render_ui visible after a skill is active")
it("emits a flat object schema for render_ui without anyOf")
it("does not mark optional default fields as required through ZodDefault")
```

Schema assertion:

```ts
const definition = toModelToolDefinition(renderUiTool);
expect(definition.inputSchema).toMatchObject({ type: "object" });
expect(JSON.stringify(definition.inputSchema)).not.toContain("anyOf");
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run packages/agent-core/src/loop.test.ts packages/agent-core/src/context.test.ts
```

Expected: FAIL because `render_ui` is not treated as an always-visible built-in.

- [x] **Step 3: Centralize interactive built-in names**

```ts
export const RENDER_UI_TOOL_NAME = "render_ui";

export const INTERACTIVE_BUILTIN_TOOL_NAMES = [
  ASK_QUESTION_TOOL_NAME,
  RENDER_UI_TOOL_NAME,
] as const;
```

Replace direct `ask_question` checks in `loop.ts` and `context.ts` with the
shared list so future interactive tools do not drift.

Do not use `ZodDefault` in the `render_ui` model-facing schema. Verify the JSON
Schema omits default-generated required entries for `submitLabel`, `skipLabel`,
and `allowSkip`.

- [x] **Step 4: Run focused tests**

Run:

```powershell
pnpm vitest run packages/agent-core/src/loop.test.ts packages/agent-core/src/context.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit after explicit user confirmation**

```powershell
git add packages/agent-core/src/builtins/generative-ui.ts packages/agent-core/src/loop.ts packages/agent-core/src/loop.test.ts packages/agent-core/src/context.ts packages/agent-core/src/context.test.ts
git commit -m "feat(agent): keep generative ui tool visible"
```

---

### Task 5: Frontend Transport, Model, Store, and Provider

**Files:**
- Modify: `src/models/agentContracts.ts`
- Modify: `src/models/agentTransport.ts`
- Modify: `src/models/agentModel.ts`
- Modify: `src/models/fakeAgentModel.ts`
- Modify: `src/controllers/stores/agentStore.ts`
- Modify: `src/controllers/effects/useAgentEffect.ts`
- Modify: `src/controllers/AgentRunProvider.tsx`
- Modify: `src/pages/agent/index.tsx`
- Modify: `tests/e2e/unit/agent/agentSessionModel.test.ts`
- Modify: `tests/e2e/unit/agent/agentEffect.test.ts`
- Modify: `tests/e2e/unit/agent/agentStore.test.ts`
- Modify: `tests/e2e/unit/agent/agentSdkPage.test.tsx`

**Interfaces:**
- Produces error codes `AGENT_UI_NOT_FOUND`、`AGENT_UI_ALREADY_SUBMITTED`、`AGENT_UI_INVALID_VALUES`
- Produces `submitAgentGenerativeUi()`
- Produces `AgentSessionClient.submitGenerativeUi()`
- Produces `uiSubmissionsByInvocationId`
- Produces `useAgentEffect().submitGenerativeUi()`
- Produces provider actions `submitGenerativeUi()` and `sendPromptAction()`

- [x] **Step 1: Write failing transport and store tests**

Add tests named:

```ts
it("posts generative ui submissions through the gateway")
it("reuses one client request id after a network failure")
it("records submitting, accepted, and error phases by invocation id")
it("does not send a prompt action while a run is active")
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSessionModel.test.ts tests/e2e/unit/agent/agentEffect.test.ts tests/e2e/unit/agent/agentStore.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx
```

Expected: FAIL because the submission API and state do not exist.

- [x] **Step 3: Add transport and model method**

`submitAgentGenerativeUi()` posts to `/ui/submit`.

`AgentSessionClient` exposes:

```ts
submitGenerativeUi(
  input: GenerativeUiSubmissionRequest
): Promise<Result<{ invocationId: string; status: "accepted" }>>;
```

- [x] **Step 4: Add Zustand state and effect action**

Add:

```ts
type UiSubmissionState = {
  phase: "submitting" | "accepted" | "error";
  clientRequestId: string;
  error?: AgentError;
};

uiSubmissionsByInvocationId: Record<string, UiSubmissionState>;
```

Effect failures keep the same `clientRequestId` for retries.

- [x] **Step 5: Add provider actions**

```ts
submitGenerativeUi(
  input: Omit<GenerativeUiSubmissionRequest, "clientRequestId">,
): void;

sendPromptAction(prompt: string): void;
```

`sendPromptAction()` must no-op when `sendPhase !== "idle"` or a live Run
exists for the session. The Provider repeats both checks immediately before
calling `sendMessage`.

- [x] **Step 6: Run focused tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSessionModel.test.ts tests/e2e/unit/agent/agentEffect.test.ts tests/e2e/unit/agent/agentStore.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit after explicit user confirmation**

```powershell
git add src/models src/controllers tests/e2e/unit/agent/agentSessionModel.test.ts tests/e2e/unit/agent/agentEffect.test.ts tests/e2e/unit/agent/agentStore.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx
git commit -m "feat(agent): wire generative ui submissions"
```

---

### Task 6: Display Card and Safe Block Renderer

**Files:**
- Create: `src/components/agent/generativeUi/agentGenerativeUiCard.tsx`
- Create: `src/components/agent/generativeUi/generativeUiBlocks.tsx`
- Create: `tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx`

**Interfaces:**
- Consumes: `AgentToolPartModel`
- Consumes: `parseGenerativeUiInput()`
- Produces: `AgentGenerativeUiCard`
- Produces block registry for `text`、`metric`、`list`、`comparison`、`bar_chart`、`quiz`

- [x] **Step 1: Write failing component tests**

Tests:

```ts
it("renders text, metrics, list, and comparison blocks")
it("renders an accessible bar chart from numeric points")
it("reveals quiz correctness only after explicitly submitting the answer")
it("renders model strings literally and never injects HTML")
it("falls back to AgentToolPart for an invalid schema")
it("does not overflow a 390px container")
```

Assertions include:

```ts
expect(screen.getByText("<strong>安全</strong>")).toBeVisible();
expect(document.querySelector("strong")).toBeNull();
expect(screen.getByRole("img", { name: "月收入柱状图" })).toBeVisible();
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx
```

Expected: FAIL because the components do not exist.

- [x] **Step 3: Implement the safe renderer**

Use a switch on block `kind`. Never spread model props into DOM elements or
pass values to `className`, `style`, `href`, or `dangerouslySetInnerHTML`.

Implementation requirements:

- text/title/label use text nodes;
- metric grid uses `minmax(0, 1fr)`;
- list and comparison use wrapping text and `break-words`;
- bar chart uses CSS bars with explicit accessible labels;
- quiz uses native radio controls and local component state; selecting an
  option does not reveal correctness until the user explicitly submits;
- unknown schema returns `<AgentToolPart part={part} />`;
- card uses existing semantic tokens and no nested decorative cards.
- bar widths, positions, and color tokens are computed internally from
  validated numeric values; model strings never reach `style`, `className`,
  or `href`.

- [x] **Step 4: Add responsive component assertions**

Use a fixed-width test container and assert each root has:

```ts
className
```

containing:

```text
min-w-0
max-w-full
```

and chart/comparison containers include:

```text
overflow-x-hidden
```

- [x] **Step 5: Run component tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx tests/e2e/unit/agent/agentToolPart.test.tsx
```

Expected: PASS.

- [ ] **Step 6: Commit after explicit user confirmation**

```powershell
git add src/components/agent/generativeUi tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx
git commit -m "feat(agent): render generative ui cards"
```

---

### Task 7: Blocking Form UI

**Files:**
- Create: `src/components/agent/generativeUi/generativeUiForm.tsx`
- Create: `tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx`
- Modify: `src/components/agent/generativeUi/agentGenerativeUiCard.tsx`

**Interfaces:**
- Consumes: `GenerativeUiInput`
- Consumes: `uiSubmissionsByInvocationId`
- Produces: `GenerativeUiForm`
- Produces callback `onSubmit({ action: "submit", values })` or `{ action: "skip" }`
- Routes `mode=form` inside `AgentGenerativeUiCard`

- [x] **Step 1: Write failing form tests**

Tests:

```ts
it("renders text, textarea, number, date, select, multiselect, and toggle fields")
it("blocks submit until required values are valid")
it("submits normalized raw values and skip without values")
it("locks controls while submitting or accepted")
it("shows accepted, submitted, skipped, failed, stale, and interrupted states")
it("locks the form after AGENT_UI_ALREADY_SUBMITTED and waits for final refresh")
it("keeps an API error inline and allows retry")
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx
```

Expected: FAIL because the form component does not exist.

- [x] **Step 3: Implement native accessible fields**

Requirements:

- explicit label and `id` for every field;
- multiselect uses `fieldset` and `legend`;
- numeric constraints use `min` and `max`;
- date uses native date input;
- toggle uses checkbox plus visible label;
- error copy uses `aria-live="polite"` and `aria-describedby`;
- controls minimum height 44px;
- submit/skip buttons wrap on narrow screens.

- [x] **Step 4: Route form mode from the parent card**

`AgentGenerativeUiCard` must render `GenerativeUiForm` when
`input.mode === "form"`. Display blocks and display actions remain unchanged.

- [x] **Step 5: Implement submission and result states**

Before submit, validate locally against `GenerativeUiField`.

After successful model call:

```ts
{
  status: "submitted",
  fields: [
    { id: "topic", label: "主题", value: "周报" },
  ],
}
```

Keep the submitted controls read-only. Keep the form at its original ToolPart
position in the assistant content flow and project the normalized result as a
standard right-aligned user message bubble immediately after the form. The same
Run's continuation text remains in its later model Step position. Do not render
a separate “表单已提交” field-summary block or move every form to the start/end
of the assistant message. The visible message is deterministically rebuilt from
the persisted `render_ui` ToolResult after refresh; it does not create a new
database message row, AgentEvent, or MessagePart type.

Treat `AGENT_UI_ALREADY_SUBMITTED` as an accepted outcome for the current page:
lock controls, clear any retry loop, and refresh Session Detail to wait for the
final ToolResult. Do not resubmit with a new `clientRequestId`.

- [x] **Step 6: Run form tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx tests/e2e/unit/agent/agentQuestionCard.test.tsx
```

Expected: PASS and `ask_question` behavior remains unchanged.

- [ ] **Step 7: Commit after explicit user confirmation**

```powershell
git add src/components/agent/generativeUi/generativeUiForm.tsx src/components/agent/generativeUi/agentGenerativeUiCard.tsx tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx
git commit -m "feat(agent): render generative ui forms"
```

---

### Task 8: Message List and Run Integration

**Files:**
- Modify: `src/components/agent/generativeUi/agentGenerativeUiCard.tsx`
- Modify: `src/components/agent/agentMessageList.tsx`
- Modify: `tests/e2e/unit/agent/agentMessageList.test.tsx`
- Modify: `tests/e2e/unit/agent/agentSdkPage.test.tsx`

**Interfaces:**
- Consumes provider `submitGenerativeUi`
- Consumes provider `sendPromptAction`
- Routes `toolName === "render_ui"` to `AgentGenerativeUiCard`
- Disables display actions while the current session has an active Run

- [x] **Step 1: Write failing integration tests**

Tests:

```ts
it("routes render_ui tool parts to the generative ui card")
it("submits a form with session, run, and invocation ids")
it("sends a display action as a normal user prompt when idle")
it("disables display actions while the run is streaming")
it("announces form waiting without exposing stream deltas")
it("does not send a prompt when idle state changes after the click render")
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentMessageList.test.tsx tests/e2e/unit/agent/agentSdkPage.test.tsx
```

Expected: FAIL because `render_ui` still renders as a generic tool.

- [x] **Step 3: Route the card**

In `AgentMessageList`:

```tsx
part.content.toolName === "render_ui" ? (
  <AgentGenerativeUiCard
    part={part}
    actionsEnabled={!liveRun}
    onSubmit={(input) =>
      onSubmitGenerativeUi({
        sessionId,
        runId: part.runId!,
        invocationId: part.content.invocationId,
        ...input,
      })
    }
    onSendPrompt={onSendPrompt}
  />
) : null
```

Only submit form parts when `part.status === "streaming"` and the Run is active.
Keep the `actionsEnabled={!liveRun}` guard and also rely on
`sendPromptAction()`'s `sendPhase === "idle"` check to close the click race.

- [x] **Step 4: Update run announcement**

If a visible running `render_ui` form exists, announce:

```text
Agent 正在等待你填写表单
```

Generic display cards do not alter the announcement while text is still
streaming.

- [x] **Step 5: Run integration tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentMessageList.test.tsx tests/e2e/unit/agent/agentSdkPage.test.tsx tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx tests/e2e/unit/agent/agentGenerativeUiForm.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit after explicit user confirmation**

```powershell
git add src/components/agent/generativeUi src/components/agent/agentMessageList.tsx tests/e2e/unit/agent/agentMessageList.test.tsx tests/e2e/unit/agent/agentSdkPage.test.tsx
git commit -m "feat(agent): integrate generative ui messages"
```

---

### Task 9: E2E, Real MiMo Verification, and Gates

**Files:**
- Modify: `scripts/fakeAgentProvider.mjs`
- Create: `tests/e2e/modules/agent/generative-ui.e2e.ts`
- Modify: `docs/requirements.md`

**Interfaces:**
- Fake prompts: `生成式UI卡片测试`、`生成式UI表单测试`、`生成式UI多选测试`
- Fake provider emits `render_ui` tool calls and recognizes submitted tool results

- [x] **Step 1: Extend the fake provider**

For `生成式UI卡片测试`, emit a display document containing:

- two metrics;
- one comparison;
- one bar chart;
- one quiz;
- one `send_prompt` action.

For `生成式UI表单测试`, emit a form containing:

- required text;
- number;
- select;
- multiselect;
- toggle.

Recognize all three `render_ui` ToolResult statuses: `displayed`, `submitted`,
and `skipped`. A `displayed` result must not cause the provider to emit the
same `render_ui` call again. After `submitted` or `skipped`, emit a short final
assistant response.

- [x] **Step 2: Write failing browser tests**

Tests:

```ts
test("renders a generative card and sends its prompt action")
test("submits a generative form and continues the same run")
test("skips an optional generative form")
test("restores a waiting form after reload and submits it")
test("stops a waiting generative form")
test("keeps generative ui inside the message viewport on mobile")
```

Assertions:

```ts
await expect(page.getByText("Monthly Revenue")).toBeVisible();
await expect(page.getByRole("img", { name: "月收入柱状图" })).toBeVisible();
await page.getByRole("button", { name: "进一步规划" }).click();
await expect(page.getByLabel("你的消息")).toHaveCount(2);
await expect(page.getByText("已收到表单")).toBeVisible();
```

- [x] **Step 3: Run focused E2E and verify failures**

Run:

```powershell
pnpm build:packages
pnpm test:e2e --grep "generative ui"
```

Expected: FAIL before integration is complete.

- [x] **Step 4: Fix integration issues and rerun**

Run:

```powershell
pnpm build:packages
pnpm test:e2e --grep "generative ui"
```

Expected: PASS on desktop and mobile projects.

- [ ] **Step 5: Run real MiMo verification**

  Display-schema and native-argument verification passed; the form-blocking
  flow is covered by server tests and fake-provider E2E, not yet by a real
  MiMo browser run.

With `AGENT_API_BASE_URL`、`AGENT_API_KEY` and `AGENT_MODEL` copied from the
existing local environment without printing secrets:

1. rebuild workspace package artifacts;
2. restart Gateway and API;
3. prompt for a display card and a form;
4. verify raw arguments contain native arrays/objects, not JSON strings;
5. verify the display tool returns and the form blocks until submit;
6. verify final Session Detail restores both cards.

Expected: both real-model prompts succeed without tool-schema retry loops.

- [x] **Step 6: Update requirement status after implementation review**

Change AG-17 from `提案` to `已实现` only after all gates pass. Keep the links
to research, design, and plan.

- [x] **Step 7: Run full verification**

```powershell
pnpm typecheck
pnpm test
go build ./...
go vet ./...
pnpm test:go
pnpm test:e2e
git diff --check
```

Expected: every command exits 0 and no text file is reported as CRLF.

- [ ] **Step 8: Commit after explicit user confirmation**

```powershell
git add scripts/fakeAgentProvider.mjs tests/e2e/modules/agent/generative-ui.e2e.ts docs/requirements.md
git commit -m "test(agent): cover generative ui flows"
```

## Follow-up 2026-12-17: inline source-ordered submitted form values

### Task F1: Fix the contract and tests

- [x] Update the spec as described in §7.1 and §14.
- [x] Add BUG-017 with the page reproduction and the persisted-ToolResult
  recovery requirement.
- [x] Add deterministic tests proving:
  - submitted values render once as a standard user message bubble;
  - the old “表单已提交” summary is absent;
  - skipped forms also project a user message;
  - the form stays at its source position and the user bubble immediately
    precedes continuation text from the same Run;
  - a completed ToolResult reconstructed after refresh still renders the bubble.

### Task F2: Implement the projection

- [x] Reuse the existing `render_ui` ToolResult; do not change `/ui/submit`,
  `UiBroker`, Run lifecycle, or `ask_question`.
- [x] Keep submitted controls read-only and hydrate them from normalized result
  values when restoring.
- [x] Build the user message only from the validated form title, field labels,
  field order, and normalized values.
- [x] Render the message with the same responsive user-bubble treatment as a
  normal user message.
- [x] Preserve the ToolPart position in the assistant content flow; place the
  submitted/skipped form's user bubble immediately after that ToolPart and
  before later model-Step continuation text.
- [x] Persist one existing text MessagePart per non-empty model Step and expose
  the owning `stepIndex` on ToolInvocation records for reload reconstruction.

### Task F3: Verify

- [x] Run focused Vitest for the form, message list, SDK page, and effect.
- [x] Run `pnpm typecheck`.
- [x] Run the AG-17 Playwright flow and verify 390px/497px layouts.
- [x] Reopen the real MiMo session, submit a form, refresh, and confirm the user
  message remains visible without a duplicate summary.

### Task F4: Keep submitted user messages at conversation level

- [x] Add BUG-018 with the CUA DOM reproduction showing the submitted user
  message nested under the assistant `<article>`.
- [x] Add a failing message-list test proving the submitted user message is a
  top-level article and continuation text starts a new assistant segment.
- [x] Keep `AgentGenerativeUiCard` limited to inline UI and project the synthetic
  submitted/skipped user message from the message-list boundary.
- [x] Add Playwright assertions for the top-level user bubble and two assistant
  segments.
- [x] Refresh the real MiMo session and verify zero nested user articles, one
  rendered form card, and no horizontal overflow.
- [x] Add BUG-019 and merge restored ToolPart/ToolInvocation snapshots by
  `providerCallId` so direct store hydration cannot render duplicate tool cards.

## Self-Review

### Spec Coverage

- 声明式 Schema 与 MiMo 扁平约束：Task 1、Task 4。
- display / form 两种工具行为：Task 2、Task 3。
- 始终可见的内置工具：Task 4。
- 表单 API、幂等、取消和恢复：Task 2、Task 3、Task 5、Task 9。
- 卡片、指标、比较、图表、测验：Task 6。
- 七类表单字段和状态：Task 7。
- send_prompt 空闲门禁：Task 5、Task 8。
- ToolPart 路由、SSE 恢复和错误降级：Task 8、Task 9。
- 安全边界与移动端约束：Task 1、Task 6、Task 7、Task 9。

### Type Consistency

- 工具名始终为 `render_ui`。
- 表单主键始终为 `invocationId`。
- 提交状态始终位于 `uiSubmissionsByInvocationId`。
- 请求动作始终为 `submit | skip`。
- 展示动作始终为 `send_prompt`。
- ToolResult 状态始终为 `displayed | submitted | skipped`。

### Placeholder Scan

- 不使用 `TBD`、临时组件名或未定义函数。
- 每个任务声明消费与产出接口。
- 每个行为都有对应测试任务。
