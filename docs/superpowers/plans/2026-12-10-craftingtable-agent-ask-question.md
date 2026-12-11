# CraftingTable Agent Ask Question Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 Agent Chat 增加阻塞式 `ask_question` 工具，支持单选、多选、文本、自定义补充、跳过、刷新恢复和停止。

**Architecture:** Agent Core 通过现有 ToolInvocation 链路执行一个无超时的内置工具；Gateway 用进程内 QuestionBroker 阻塞 Promise，Answer API 解析等待项后让同一个 Run 继续。前端继续使用 ToolPart 和 SSE，只对 `toolName === "ask_question"` 使用专用卡片。

**Tech Stack:** React 19、TypeScript、Zustand、Zod、Vitest、Playwright、Node HTTP、Go、SQLite。

## Global Constraints

- 基线为 `leeatMvp @ f975e41`，工作分支为 `feat/ask-question-tool`。
- 不新增数据库迁移。
- 不新增 `awaiting_input` Run 状态、问题专用 AgentEvent 或 MessagePart。
- 阻塞期间 Run 保持 `running`；回答后继续同一个 Run。
- Gateway 重启不恢复 pending Promise；沿用现有恢复逻辑把 Run 标记为 `interrupted`。
- 不设置自动超时；只能通过回答、跳过、停止或进程退出结束。
- Agent Core 生成的 `invocationId` 必须在 SSE 和 Session Detail 中保持同值。
- `ask_question` 不受 Skill `allowedTools` 白名单遮蔽。
- 问题、选项、自定义文本均按纯文本渲染；选项控件使用 `fieldset` 和 `legend`。
- 所有文本文件保持 LF；手工编辑使用 `apply_patch`。
- 每个任务先写失败测试，再写最小实现；每个任务结束提交一次。
- 不自动 push 或 merge。

---

### Task 1: 问题契约与答案校验

**Files:**
- Create: `apps/agent-gateway/src/questions/schema.ts`
- Test: `apps/agent-gateway/src/questions/schema.test.ts`

**Interfaces:**
- Produces: `AskQuestionInput`、`AnswerQuestionRequest`、`AskQuestionResult`
- Produces: `askQuestionInputSchema`、`answerQuestionRequestSchema`
- Produces: `normalizeQuestionAnswer(question, request): AskQuestionResult`
- Produces: `QuestionAnswerValidationError`

- [ ] **Step 1: Write failing schema tests**

```ts
import { describe, expect, it } from "vitest";
import {
  QuestionAnswerValidationError,
  answerQuestionRequestSchema,
  askQuestionInputSchema,
  normalizeQuestionAnswer,
} from "./schema";

const single = askQuestionInputSchema.parse({
  question: "选择发布方式",
  type: "single_select",
  options: [
    { id: "now", label: "立即发布" },
    { id: "later", label: "稍后发布" },
  ],
});

describe("ask question schema", () => {
  it("requires at least two unique options for select questions", () => {
    expect(() =>
      askQuestionInputSchema.parse({
        question: "选择",
        type: "single_select",
        options: [{ id: "only", label: "唯一" }],
      }),
    ).toThrow();
  });

  it("normalizes a valid custom answer against server labels", () => {
    const request = answerQuestionRequestSchema.parse({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      clientRequestId: "request-1",
      action: "answer",
      answer: { selectedOptionIds: ["now"], text: "  今天 18:00  " },
    });

    expect(normalizeQuestionAnswer(single, request)).toEqual({
      status: "answered",
      answer: {
        selectedOptionIds: ["now"],
        selectedOptions: [{ id: "now", label: "立即发布" }],
        text: "今天 18:00",
      },
    });
  });

  it("rejects unknown or duplicate option ids", () => {
    const request = answerQuestionRequestSchema.parse({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      clientRequestId: "request-1",
      action: "answer",
      answer: { selectedOptionIds: ["now", "now"] },
    });

    expect(() => normalizeQuestionAnswer(single, request)).toThrow(
      QuestionAnswerValidationError,
    );
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm vitest run apps/agent-gateway/src/questions/schema.test.ts`

Expected: FAIL because `./schema` does not exist.

- [ ] **Step 3: Implement schemas and answer normalization**

```ts
import { z } from "zod";

export const askQuestionOptionSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional(),
});

export const askQuestionInputSchema = z
  .object({
    question: z.string().trim().min(1).max(500),
    type: z.enum(["single_select", "multi_select", "text"]),
    options: z.array(askQuestionOptionSchema).min(2).max(10).optional(),
    allowCustom: z.boolean().default(true),
    placeholder: z.string().trim().max(200).optional(),
    minSelections: z.number().int().min(1).optional(),
    maxSelections: z.number().int().min(1).optional(),
  })
  .superRefine((value, context) => {
    if (value.type !== "text" && !value.options) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "select questions require options",
      });
    }
    const ids = value.options?.map((option) => option.id) ?? [];
    const labels = value.options?.map((option) => option.label) ?? [];
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "option ids must be unique",
      });
    }
    if (new Set(labels).size !== labels.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "option labels must be unique",
      });
    }
    if (value.type === "multi_select") {
      const optionCount = value.options?.length ?? 0;
      const min = value.minSelections ?? 1;
      const max = value.maxSelections ?? optionCount;
      if (min > max || max > optionCount) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["minSelections"],
          message: "invalid selection bounds",
        });
      }
    }
  });

export const answerQuestionRequestSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(200),
    runId: z.string().trim().min(1).max(200),
    invocationId: z.string().trim().min(1).max(200),
    clientRequestId: z.string().trim().min(1).max(200),
    action: z.enum(["answer", "skip"]),
    answer: z
      .object({
        selectedOptionIds: z.array(z.string()).max(10),
        text: z.string().max(4_000).optional(),
      })
      .optional(),
  })
  .superRefine((value, context) => {
    if (value.action === "answer" && !value.answer) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["answer"],
        message: "answer is required",
      });
    }
  });

export type AskQuestionInput = z.infer<typeof askQuestionInputSchema>;
export type AnswerQuestionRequest = z.infer<
  typeof answerQuestionRequestSchema
>;
export type AskQuestionResult =
  | {
      status: "answered";
      answer: {
        selectedOptionIds: string[];
        selectedOptions: Array<{ id: string; label: string }>;
        text?: string;
      };
    }
  | { status: "skipped" };

export class QuestionAnswerValidationError extends Error {}

export function normalizeQuestionAnswer(
  question: AskQuestionInput,
  request: AnswerQuestionRequest,
): AskQuestionResult {
  if (request.action === "skip") {
    return { status: "skipped" };
  }
  const answer = request.answer!;
  const ids = answer.selectedOptionIds;
  const text = answer.text?.trim() || undefined;
  if (new Set(ids).size !== ids.length) {
    throw new QuestionAnswerValidationError("选项不能重复");
  }
  if (question.type === "text") {
    if (ids.length > 0 || !text || text.length > 4_000) {
      throw new QuestionAnswerValidationError("文本答案无效");
    }
    return {
      status: "answered",
      answer: { selectedOptionIds: [], selectedOptions: [], text },
    };
  }
  const options = question.options ?? [];
  const selectedOptions = ids.map((id) => options.find((item) => item.id === id));
  if (selectedOptions.some((option) => option === undefined)) {
    throw new QuestionAnswerValidationError("选项不存在");
  }
  if (question.type === "single_select" && ids.length !== 1) {
    throw new QuestionAnswerValidationError("单选必须选择一个选项");
  }
  if (question.type === "multi_select") {
    const min = question.minSelections ?? 1;
    const max = question.maxSelections ?? options.length;
    if (ids.length < min || ids.length > max) {
      throw new QuestionAnswerValidationError("选择数量超出限制");
    }
  }
  if (text && question.allowCustom === false) {
    throw new QuestionAnswerValidationError("当前问题不允许自定义答案");
  }
  return {
    status: "answered",
    answer: {
      selectedOptionIds: ids,
      selectedOptions: selectedOptions as Array<{ id: string; label: string }>,
      ...(text ? { text } : {}),
    },
  };
}
```

- [ ] **Step 4: Add boundary tests and run**

Add tests for text length `1..4000`, multi-select min/max, `allowCustom=false`, skip, and duplicate labels.

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/questions/schema.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/agent-gateway/src/questions/schema.ts apps/agent-gateway/src/questions/schema.test.ts
git commit -m "feat(agent): define ask question contracts"
```

---

### Task 2: QuestionBroker

**Files:**
- Create: `apps/agent-gateway/src/questions/broker.ts`
- Test: `apps/agent-gateway/src/questions/broker.test.ts`

**Interfaces:**
- Consumes: `AskQuestionInput`、`AnswerQuestionRequest`、`AskQuestionResult`
- Produces: `new QuestionBroker()`
- Produces: `wait(input, signal): Promise<AskQuestionResult>`
- Produces: `submit(request): { invocationId: string; status: "accepted" }`
- Produces: `clearRun(runId): void`
- Produces: `QuestionBrokerError` with stable `code` and `status`

- [ ] **Step 1: Write failing broker tests**

```ts
import { describe, expect, it } from "vitest";
import { QuestionBroker, QuestionBrokerError } from "./broker";
import {
  answerQuestionRequestSchema,
  askQuestionInputSchema,
} from "./schema";

const question = askQuestionInputSchema.parse({
  question: "选择时间",
  type: "single_select",
  options: [
    { id: "am", label: "上午" },
    { id: "pm", label: "下午" },
  ],
});

function request(clientRequestId = "answer-1") {
  return answerQuestionRequestSchema.parse({
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    clientRequestId,
    action: "answer",
    answer: { selectedOptionIds: ["pm"] },
  });
}

describe("QuestionBroker", () => {
  it("resolves once and keeps idempotent retries until run cleanup", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(
      {
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        providerCallId: "provider-1",
        question,
      },
      controller.signal,
    );

    expect(broker.submit(request())).toEqual({
      invocationId: "tool-1",
      status: "accepted",
    });
    await expect(pending).resolves.toMatchObject({ status: "answered" });
    expect(broker.submit(request())).toMatchObject({ status: "accepted" });
    expect(() => broker.submit(request("answer-2"))).toThrowError(
      expect.objectContaining({
        code: "AGENT_QUESTION_ALREADY_ANSWERED",
      }),
    );

    broker.clearRun("run-1");
    expect(() => broker.submit(request("answer-3"))).toThrow(QuestionBrokerError);
  });

  it("rejects and removes a pending question when the Run aborts", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(
      {
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        providerCallId: "provider-1",
        question,
      },
      controller.signal,
    );
    controller.abort(new DOMException("stopped", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({ code: "AGENT_QUESTION_NOT_FOUND" }),
    );
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm vitest run apps/agent-gateway/src/questions/broker.test.ts`

Expected: FAIL because `./broker` does not exist.

- [ ] **Step 3: Implement the broker**

```ts
import type {
  AnswerQuestionRequest,
  AskQuestionInput,
  AskQuestionResult,
} from "./schema";
import {
  QuestionAnswerValidationError,
  normalizeQuestionAnswer,
} from "./schema";

type RegisterQuestionInput = {
  sessionId: string;
  runId: string;
  invocationId: string;
  providerCallId: string;
  question: AskQuestionInput;
};

type ResolvedRequest = {
  clientRequestId: string;
  fingerprint: string;
};

type Entry = RegisterQuestionInput & {
  state: "pending" | "resolved";
  resolve: (result: AskQuestionResult) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  onAbort: () => void;
  resolvedRequest?: ResolvedRequest;
};

export class QuestionBrokerError extends Error {
  constructor(
    readonly code:
      | "AGENT_QUESTION_NOT_FOUND"
      | "AGENT_QUESTION_ALREADY_ANSWERED"
      | "AGENT_QUESTION_INVALID_ANSWER",
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "QuestionBrokerError";
  }
}

function requestFingerprint(request: AnswerQuestionRequest): string {
  return JSON.stringify({
    action: request.action,
    selectedOptionIds: request.answer?.selectedOptionIds ?? [],
    text: request.answer?.text?.trim() || undefined,
  });
}

export class QuestionBroker {
  readonly #entries = new Map<string, Entry>();

  wait(input: RegisterQuestionInput, signal: AbortSignal) {
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }
    if (this.#entries.has(input.invocationId)) {
      return Promise.reject(
        new Error(`Question ${input.invocationId} is already registered`),
      );
    }
    return new Promise<AskQuestionResult>((resolve, reject) => {
      const entry = {} as Entry;
      const onAbort = () => {
        if (entry.state !== "pending") {
          return;
        }
        this.#entries.delete(input.invocationId);
        reject(signal.reason ?? new DOMException("stopped", "AbortError"));
      };
      Object.assign(entry, input, {
        state: "pending" as const,
        resolve,
        reject,
        signal,
        onAbort,
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.#entries.set(input.invocationId, entry);
    });
  }

  submit(request: AnswerQuestionRequest) {
    const entry = this.#entries.get(request.invocationId);
    if (
      !entry ||
      entry.sessionId !== request.sessionId ||
      entry.runId !== request.runId
    ) {
      throw new QuestionBrokerError(
        "AGENT_QUESTION_NOT_FOUND",
        404,
        "问题不存在或已失效",
      );
    }
    const fingerprint = requestFingerprint(request);
    if (entry.state === "resolved") {
      if (
        entry.resolvedRequest?.clientRequestId === request.clientRequestId &&
        entry.resolvedRequest.fingerprint === fingerprint
      ) {
        return { invocationId: entry.invocationId, status: "accepted" as const };
      }
      throw new QuestionBrokerError(
        "AGENT_QUESTION_ALREADY_ANSWERED",
        409,
        "问题已经回答或跳过",
      );
    }

    let result: AskQuestionResult;
    try {
      result = normalizeQuestionAnswer(entry.question, request);
    } catch (error) {
      if (error instanceof QuestionAnswerValidationError) {
        throw new QuestionBrokerError(
          "AGENT_QUESTION_INVALID_ANSWER",
          400,
          error.message,
        );
      }
      throw error;
    }

    entry.state = "resolved";
    entry.resolvedRequest = { clientRequestId: request.clientRequestId, fingerprint };
    entry.signal.removeEventListener("abort", entry.onAbort);
    entry.resolve(result);
    return { invocationId: entry.invocationId, status: "accepted" as const };
  }

  clearRun(runId: string) {
    for (const [invocationId, entry] of this.#entries) {
      if (entry.runId !== runId) {
        continue;
      }
      if (entry.state === "pending") {
        entry.signal.removeEventListener("abort", entry.onAbort);
        entry.reject(new DOMException("Run ended", "AbortError"));
      }
      this.#entries.delete(invocationId);
    }
  }
}
```

- [ ] **Step 4: Run broker and schema tests**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/questions/schema.test.ts apps/agent-gateway/src/questions/broker.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/agent-gateway/src/questions/broker.ts apps/agent-gateway/src/questions/broker.test.ts
git commit -m "feat(agent): add in-memory question broker"
```

---

### Task 3: Tool Context 与无超时能力

**Files:**
- Modify: `packages/agent-tools/src/types.ts`
- Modify: `packages/agent-tools/src/registry.ts`
- Modify: `packages/agent-tools/src/execute.ts`
- Modify: `packages/agent-tools/src/tools.test.ts`
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `packages/agent-core/src/core.test.ts`

**Interfaces:**
- Produces: `ToolContext.invocationId?: string`
- Produces: `ToolContext.providerCallId?: string`
- Produces: `ToolDefinition.timeoutMs: number | null`
- `null` disables the timeout timer; omitted still defaults to 10 seconds.

- [ ] **Step 1: Write failing timeout and context tests**

```ts
it("does not time out a tool whose timeout is null", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const registry = new ToolRegistry().register(
    defineTool({
      name: "wait_forever",
      version: "1.0.0",
      description: "Wait until answered.",
      inputSchema: z.object({}),
      timeoutMs: null,
      sideEffect: false,
      idempotent: false,
      execute: (_input, _context, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(signal.reason),
            { once: true },
          );
        }),
    }),
  );
  const execution = executeTool({
    registry,
    toolName: "wait_forever",
    input: {},
    context: { runId: "run-1" },
    signal: controller.signal,
  });

  await vi.advanceTimersByTimeAsync(60_000);
  controller.abort(new DOMException("stopped", "AbortError"));
  await expect(execution).resolves.toMatchObject({
    error: { code: "TOOL_CANCELLED" },
  });
  vi.useRealTimers();
});

it("injects the persisted invocation identity into ToolContext", async () => {
  let seen: Record<string, unknown> | undefined;
  const tool = defineTool({
    name: "inspect_context",
    version: "1.0.0",
    description: "Inspect context.",
    inputSchema: z.object({}),
    sideEffect: false,
    idempotent: true,
    execute: (_input, context) => {
      seen = context;
      return { ok: true };
    },
  });
  const model = createModel([
    [
      {
        type: "tool-call",
        providerCallId: "provider-call-1",
        toolName: "inspect_context",
        arguments: {},
      },
    ],
    [{ type: "text-delta", text: "done" }, { type: "finish", finishReason: "stop" }],
  ]);
  const core = createAgentCore({
    model,
    tools: new ToolRegistry().register(tool),
    store: new RecordingStore(),
  });

  await collect(
    core.run({
      sessionId: "session-1",
      runId: "run-1",
      userMessage: "inspect",
    }),
  );

  expect(seen).toMatchObject({
    invocationId: expect.any(String),
    providerCallId: "provider-call-1",
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run:

```powershell
pnpm vitest run packages/agent-tools/src/tools.test.ts packages/agent-core/src/core.test.ts
```

Expected: FAIL because `timeoutMs: null` is rejected and context fields are absent.

- [ ] **Step 3: Implement context and nullable timeout**

```ts
export type ToolContext = {
  runId: string;
  sessionId?: string;
  stepId?: string;
  invocationId?: string;
  providerCallId?: string;
  permissions?: readonly string[];
} & Record<string, unknown>;
```

In `defineTool`:

```ts
const timeoutMs =
  options.timeoutMs === undefined
    ? DEFAULT_TOOL_TIMEOUT_MS
    : options.timeoutMs;
if (
  timeoutMs !== null &&
  (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
) {
  throw new ToolRegistryError(
    "TOOL_INVALID_DEFINITION",
    `Tool ${options.name} limits must be positive`,
  );
}
```

In `executeWithControls`, create a timer only when timeout is numeric:

```ts
if (tool.timeoutMs !== null) {
  timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
    signal.removeEventListener("abort", onAbort);
    rejectFailure(new ToolTimeoutError());
  }, tool.timeoutMs);
}
```

In `packages/agent-core/src/engine.ts`, inject both identities:

```ts
context: {
  ...input.context,
  runId,
  sessionId: input.sessionId,
  stepId,
  invocationId,
  providerCallId: toolCall.providerCallId,
  permissions: callOptions.permissions ?? [],
},
```

- [ ] **Step 4: Run package tests**

Run:

```powershell
pnpm vitest run packages/agent-tools/src/tools.test.ts packages/agent-core/src/core.test.ts
```

Expected: PASS, and the existing 5 ms timeout test still passes.

- [ ] **Step 5: Commit**

```powershell
git add packages/agent-tools/src packages/agent-core/src/engine.ts packages/agent-core/src/core.test.ts
git commit -m "feat(agent): support blocking tools and invocation context"
```

---

### Task 4: 持久化稳定的 invocationId

**Files:**
- Modify: `packages/agent/src/store/types.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.test.ts`
- Modify: `apps/agent-gateway/src/store/goHttpAgentStore.test.ts`
- Modify: `server/internal/agent/core/repository.go`
- Modify: `server/internal/agent/access/internal_gateway_controller.go`
- Modify: `server/internal/agent/access/internal_gateway_controller_test.go`
- Modify: `server/internal/platform/store/tool_store.go`
- Modify: `tests/e2e/integration/agent_tools_persistence.integration_test.go`

**Interfaces:**
- Consumes: Core 的 `StartAgentToolInvocationRecord.invocationId`
- Produces: `StartToolInvocationInput.invocationId`
- Produces: Go `BeginAgentToolCallRecord.InvocationID`
- Guarantees: SSE `tool-start.invocationId === SessionDetail.toolInvocations[].id`

- [ ] **Step 1: Write failing identity tests**

In `apps/agent-gateway/src/runtime/builtin.test.ts`:

```ts
expect(store.startToolInvocation).toHaveBeenCalledWith(
  expect.objectContaining({ invocationId: "tool-fixed" }),
);
```

In `server/internal/agent/access/internal_gateway_controller_test.go`, send:

```go
map[string]any{
    "invocationId":  "tool-invocation-fixed",
    "runId":         result.RunID,
    "parentStepId":  result.InitialModelStepID,
    "providerCallId": "provider-call-1",
    "toolName":      "today_search",
    "toolVersion":   "1.0.0",
    "skillName":     "today",
    "skillVersion":  "1.0.0",
    "arguments":     map[string]any{"query": "today"},
}
```

Then assert:

```go
if invocation.ID != "tool-invocation-fixed" {
    t.Fatalf("invocation id = %q", invocation.ID)
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/runtime/builtin.test.ts apps/agent-gateway/src/store/goHttpAgentStore.test.ts
go test ./server/internal/agent/access ./server/internal/platform/store ./tests/e2e/integration -run "Tool|Agent"
```

Expected: TypeScript rejects the missing source field; Go returns a generated ID instead of the requested ID.

- [ ] **Step 3: Thread the ID through TypeScript**

```ts
export type StartToolInvocationInput = {
  invocationId: string;
  runId: string;
  stepId: string;
  providerCallId: string;
  toolName: string;
  toolVersion: string;
  skillName: string;
  skillVersion: string;
  arguments: unknown;
};
```

In `AgentStoreRunAdapter.startToolInvocation`:

```ts
await this.#store.startToolInvocation({
  invocationId: input.invocationId,
  runId: input.runId,
  stepId,
  providerCallId: input.providerCallId,
  toolName: input.toolName,
  toolVersion: input.toolVersion,
  skillName: input.skillName,
  skillVersion: input.skillVersion,
  arguments: input.arguments,
});
```

- [ ] **Step 4: Thread the ID through Go**

Add `InvocationID string` to the request and repository records, validate it with `validAgentIdentifier`, and use it in `CreateAgentToolCall`:

```go
invocationID := strings.TrimSpace(input.InvocationID)
if invocationID == "" {
    var err error
    invocationID, err = newID()
    if err != nil {
        return fmt.Errorf("create tool invocation id: %w", err)
    }
}
```

The controller must reject an empty `invocationId`; the fallback only protects existing internal callers and tests.

- [ ] **Step 5: Run identity tests**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/runtime/builtin.test.ts apps/agent-gateway/src/store/goHttpAgentStore.test.ts
go test ./server/internal/agent/access ./server/internal/platform/store ./tests/e2e/integration -run "Tool|Agent"
go build ./...
```

Expected: PASS; no migration file is added.

- [ ] **Step 6: Commit**

```powershell
git add packages/agent/src/store/types.ts apps/agent-gateway/src/runtime apps/agent-gateway/src/store server/internal/agent/core/repository.go server/internal/agent/access server/internal/platform/store/tool_store.go tests/e2e/integration/agent_tools_persistence.integration_test.go
git commit -m "feat(agent): persist core tool invocation ids"
```

---

### Task 5: 注册并始终暴露 ask_question

**Files:**
- Create: `packages/agent-core/src/builtins/ask-question.ts`
- Create: `apps/agent-gateway/src/tools/askQuestion.ts`
- Create: `apps/agent-gateway/src/tools/askQuestion.test.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/index.ts`
- Modify: `packages/agent-core/src/core.test.ts`
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`
- Modify: `apps/agent-gateway/src/main.ts`

**Interfaces:**
- Produces: `ASK_QUESTION_TOOL_NAME = "ask_question"`
- Produces: `createAskQuestionTool(broker): ToolDefinition<AskQuestionInput>`
- `exposedToolNames` always includes `ask_question` when it is registered.

- [ ] **Step 1: Write failing exposure and tool tests**

```ts
it("keeps ask_question available before and after Skill activation", () => {
  expect(
    exposedToolNames({
      toolNames: ["today_search", "ask_question"],
      hasSkills: true,
      activeSkills: [],
    }),
  ).toEqual(["ask_question", "skill_load"]);

  expect(
    exposedToolNames({
      toolNames: ["today_search", "ask_question"],
      hasSkills: true,
      activeSkills: [{ allowedTools: ["today_search"] } as never],
    }),
  ).toEqual(["ask_question", "today_search"]);
});

it("blocks until the broker resolves the question", async () => {
  const broker = new QuestionBroker();
  const tool = createAskQuestionTool(broker);
  const execution = executeTool({
    registry: new ToolRegistry([tool]),
    toolName: "ask_question",
    input: {
      question: "选择执行时间",
      type: "single_select",
      options: [
        { id: "now", label: "立即" },
        { id: "later", label: "稍后" },
      ],
    },
    context: {
      runId: "run-1",
      sessionId: "session-1",
      invocationId: "tool-1",
      providerCallId: "provider-1",
    },
    signal: new AbortController().signal,
  });

  await Promise.resolve();
  broker.submit(
    answerQuestionRequestSchema.parse({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      clientRequestId: "answer-1",
      action: "skip",
    }),
  );

  await expect(execution).resolves.toMatchObject({
    output: { status: "skipped" },
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run packages/agent-core/src/core.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts
```

Expected: FAIL because the built-in name, always-exposed behavior, and tool do not exist.

- [ ] **Step 3: Implement the built-in name and tool**

```ts
export const ASK_QUESTION_TOOL_NAME = "ask_question";
```

```ts
export function createAskQuestionTool(broker: QuestionBroker) {
  return defineTool<AskQuestionInput>({
    name: ASK_QUESTION_TOOL_NAME,
    version: "1.0.0",
    description:
      "Ask the user exactly one blocking question and wait for the answer or skip.",
    inputSchema: askQuestionInputSchema,
    timeoutMs: null,
    sideEffect: false,
    idempotent: false,
    execute: (input, context, signal) => {
      if (
        !context.sessionId ||
        !context.invocationId ||
        !context.providerCallId
      ) {
        throw new Error("ask_question requires invocation context");
      }
      return broker.wait(
        {
          sessionId: context.sessionId,
          runId: context.runId,
          invocationId: context.invocationId,
          providerCallId: context.providerCallId,
          question: input,
        },
        signal,
      );
    },
  });
}
```

In `exposedToolNames`, merge always-available names before Skill tools:

```ts
const alwaysAvailable = options.toolNames.includes(ASK_QUESTION_TOOL_NAME)
  ? [SKILL_LOAD_TOOL_NAME, ASK_QUESTION_TOOL_NAME]
  : [SKILL_LOAD_TOOL_NAME];
if (options.activeSkills.length === 0) {
  return Object.freeze(alwaysAvailable.sort());
}
return Object.freeze(
  [...new Set([...alwaysAvailable, ...allowed])].sort(),
);
```

In `main.ts`, build tools and Skills once per Run so the broker instance is captured:

```ts
const baseTools = createTodayRuntimeTools(config.goAPIURL);

createCore: ({ runStore, questionBroker }) => {
  const tools = new ToolRegistry([
    ...baseTools.list(),
    createAskQuestionTool(questionBroker),
  ]);
  return createAgentCore({
    model: modelPort,
    tools,
    skills: createTodayRuntimeSkills(tools),
    store: runStore,
    instructions,
    policies: { maxSteps: config.maxSteps },
  });
},
```

- [ ] **Step 4: Run core and tool tests**

Run:

```powershell
pnpm vitest run packages/agent-core/src/core.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add packages/agent-core/src apps/agent-gateway/src/tools apps/agent-gateway/src/runtime/builtin.ts apps/agent-gateway/src/main.ts
git commit -m "feat(agent): register ask question tool"
```

---

### Task 6: Gateway Answer API 与取消清理

**Files:**
- Modify: `apps/agent-gateway/src/runtime/builtin.ts`
- Modify: `apps/agent-gateway/src/server.ts`
- Modify: `apps/agent-gateway/src/server.test.ts`

**Interfaces:**
- Consumes: `QuestionBroker`
- Produces: `POST /api/agent/question/answer`
- Produces success `{ data: { invocationId, status: "accepted" } }`
- Produces stable errors `AGENT_QUESTION_NOT_FOUND`、`AGENT_QUESTION_ALREADY_ANSWERED`、`AGENT_QUESTION_INVALID_ANSWER`、`AGENT_RUN_NOT_ACTIVE`

- [ ] **Step 1: Write failing Gateway tests**

Test the complete flow with an actual `createAgentCore`:

```ts
const model: ModelPort = {
  provider: "test",
  modelId: "ask-once",
  async *stream(request) {
    const hasToolResult = request.messages.some((message) => message.role === "tool");
    if (!hasToolResult) {
      yield {
        type: "tool-call",
        providerCallId: "provider-ask-1",
        toolName: "ask_question",
        arguments: {
          question: "选择发布时间",
          type: "single_select",
          options: [
            { id: "now", label: "立即" },
            { id: "later", label: "稍后" },
          ],
        },
      };
      yield { type: "finish", finishReason: "tool_calls" };
      return;
    }
    yield { type: "text-delta", text: "已收到选择" };
    yield { type: "finish", finishReason: "stop" };
  },
};
```

The test must:

1. create a session and POST `/api/agent/chat`;
2. read SSE until `tool-start` and capture `invocationId`;
3. POST `/api/agent/question/answer` with `action: "answer"`;
4. POST the same body again before the core is released and expect accepted;
5. POST a different `clientRequestId` and expect `409 AGENT_QUESTION_ALREADY_ANSWERED`;
6. release the core, then read until `tool-result` and `run-finish`.

Use a `release` promise inside the model's second stream so the Run remains active
after the answer resolves the tool but before the final answer completes:

```ts
let release!: () => void;
const held = new Promise<void>((resolve) => {
  release = resolve;
});

const model: ModelPort = {
  provider: "test",
  modelId: "ask-held",
  async *stream(request) {
    const hasToolResult = request.messages.some((message) => message.role === "tool");
    if (!hasToolResult) {
      yield {
        type: "tool-call",
        providerCallId: "provider-ask-1",
        toolName: "ask_question",
        arguments: {
          question: "选择发布时间",
          type: "single_select",
          options: [
            { id: "now", label: "立即" },
            { id: "later", label: "稍后" },
          ],
        },
      };
      yield { type: "finish", finishReason: "tool_calls" };
      return;
    }
    await held;
    yield { type: "text-delta", text: "已收到选择" };
    yield { type: "finish", finishReason: "stop" };
  },
};
```

Also add:

```ts
expect(invalid.response.status).toBe(400);
expect(invalid.body.error.code).toBe("AGENT_QUESTION_INVALID_ANSWER");
expect(inactive.response.status).toBe(409);
expect(inactive.body.error.code).toBe("AGENT_RUN_NOT_ACTIVE");
```

- [ ] **Step 2: Run the Gateway test and verify it fails**

Run: `pnpm vitest run apps/agent-gateway/src/server.test.ts`

Expected: FAIL because the route returns 404.

- [ ] **Step 3: Add broker lifecycle to server creation**

```ts
const manager = new RunManager();
const questionBroker = new QuestionBroker();

core =
  options.core ??
  options.createCore!({
    run,
    runStore: adapter,
    signal: managedRun.abortController.signal,
    questionBroker,
  });
```

Ensure `onEnd` always cleans the Run's entries:

```ts
onEnd: async () => {
  try {
    await adapter.finalizeObserved(
      managedRun.abortController.signal.aborted,
    );
  } finally {
    questionBroker.clearRun(run.runId);
  }
},
```

- [ ] **Step 4: Add the answer route before chat routing**

```ts
if (
  request.method === "POST" &&
  url.pathname === "/api/agent/question/answer"
) {
  const body = await readJson<unknown>(request);
  const parsed = answerQuestionRequestSchema.safeParse(body);
  if (!parsed.success) {
    writeError(response, 400, "VALIDATION_ERROR", "回答参数无效");
    return;
  }
  const activeRun = manager.get(parsed.data.runId);
  if (
    !activeRun ||
    activeRun.sessionId !== parsed.data.sessionId
  ) {
    writeError(
      response,
      409,
      "AGENT_RUN_NOT_ACTIVE",
      "运行不存在或已结束",
    );
    return;
  }
  try {
    const accepted = questionBroker.submit(parsed.data);
    writeJson(response, 200, { data: accepted });
  } catch (error) {
    if (error instanceof QuestionBrokerError) {
      writeError(response, error.status, error.code, error.message);
      return;
    }
    throw error;
  }
  return;
}
```

- [ ] **Step 5: Add stop and reconnect assertions**

Add one test that cancels while pending and asserts:

```ts
expect(events).toContain("tool-error");
expect(cancelled.body.data.status).toBe("cancelled");
```

Add one test that disconnects the first SSE client, reconnects with the session stream, then answers and observes the same `runId` finish.

- [ ] **Step 6: Run Gateway tests**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/server.test.ts apps/agent-gateway/src/questions/broker.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add apps/agent-gateway/src/server.ts apps/agent-gateway/src/server.test.ts apps/agent-gateway/src/runtime/builtin.ts
git commit -m "feat(agent): add question answer endpoint"
```

---

### Task 7: 前端契约、Transport 与 invocationId 投影

**Files:**
- Create: `src/models/agentQuestion.ts`
- Create: `tests/e2e/unit/agent/agentQuestion.test.ts`
- Modify: `src/models/agentContracts.ts`
- Modify: `src/models/agentTransport.ts`
- Modify: `src/models/agentModel.ts`
- Modify: `src/models/fakeAgentModel.ts`
- Modify: `src/models/agentToolParts.ts`
- Modify: `src/models/agentSdkAdapter.ts`
- Modify: `tests/e2e/unit/agent/agentSessionModel.test.ts`
- Modify: `tests/e2e/unit/agent/agentSdkAdapter.test.ts`
- Modify: `tests/e2e/unit/agent/agentStore.test.ts`

**Interfaces:**
- Produces: `AgentQuestionInput`、`AgentQuestionAnswer`、`AgentQuestionResult`
- Produces: `answerAgentQuestion(input)`
- Produces: `AgentSessionClient.answerQuestion(input)`
- Adds: `AgentToolPartContent.invocationId: string`
- Guarantees: refresh projection retains `invocationId`

- [ ] **Step 1: Write failing model and projection tests**

```ts
it("posts answers through the gateway", async () => {
  const fetchImpl = gatewayFetch();
  const model = createApiAgentSessionClient({
    gatewayBaseUrl: "http://gateway.test/api/agent",
    fetchImpl,
  });

  await model.answerQuestion({
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    clientRequestId: "answer-1",
    action: "answer",
    answer: { selectedOptionIds: ["now"] },
  });

  expect(fetchImpl).toHaveBeenCalledWith(
    "http://gateway.test/api/agent/question/answer",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "answer-1",
        action: "answer",
        answer: { selectedOptionIds: ["now"] },
      }),
    }),
  );
});
```

Add a projection fixture with `toolInvocations[0].id = "tool-invocation-1"` and assert:

```ts
expect(uiMessages[0].parts[0]).toMatchObject({
  invocationId: "tool-invocation-1",
});

const projected = projectAgentUiMessages("session-1", uiMessages);
expect(projected.parts[0]).toMatchObject({
  type: "tool",
  content: { invocationId: "tool-invocation-1" },
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSessionModel.test.ts tests/e2e/unit/agent/agentSdkAdapter.test.ts tests/e2e/unit/agent/agentStore.test.ts tests/e2e/unit/agent/agentQuestion.test.ts
```

Expected: FAIL because the answer transport and identity field do not exist.

- [ ] **Step 3: Add frontend question schemas and parsers**

In `src/models/agentQuestion.ts`, mirror the Gateway runtime constraints with Zod and export:

```ts
export function askQuestionInput(value: unknown): AgentQuestionInput | null {
  const parsed = agentQuestionInputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function askQuestionResult(
  result: AgentToolResult | null,
): AgentQuestionResult | null {
  const value = result?.content?.find((block) => block.type === "json")?.json;
  const parsed = agentQuestionResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
```

Add these error codes to `agentErrorCodes`:

```ts
"AGENT_RUN_NOT_ACTIVE",
"AGENT_QUESTION_NOT_FOUND",
"AGENT_QUESTION_ALREADY_ANSWERED",
"AGENT_QUESTION_INVALID_ANSWER",
```

- [ ] **Step 4: Add transport and model method**

```ts
export async function answerAgentQuestion(input: {
  gatewayBaseUrl: string;
  request: AnswerAgentQuestionRequest;
  fetchImpl: AgentFetch;
}) {
  return postJSON<{ invocationId: string; status: "accepted" }>(
    `${input.gatewayBaseUrl}/question/answer`,
    input.request,
    input.fetchImpl,
  );
}
```

Expose `answerQuestion` from `createApiAgentSessionClient`; map failures with
`modelError(cause, "NETWORK_ERROR", "提交问题答案失败")`.

- [ ] **Step 5: Preserve invocationId through every projection**

```ts
export type AgentToolPartContent = {
  type: "tool";
  invocationId: string;
  providerCallId: string;
  toolName: string;
  toolVersion: string;
  arguments: unknown;
  result: AgentToolResult | null;
  truncated: boolean;
};
```

In `toolInvocationToPart` use `id: invocation.id` and set
`invocationId: invocation.id`. In the SDK adapter map both
`part.invocationId` and `invocation.id`. In `projectToolPart`, emit
`invocationId: part.invocationId ?? part.toolCallId`.

- [ ] **Step 6: Run frontend model tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentSessionModel.test.ts tests/e2e/unit/agent/agentSdkAdapter.test.ts tests/e2e/unit/agent/agentStore.test.ts tests/e2e/unit/agent/agentQuestion.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/models tests/e2e/unit/agent/agentSessionModel.test.ts tests/e2e/unit/agent/agentSdkAdapter.test.ts tests/e2e/unit/agent/agentStore.test.ts tests/e2e/unit/agent/agentQuestion.test.ts
git commit -m "feat(agent): transport question answers"
```

---

### Task 8: Effect、Store 与 Provider 动作

**Files:**
- Modify: `src/controllers/stores/agentStore.ts`
- Modify: `src/controllers/effects/useAgentEffect.ts`
- Modify: `src/controllers/AgentRunProvider.tsx`
- Modify: `src/pages/agent/index.tsx`
- Modify: `tests/e2e/unit/agent/agentEffect.test.ts`
- Modify: `tests/e2e/unit/agent/agentSdkPage.test.tsx`

**Interfaces:**
- Produces store action `setQuestionSubmission(invocationId, state?)`
- Produces effect action `answerQuestion(input): Promise<Result<...>>`
- Produces provider action `answerQuestion(input): void`
- Reuses one `clientRequestId` per invocation until the request succeeds

- [ ] **Step 1: Write failing effect tests**

```ts
it("submits and records an accepted answer", async () => {
  const model = fakeModel();
  vi.mocked(model.answerQuestion).mockResolvedValue([
    { invocationId: "tool-1", status: "accepted" },
    null,
  ]);
  const effect = createAgentEffect(model);

  await effect.answerQuestion({
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    action: "answer",
    answer: { selectedOptionIds: ["now"] },
  });

  expect(model.answerQuestion).toHaveBeenCalledWith(
    expect.objectContaining({
      invocationId: "tool-1",
      clientRequestId: expect.any(String),
    }),
  );
  expect(
    useAgentStore.getState().questionSubmissionsByInvocationId["tool-1"],
  ).toMatchObject({ phase: "accepted" });
});

it("keeps the same request id when retrying after a network error", async () => {
  const model = fakeModel();
  vi.mocked(model.answerQuestion)
    .mockResolvedValueOnce([
      null,
      {
        code: "NETWORK_ERROR",
        kind: "network",
        message: "offline",
        retryable: true,
      },
    ])
    .mockResolvedValueOnce([
      { invocationId: "tool-1", status: "accepted" },
      null,
    ]);
  const effect = createAgentEffect(model);
  const input = {
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    action: "answer" as const,
    answer: { selectedOptionIds: ["now"] },
  };

  await effect.answerQuestion(input);
  await effect.answerQuestion(input);

  const calls = vi.mocked(model.answerQuestion).mock.calls;
  expect(calls[0]?.[0].clientRequestId).toBe(calls[1]?.[0].clientRequestId);
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentEffect.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx
```

Expected: FAIL because `answerQuestion` and submission state are absent.

- [ ] **Step 3: Add store submission state**

```ts
export type QuestionSubmissionState = {
  phase: "submitting" | "accepted" | "error";
  clientRequestId: string;
  error?: AgentError;
};

questionSubmissionsByInvocationId: Record<string, QuestionSubmissionState>;
```

Implement:

```ts
setQuestionSubmission: (invocationId, submission) =>
  set((state) => {
    const next = { ...state.questionSubmissionsByInvocationId };
    if (submission) {
      next[invocationId] = submission;
    } else {
      delete next[invocationId];
    }
    return { questionSubmissionsByInvocationId: next };
  });
```

- [ ] **Step 4: Implement the effect action**

```ts
const answerQuestion = async (input: {
  sessionId: string;
  runId: string;
  invocationId: string;
  action: "answer" | "skip";
  answer?: { selectedOptionIds: string[]; text?: string };
}) => {
  const store = useAgentStore.getState();
  const current =
    store.questionSubmissionsByInvocationId[input.invocationId];
  const clientRequestId = current?.clientRequestId ?? createId();
  store.setQuestionSubmission(input.invocationId, {
    phase: "submitting",
    clientRequestId,
  });
  const result = await model.answerQuestion({
    ...input,
    clientRequestId,
  });
  const [accepted, error] = result;
  if (error) {
    store.setQuestionSubmission(input.invocationId, {
      phase: "error",
      clientRequestId,
      error,
    });
    return result;
  }
  store.setQuestionSubmission(input.invocationId, {
    phase: "accepted",
    clientRequestId,
  });
  return result;
};
```

- [ ] **Step 5: Expose the action through Provider and page**

```ts
type AgentRunContextValue = {
  sendMessage: (text: string) => void;
  stop: () => void;
  retry: () => void;
  answerQuestion: (input: AnswerQuestionActionInput) => void;
};
```

Pass `answerQuestion` from `AgentPageWithRun` to `AgentPageView`, then to
`AgentMessageList` as `onAnswerQuestion`.

- [ ] **Step 6: Run store/effect/page tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentEffect.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx tests/e2e/unit/agent/agentStore.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/controllers src/pages/agent tests/e2e/unit/agent/agentEffect.test.ts tests/e2e/unit/agent/agentSdkPage.test.tsx
git commit -m "feat(agent): wire question answer actions"
```

---

### Task 9: QuestionCard 与消息列表集成

**Files:**
- Create: `src/components/agent/agentQuestionCard.tsx`
- Create: `tests/e2e/unit/agent/agentQuestionCard.test.tsx`
- Modify: `src/components/agent/agentMessageList.tsx`
- Modify: `tests/e2e/unit/agent/agentMessageList.test.tsx`

**Interfaces:**
- Consumes: `AgentToolPart` with `toolName === "ask_question"`
- Consumes: `questionSubmissionsByInvocationId`
- Produces: `onAnswer({ action, answer })`
- Shows `waiting`、`submitting`、`answered`、`skipped`、`failed`、`stale`、`interrupted`

- [ ] **Step 1: Write failing component tests**

```tsx
it("submits a single-select answer with custom text", async () => {
  const user = userEvent.setup();
  const onAnswer = vi.fn();
  render(
    <AgentQuestionCard
      part={questionPart({
        type: "single_select",
        allowCustom: true,
        options: [
          { id: "now", label: "立即" },
          { id: "later", label: "稍后" },
        ],
      })}
      onAnswer={onAnswer}
    />,
  );

  await user.click(screen.getByRole("radio", { name: "立即" }));
  await user.type(screen.getByLabelText("其他补充"), "今天 18:00");
  await user.click(screen.getByRole("button", { name: "提交回答" }));

  expect(onAnswer).toHaveBeenCalledWith({
    action: "answer",
    answer: { selectedOptionIds: ["now"], text: "今天 18:00" },
  });
});

it("renders an answered summary in place", () => {
  render(<AgentQuestionCard part={answeredQuestionPart()} />);
  expect(screen.getByText("你的选择")).toBeVisible();
  expect(screen.getByText("立即发布")).toBeVisible();
  expect(screen.queryByRole("button", { name: "提交回答" })).not.toBeInTheDocument();
});
```

Add tests for:

- `multi_select` min/max and selected count;
- text input validation;
- skip;
- `allowCustom=false`;
- submission disabled while `phase="submitting"`;
- API error remains inline;
- `failed`、`interrupted`、missing `invocationId` stale state.

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentQuestionCard.test.tsx tests/e2e/unit/agent/agentMessageList.test.tsx
```

Expected: FAIL because `AgentQuestionCard` does not exist.

- [ ] **Step 3: Implement QuestionCard**

Core structure:

```tsx
export function AgentQuestionCard({
  part,
  onAnswer,
}: {
  part: AgentToolPartModel;
  onAnswer?: (input: QuestionAnswerAction) => void;
}) {
  const question = askQuestionInput(part.content.arguments);
  const result = askQuestionResult(part.content.result);
  const submission = useAgentStore(
    (state) =>
      state.questionSubmissionsByInvocationId[part.content.invocationId],
  );
  const disabled =
    !onAnswer ||
    !part.runId ||
    !part.content.invocationId ||
    part.status !== "streaming" ||
    submission?.phase === "submitting" ||
    submission?.phase === "accepted";

  if (!question) {
    return <AgentToolPart part={part} />;
  }
  if (result?.status === "answered") {
    return <QuestionSummary result={result} />;
  }
  if (result?.status === "skipped") {
    return <p>已跳过</p>;
  }
  if (part.status !== "streaming") {
    return <QuestionUnavailable status={part.status} />;
  }

  return (
    <section aria-labelledby={`${part.id}-title`} className="rounded-lg border p-3">
      <h3 id={`${part.id}-title`}>需要你的回答</h3>
      <p className="whitespace-pre-wrap">{question.question}</p>
      {/* native radio/checkbox/textarea controls */}
    </section>
  );
}
```

Implementation requirements:

- use native `radio` and `checkbox`;
- wrap choices in `fieldset` with `legend`;
- use `aria-live="polite"` for validation and API errors;
- show “提交回答” and “跳过” buttons;
- trim custom text before submission;
- render all model/user strings as text, never HTML or Markdown;
- use fixed `min-h` and wrapping classes so mobile text cannot overlap controls.

- [ ] **Step 4: Route ask_question parts to the card**

```tsx
part.type === "tool" ? (
  part.content.toolName === "ask_question" ? (
    <AgentQuestionCard
      key={part.id}
      part={part}
      onAnswer={
        onAnswerQuestion && part.runId && part.content.invocationId
          ? (answer) =>
              onAnswerQuestion({
                sessionId,
                runId: part.runId!,
                invocationId: part.content.invocationId,
                ...answer,
              })
          : undefined
      }
    />
  ) : (
    <AgentToolPart key={part.id} part={part} />
  )
) : ...
```

Update `runAnnouncement`:

```ts
if (
  visibleParts.some(
    (part) =>
      part.type === "tool" &&
      part.status === "streaming" &&
      part.content.toolName === "ask_question",
  )
) {
  return "Agent 正在等待你的回答";
}
```

- [ ] **Step 5: Run component and message tests**

Run:

```powershell
pnpm vitest run tests/e2e/unit/agent/agentQuestionCard.test.tsx tests/e2e/unit/agent/agentMessageList.test.tsx tests/e2e/unit/agent/agentToolPart.test.tsx
```

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/components/agent tests/e2e/unit/agent/agentQuestionCard.test.tsx tests/e2e/unit/agent/agentMessageList.test.tsx
git commit -m "feat(agent): render interactive question cards"
```

---

### Task 10: E2E、文档状态与完整门禁

**Files:**
- Modify: `scripts/fakeAgentProvider.mjs`
- Create: `tests/e2e/modules/agent/ask-question.e2e.ts`
- Modify: `docs/requirements.md`

**Interfaces:**
- Fake provider recognizes an `ask_question` tool result and emits a final text reply.
- E2E covers answer、skip、reload、stop and mobile layout.

- [ ] **Step 1: Extend the fake provider with OpenAI tool-call chunks**

```js
function toolCallChunk(id, name, argumentsText) {
  return `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id,
              type: "function",
              function: { name, arguments: argumentsText },
            },
          ],
        },
      },
    ],
  })}\n\n`;
}
```

When the user prompt contains `问答单选测试`, emit an `ask_question` tool call.
When the latest tool message contains `"status":"answered"` or
`"status":"skipped"`, emit a final text response.

- [ ] **Step 2: Add failing Playwright tests**

```ts
test("answers a single-select question and continues the same run", async ({
  page,
}) => {
  await page.goto("/#/agent");
  await page.getByRole("button", { name: "新建会话" }).click();
  await page
    .getByRole("textbox", { name: "发送给 Agent" })
    .fill("问答单选测试");
  await page.getByRole("button", { name: "发送" }).click();

  await expect(page.getByText("需要你的回答")).toBeVisible();
  await page.getByRole("radio", { name: "立即发布" }).check();
  await page.getByRole("button", { name: "提交回答" }).click();

  await expect(page.getByText("你的选择")).toBeVisible();
  await expect(page.getByText(/已收到选择/)).toBeVisible();
  await expect(page.getByLabel("你的消息")).toHaveCount(1);
});
```

Add:

- multi-select with custom text;
- text question;
- skip and final reply;
- reload while waiting, then answer;
- stop while waiting and verify the Run message status;
- 390px viewport screenshot assertion that the card and composer do not overlap.

- [ ] **Step 3: Run focused E2E and verify failures**

Run:

```powershell
pnpm test:e2e --grep "question"
```

Expected: FAIL before the provider and UI are complete.

- [ ] **Step 4: Fix integration issues and rerun focused E2E**

Run:

```powershell
pnpm test:e2e --grep "question"
```

Expected: PASS on both desktop and mobile projects.

- [ ] **Step 5: Update requirements**

Change AG-14 status from `待实现` to `已实现`, and point the reverse index at this plan:

```markdown
| AG-14 | 增加阻塞式 `ask_question` 工具，支持单选、多选、文本、自定义答案、跳过、刷新恢复与停止 | P1 | 已实现 | [Ask Question 设计](./superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md)、[实施计划](./superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md) |
```

```markdown
| [Ask Question 实施计划](./superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md) | 计划 | AG-14 | 已交付 |
```

- [ ] **Step 6: Run full verification**

Run:

```powershell
pnpm typecheck
pnpm test
go build ./...
go vet ./...
pnpm test:go
pnpm test:e2e
git diff --check
```

Expected: all commands exit 0; no CRLF or whitespace errors.

- [ ] **Step 7: Commit**

```powershell
git add scripts/fakeAgentProvider.mjs tests/e2e/modules/agent/ask-question.e2e.ts docs/requirements.md
git commit -m "test(agent): cover ask question flow"
```

## Runtime Compatibility Addendum (2026-12-11)

真实 MiMo 联调暴露了两个运行期问题：

1. Node Gateway 从 workspace package 的 `dist` 导入 Agent Core。源码测试通过后
   `dist` 仍是旧产物，导致空 Schema 复发。开发启动 Gateway 前必须先运行
   `pnpm build:packages`。
2. MiMo 对 `ask_question` 的 `anyOf` 参数 Schema 会把 `allowCustom` 和
   `options` 生成为字符串。模型面向 Schema 改为单一扁平 `object`，运行时继续用
   `superRefine` 和选择字段归一化执行同一套分支约束。

回归门禁增加：

```powershell
pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/questions/schema.test.ts
pnpm typecheck
```

真实模型验收必须在重建 workspace packages、重启 Gateway 后进行，不能用只用
Vite source alias 的单元测试代替。

## Self-Review

**Spec coverage**

- 阻塞同一 Run：Task 2、Task 5、Task 6。
- 单选、多选、文本、自定义补充：Task 1、Task 9、Task 10。
- 回答、跳过、非法答案：Task 1、Task 2、Task 6、Task 9。
- 刷新和 SSE 重连：Task 4、Task 6、Task 7、Task 10。
- 停止和 Gateway 重启：Task 2、Task 6、Task 9。
- ToolInvocation 持久化：Task 4、Task 6。
- 无布局回归：Task 9、Task 10。

**Type consistency**

- 问题主键始终为 `invocationId`。
- 前端投稿字段始终为 `content.invocationId`。
- 答案正文始终为 `selectedOptionIds` 和可选 `text`。
- Broker 返回始终为 `{ status: "answered" | "skipped" }`。
- API 成功始终为 `{ invocationId, status: "accepted" }`。

**Placeholder scan**

- 未使用 `TBD`、`TODO` 或“稍后补充”。
- 每个任务均包含目标文件、失败测试、实现内容、验证命令和提交点。
