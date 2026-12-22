# CraftingTable Agent Source-Aligned Runtime Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留 CraftingTable 自研 Agent Core、`ModelPort`、SSE 和 Go 持久化的前提下，参考 Vercel AI SDK 源码硬化步骤控制、Skill 调用、工具输入修复与终态管理。

**Architecture:** `engine.ts` 继续拥有 ReAct 主循环。新增纯函数分别负责 Step plan、stop decision 和工具输入归一化；Skill catalog 进入系统指令，`loadSkill` 使用注册名称枚举；所有工具仍在副作用前持久化，`ask_question` 继续阻塞等待用户输入。

**Tech Stack:** TypeScript 5.9、Node.js 24、React 19、Zod 3.25、Vitest 3、Playwright、Go 1.24、SQLite。**不新增 Vercel AI SDK 依赖。**

**Spec:** `docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md`

## Global Constraints

- 不新增 `ai`、`@ai-sdk/*` 或 `@ai-sdk/react` 依赖。
- 不替换 `packages/agent-core/src/engine.ts` 中的自写 ReAct 主循环。
- 不删除或改写 `ModelPort`、`ModelRequest`、`ModelEvent`、`ModelResult`。
- 不替换 `apps/agent-gateway/src/provider.ts` 中的自写 OpenAI-compatible Provider。
- 不改变 `AgentEvent`、SSE replay、`AgentRunStore` 或 Go 数据库结构。
- 保持 `ask_question` 为阻塞式工具，并在等待前发出 `tool-start`。
- `ask_question` 模型 Schema 顶层必须是 object，不能出现顶层 `anyOf`。
- ToolInvocation 必须在工具副作用前持久化为 running。
- 同一 Step 的 Tool Call 串行执行，`toolCallConcurrency` 保持 `1`。
- 默认 `maxSteps = 8`、`maxToolCalls = 16`、`maxActiveSkills = 1`。
- `maxActiveSkills = 0` 表示关闭 Skill 模式，所有注册工具按无 Skill 模式可见。
- `loadSkill` 使用精确名称匹配；旧 `skill_load` 只作为保留名拒绝，不继续暴露。
- 工具输入只做一次确定性修复；修复结果必须重新通过原 Zod Schema。
- 不发起第二次模型调用修复 Tool Call。
- 所有文本文件使用 LF。
- 提交信息使用 `type(scope): summary`。

## Source Reference

实现时只读参考以下 Vercel `vercel/ai` 快照：

- commit：`79c87ff7263c3d067cadb7c569d3c21dd70bb15f`
- `content/docs/03-agents/04-loop-control.mdx`
- `content/cookbook/00-guides/06-agent-skills.mdx`
- `packages/ai/src/agent/tool-loop-agent-settings.ts`
- `packages/ai/src/generate-text/prepare-step.ts`
- `packages/ai/src/generate-text/stop-condition.ts`
- `packages/ai/src/generate-text/tool-call-repair-function.ts`
- `packages/ai/src/generate-text/tool-call-concurrency.ts`

实现不得从该快照复制代码；CraftingTable 只迁移机制。

## File Structure

```text
packages/agent-core/src/
  builtins/skill-load.ts
  context.ts
  engine.ts
  index.ts
  loop.ts
  loop.test.ts
  skills.ts
  skills.test.ts
  tool-input.ts
  tool-input.test.ts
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
package.json
docs/requirements.md
```

---

### Task 1: 标准 `loadSkill` 与 Skill Catalog

**Files:**
- Modify: `packages/agent-skills/src/types.ts`
- Modify: `packages/agent-skills/src/registry.ts`
- Modify: `packages/agent-skills/src/skills.test.ts`
- Modify: `packages/agent-core/src/builtins/skill-load.ts`
- Create: `packages/agent-core/src/skills.ts`
- Create: `packages/agent-core/src/skills.test.ts`
- Modify: `packages/agent-core/src/index.ts`

**Interfaces:**
- Consumes: `SkillDefinition`, `SkillRegistry`。
- Produces:

```ts
export const LOAD_SKILL_TOOL_NAME = "loadSkill";
export const LEGACY_SKILL_LOAD_TOOL_NAME = "skill_load";

export function buildSkillCatalog(
  skills: readonly SkillDefinition[],
): string | undefined;

export function createSkillLoadInputSchema(
  skillNames: readonly string[],
): z.ZodType<{ name: string }>;

export function createSkillLoadModelTool(
  skillNames: readonly string[],
): ModelToolDefinition | undefined;
```

- [ ] **Step 1: 写失败的 Skill 常量与 catalog 测试**

在 `packages/agent-skills/src/skills.test.ts` 增加：

```ts
import { LOAD_SKILL_TOOL_NAME } from "./index";

it("uses loadSkill as the reserved skill tool", () => {
  expect(LOAD_SKILL_TOOL_NAME).toBe("loadSkill");
});

it("rejects both the current and legacy skill tool names in whitelists", () => {
  for (const reserved of ["loadSkill", "skill_load"]) {
    expect(() =>
      defineSkill({
        ...todaySkill,
        allowedTools: [reserved],
      }),
    ).toThrow("SKILL_RESERVED_TOOL");
  }
});
```

在 `packages/agent-core/src/skills.test.ts` 写入：

```ts
import { describe, expect, it } from "vitest";
import {
  buildSkillCatalog,
  createSkillLoadInputSchema,
} from "./skills";

const skills = [
  {
    name: "today",
    version: "1.0.0",
    title: "Today",
    description: "Read tasks, events, and daily summaries.",
    instructions: "Use today_search.",
    allowedTools: ["today_search"],
    enabled: true,
  },
] as const;

describe("skill model exposure", () => {
  it("builds a discovery-only catalog without full instructions", () => {
    const catalog = buildSkillCatalog(skills);

    expect(catalog).toContain("Use the loadSkill tool");
    expect(catalog).toContain(
      "- today: Today - Read tasks, events, and daily summaries.",
    );
    expect(catalog).not.toContain("Use today_search.");
  });

  it("constrains loadSkill names to enabled registered skills", () => {
    const schema = createSkillLoadInputSchema(["today", "calendar"]);

    expect(schema.safeParse({ name: "today" }).success).toBe(true);
    expect(schema.safeParse({ name: "missing" }).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-skills/src/skills.test.ts packages/agent-core/src/skills.test.ts
```

Expected: FAIL，`LOAD_SKILL_TOOL_NAME`、`./skills`、`buildSkillCatalog` 和
`createSkillLoadInputSchema` 尚不存在。

- [ ] **Step 3: 修改 Skill 常量与保留名校验**

`packages/agent-skills/src/types.ts`：

```ts
export const LOAD_SKILL_TOOL_NAME = "loadSkill";
export const LEGACY_SKILL_LOAD_TOOL_NAME = "skill_load";
export const RESERVED_SKILL_TOOL = LOAD_SKILL_TOOL_NAME;
```

`packages/agent-skills/src/registry.ts` 把单值判断改为：

```ts
const reservedTools = new Set([
  LOAD_SKILL_TOOL_NAME,
  LEGACY_SKILL_LOAD_TOOL_NAME,
]);

const reservedTool = allowedTools.find((toolName) =>
  reservedTools.has(toolName),
);
if (reservedTool) {
  throw new SkillRegistryError(
    "SKILL_RESERVED_TOOL",
    `Skill ${parsed.data.name} cannot declare reserved tool ${reservedTool}`,
  );
}
```

- [ ] **Step 4: 实现 catalog 与动态输入 Schema**

`packages/agent-core/src/skills.ts`：

```ts
import type { SkillDefinition } from "@craftingtable/agent-skills";

export function buildSkillCatalog(
  skills: readonly SkillDefinition[],
): string | undefined {
  const enabled = skills
    .filter((skill) => skill.enabled)
    .sort((left, right) => left.name.localeCompare(right.name));
  if (enabled.length === 0) {
    return undefined;
  }
  return [
    "## Skills",
    "",
    "Use the loadSkill tool when the user's request matches an available Skill.",
    "Load a Skill before using tools that belong to it.",
    "",
    "Available Skills:",
    ...enabled.map(
      (skill) => `- ${skill.name}: ${skill.title} - ${skill.description}`,
    ),
  ].join("\n");
}
```

`packages/agent-core/src/builtins/skill-load.ts`：

```ts
import type { ModelToolDefinition } from "@craftingtable/agent-model";
import {
  LOAD_SKILL_TOOL_NAME,
  type SkillDefinition,
} from "@craftingtable/agent-skills";
import { z } from "zod";

export const SKILL_LOAD_TOOL_NAME = LOAD_SKILL_TOOL_NAME;
export const SKILL_LOAD_DESCRIPTION =
  "Load a registered Skill and expose only the tools allowed by that Skill.";

export function createSkillLoadInputSchema(
  skillNames: readonly string[],
) {
  const names = [...new Set(skillNames)].sort();
  if (names.length === 0) {
    throw new RangeError("loadSkill requires at least one registered Skill");
  }
  return z.object({
    name: z.enum(names as [string, ...string[]]),
  }).strict();
}

export function createSkillLoadModelTool(
  skillNames: readonly string[],
): ModelToolDefinition | undefined {
  if (skillNames.length === 0) {
    return undefined;
  }
  return {
    name: LOAD_SKILL_TOOL_NAME,
    description: SKILL_LOAD_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          enum: [...new Set(skillNames)].sort(),
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  };
}

export function parseSkillLoadArguments(
  input: unknown,
  skillNames: readonly string[],
) {
  return createSkillLoadInputSchema(skillNames).safeParse(input);
}
```

删除不再使用的 `SKILL_LOAD_INPUT_SCHEMA`。`index.ts` 增加：

```ts
export * from "./skills";
```

- [ ] **Step 5: 运行测试并确认通过**

Run:

```powershell
pnpm vitest run packages/agent-skills/src/skills.test.ts packages/agent-core/src/skills.test.ts
```

Expected: PASS。

- [ ] **Step 6: 提交**

```powershell
git add packages/agent-skills/src/types.ts packages/agent-skills/src/registry.ts packages/agent-skills/src/skills.test.ts packages/agent-core/src/builtins/skill-load.ts packages/agent-core/src/skills.ts packages/agent-core/src/skills.test.ts packages/agent-core/src/index.ts
git commit -m "refactor(agent): standardize loadSkill discovery"
```

---

### Task 2: Step Plan 与显式 Stop Decision

**Files:**
- Create: `packages/agent-core/src/loop.ts`
- Create: `packages/agent-core/src/loop.test.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/index.ts`

**Interfaces:**
- Consumes: `ToolDefinition`、`SkillDefinition`、`buildSkillCatalog()`。
- Produces:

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

export type AgentStepPlan = {
  stepIndex: number;
  activeSkills: readonly SkillDefinition[];
  activeToolNames: readonly string[];
  instructions?: string;
  toolChoice: "auto";
};

export function prepareAgentStep(input: {
  stepIndex: number;
  baseInstructions?: string;
  toolNames: readonly string[];
  skills: readonly SkillDefinition[];
  activeSkills: readonly SkillDefinition[];
  maxActiveSkills: number;
}): AgentStepPlan;

export function evaluateAgentStop(input: {
  stepIndex: number;
  maxSteps: number;
  hasToolCalls: boolean;
  signalAborted: boolean;
  terminalError?: AgentError;
  toolCallBudgetExceeded: boolean;
  finishReason?: string;
}): AgentStopDecision;
```

- [ ] **Step 1: 写失败的 Step plan 与 stop decision 测试**

`packages/agent-core/src/loop.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import {
  evaluateAgentStop,
  prepareAgentStep,
} from "./loop";

const skill = {
  name: "today",
  version: "1.0.0",
  title: "Today",
  description: "Read today's data.",
  instructions: "Use today_search.",
  allowedTools: ["today_search"],
  enabled: true,
} as const;

describe("prepareAgentStep", () => {
  it("exposes only loadSkill and ask_question before activation", () => {
    const plan = prepareAgentStep({
      stepIndex: 0,
      baseInstructions: "You are CraftingTable.",
      toolNames: ["ask_question", "today_search"],
      skills: [skill],
      activeSkills: [],
      maxActiveSkills: 1,
    });

    expect(plan.activeToolNames).toEqual(["ask_question", "loadSkill"]);
    expect(plan.instructions).toContain("Available Skills:");
    expect(plan.instructions).not.toContain("Use today_search.");
  });

  it("exposes only allowed tools after activation", () => {
    const plan = prepareAgentStep({
      stepIndex: 1,
      toolNames: ["ask_question", "today_search", "calendar_write"],
      skills: [skill],
      activeSkills: [skill],
      maxActiveSkills: 1,
    });

    expect(plan.activeToolNames).toEqual(["ask_question", "today_search"]);
  });

  it("treats maxActiveSkills zero as no-Skill mode", () => {
    const plan = prepareAgentStep({
      stepIndex: 0,
      toolNames: ["ask_question", "today_search"],
      skills: [skill],
      activeSkills: [],
      maxActiveSkills: 0,
    });

    expect(plan.activeToolNames).toEqual(["ask_question", "today_search"]);
    expect(plan.instructions).not.toContain("Available Skills:");
  });
});

describe("evaluateAgentStop", () => {
  const base = {
    stepIndex: 0,
    maxSteps: 4,
    hasToolCalls: false,
    signalAborted: false,
    toolCallBudgetExceeded: false,
  };

  it("completes when the model stops calling tools", () => {
    expect(
      evaluateAgentStop({
        ...base,
        finishReason: "stop",
      }),
    ).toEqual({
      stopped: true,
      reason: "model-finished",
      finishReason: "stop",
    });
  });

  it("reports max steps after a tool-calling final step", () => {
    expect(
      evaluateAgentStop({
        ...base,
        stepIndex: 3,
        hasToolCalls: true,
        finishReason: "tool-calls",
      }),
    ).toEqual({
      stopped: true,
      reason: "max-steps",
      finishReason: "tool-calls",
    });
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/loop.test.ts
```

Expected: FAIL，`./loop` 不存在。

- [ ] **Step 3: 实现 `prepareAgentStep`**

`packages/agent-core/src/loop.ts`：

```ts
import type { AgentError } from "@craftingtable/agent-protocol";
import type { SkillDefinition } from "@craftingtable/agent-skills";
import { ASK_QUESTION_TOOL_NAME } from "./builtins/ask-question";
import { LOAD_SKILL_TOOL_NAME } from "./builtins/skill-load";
import { buildSkillCatalog } from "./skills";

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

export type AgentStepPlan = {
  stepIndex: number;
  activeSkills: readonly SkillDefinition[];
  activeToolNames: readonly string[];
  instructions?: string;
  toolChoice: "auto";
};

function uniqueSorted(names: readonly string[]): string[] {
  return [...new Set(names)].sort((left, right) =>
    left.localeCompare(right),
  );
}

export function prepareAgentStep(input: {
  stepIndex: number;
  baseInstructions?: string;
  toolNames: readonly string[];
  skills: readonly SkillDefinition[];
  activeSkills: readonly SkillDefinition[];
  maxActiveSkills: number;
}): AgentStepPlan {
  const skillModeEnabled =
    input.skills.length > 0 && input.maxActiveSkills > 0;
  const askQuestionVisible = input.toolNames.includes(
    ASK_QUESTION_TOOL_NAME,
  );
  const atSkillLimit =
    input.activeSkills.length >= input.maxActiveSkills;

  const activeToolNames = !skillModeEnabled
    ? uniqueSorted(input.toolNames)
    : input.activeSkills.length === 0
      ? uniqueSorted([
          ...(askQuestionVisible ? [ASK_QUESTION_TOOL_NAME] : []),
          LOAD_SKILL_TOOL_NAME,
        ])
      : uniqueSorted([
          ...(askQuestionVisible ? [ASK_QUESTION_TOOL_NAME] : []),
          ...input.activeSkills.flatMap((skill) => skill.allowedTools),
          ...(!atSkillLimit ? [LOAD_SKILL_TOOL_NAME] : []),
        ]);

  const catalog = skillModeEnabled
    ? buildSkillCatalog(input.skills)
    : undefined;
  const instructions = [input.baseInstructions, catalog]
    .filter((value): value is string => Boolean(value))
    .join("\n\n");

  return {
    stepIndex: input.stepIndex,
    activeSkills: Object.freeze([...input.activeSkills]),
    activeToolNames: Object.freeze(activeToolNames),
    ...(instructions ? { instructions } : {}),
    toolChoice: "auto",
  };
}

export function evaluateAgentStop(input: {
  stepIndex: number;
  maxSteps: number;
  hasToolCalls: boolean;
  signalAborted: boolean;
  terminalError?: AgentError;
  toolCallBudgetExceeded: boolean;
  finishReason?: string;
}): AgentStopDecision {
  const stopped = (
    reason: AgentStopReason,
  ): AgentStopDecision => ({
    stopped: true,
    reason,
    ...(input.finishReason === undefined
      ? {}
      : { finishReason: input.finishReason }),
  });

  if (input.signalAborted) {
    return stopped("cancelled");
  }
  if (input.terminalError) {
    return stopped("fatal-error");
  }
  if (input.toolCallBudgetExceeded) {
    return stopped("max-tool-calls");
  }
  if (!input.hasToolCalls) {
    return stopped("model-finished");
  }
  if (input.stepIndex + 1 >= input.maxSteps) {
    return stopped("max-steps");
  }
  return { stopped: false };
}
```

`index.ts` 增加：

```ts
export * from "./loop";
```

- [ ] **Step 4: 让 context 使用标准常量**

`packages/agent-core/src/context.ts` 删除本地 `skill_load` 模型定义，改为
`createSkillLoadModelTool()`；`buildModelToolList()` 新增：

```ts
skillNames: readonly string[];
```

当 exposed name 等于 `LOAD_SKILL_TOOL_NAME` 时调用：

```ts
createSkillLoadModelTool(options.skillNames)
```

并过滤 `undefined`。

- [ ] **Step 5: 运行测试并确认通过**

Run:

```powershell
pnpm vitest run packages/agent-core/src/loop.test.ts packages/agent-core/src/skills.test.ts
```

Expected: PASS。

- [ ] **Step 6: 提交**

```powershell
git add packages/agent-core/src/loop.ts packages/agent-core/src/loop.test.ts packages/agent-core/src/context.ts packages/agent-core/src/index.ts
git commit -m "refactor(agent): add source-aligned step control"
```

---

### Task 3: 一次性工具输入归一化

**Files:**
- Create: `packages/agent-core/src/tool-input.ts`
- Create: `packages/agent-core/src/tool-input.test.ts`
- Modify: `packages/agent-core/src/index.ts`

**Interfaces:**
- Consumes: `z.ZodType`。
- Produces:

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

- [ ] **Step 1: 写 MiMo 风格失败测试**

`packages/agent-core/src/tool-input.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { normalizeToolInput } from "./tool-input";

const schema = z.object({
  allowCustom: z.boolean().default(true),
  options: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
    }),
  ).optional(),
  maxSelections: z.number().int().optional(),
});

describe("normalizeToolInput", () => {
  it("repairs stringified booleans, arrays, and objects once", () => {
    const result = normalizeToolInput({
      schema,
      value: {
        allowCustom: "true",
        options:
          "[{\"id\":\"work\",\"label\":\"工作相关\"}]",
        maxSelections: "2",
      },
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        allowCustom: true,
        options: [{ id: "work", label: "工作相关" }],
        maxSelections: 2,
      },
      repairedPaths: [
        "allowCustom",
        "maxSelections",
        "options",
      ],
    });
  });

  it("parses a whole argument value encoded as an object string", () => {
    expect(
      normalizeToolInput({
        schema,
        value:
          "{\"allowCustom\":\"false\",\"options\":\"[{\\\"id\\\":\\\"personal\\\",\\\"label\\\":\\\"个人\\\"}]\"}",
      }),
    ).toMatchObject({
      ok: true,
      value: {
        allowCustom: false,
        options: [{ id: "personal", label: "个人" }],
      },
    });
  });

  it("does not coerce enum or arbitrary text", () => {
    const enumSchema = z.object({
      type: z.enum(["text", "single_select"]),
    });
    expect(
      normalizeToolInput({
        schema: enumSchema,
        value: { type: "single_select" },
      }),
    ).toMatchObject({ ok: true, repairedPaths: [] });
    expect(
      normalizeToolInput({
        schema: enumSchema,
        value: { type: true },
      }),
    ).toMatchObject({ ok: false });
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/tool-input.test.ts
```

Expected: FAIL，`./tool-input` 不存在。

- [ ] **Step 3: 实现 Schema 驱动的单次归一化**

`packages/agent-core/src/tool-input.ts`：

```ts
import type { z } from "zod";

type ZodDefinition = {
  typeName?: string;
  type?: ZodSchemaLike;
  innerType?: ZodSchemaLike;
  schema?: ZodSchemaLike;
  shape?: () => Record<string, ZodSchemaLike>;
};

type ZodSchemaLike = {
  _def?: ZodDefinition;
  safeParse(value: unknown): {
    success: boolean;
    error?: { issues: readonly { path: readonly (string | number)[]; message: string }[] };
  };
};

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

function unwrap(schema: ZodSchemaLike): ZodSchemaLike {
  const definition = schema._def;
  if (
    definition?.typeName === "ZodOptional" ||
    definition?.typeName === "ZodNullable" ||
    definition?.typeName === "ZodDefault"
  ) {
    return definition.innerType
      ? unwrap(definition.innerType)
      : schema;
  }
  if (definition?.typeName === "ZodEffects") {
    return definition.schema ? unwrap(definition.schema) : schema;
  }
  return schema;
}

function parseContainerString(
  value: unknown,
  expected: "object" | "array",
): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      (expected === "array" && Array.isArray(parsed)) ||
      (expected === "object" &&
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed))
    ) {
      return parsed;
    }
  } catch {
    return value;
  }
  return value;
}

function normalizeAt(
  schema: ZodSchemaLike,
  value: unknown,
  path: string,
  repairedPaths: string[],
): unknown {
  const target = unwrap(schema);
  const definition = target._def;

  if (definition?.typeName === "ZodBoolean") {
    if (value === "true" || value === "false") {
      repairedPaths.push(path);
      return value === "true";
    }
    return value;
  }

  if (definition?.typeName === "ZodNumber") {
    if (
      typeof value === "string" &&
      value.trim() !== "" &&
      Number.isFinite(Number(value))
    ) {
      repairedPaths.push(path);
      return Number(value);
    }
    return value;
  }

  if (definition?.typeName === "ZodArray") {
    const parsed = parseContainerString(value, "array");
    if (!Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed !== value) {
      repairedPaths.push(path);
    }
    return parsed.map((item, index) =>
      definition.type
        ? normalizeAt(
            definition.type,
            item,
            `${path}[${index}]`,
            repairedPaths,
          )
        : item,
    );
  }

  if (definition?.typeName === "ZodObject") {
    const parsed = parseContainerString(value, "object");
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return parsed;
    }
    if (parsed !== value) {
      repairedPaths.push(path);
    }
    const shape = definition.shape?.() ?? {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).map(
        ([key, item]) => {
          const childSchema = shape[key];
          return [
            key,
            childSchema
              ? normalizeAt(
                  childSchema,
                  item,
                  path ? `${path}.${key}` : key,
                  repairedPaths,
                )
              : item,
          ];
        },
      ),
    );
  }

  return value;
}

export function normalizeToolInput(input: {
  schema: z.ZodType;
  value: unknown;
}): ToolInputNormalization {
  const schema = input.schema as unknown as ZodSchemaLike;
  if (schema.safeParse(input.value).success) {
    return { ok: true, value: input.value, repairedPaths: [] };
  }

  const repairedPaths: string[] = [];
  const normalized = normalizeAt(
    schema,
    input.value,
    "",
    repairedPaths,
  );
  const parsed = schema.safeParse(normalized);
  if (parsed.success) {
    return {
      ok: true,
      value: normalized,
      repairedPaths: Object.freeze([
        ...new Set(repairedPaths.filter(Boolean)),
      ]),
    };
  }

  return {
    ok: false,
    value: normalized,
    repairedPaths: Object.freeze([
      ...new Set(repairedPaths.filter(Boolean)),
    ]),
    issues: Object.freeze(
      (parsed.error?.issues ?? []).map(
        (issue) =>
          `${issue.path.join(".") || "<root>"}: ${issue.message}`,
      ),
    ),
  };
}
```

`index.ts` 增加：

```ts
export * from "./tool-input";
```

- [ ] **Step 4: 运行测试并确认通过**

Run:

```powershell
pnpm vitest run packages/agent-core/src/tool-input.test.ts
```

Expected: PASS。

- [ ] **Step 5: 提交**

```powershell
git add packages/agent-core/src/tool-input.ts packages/agent-core/src/tool-input.test.ts packages/agent-core/src/index.ts
git commit -m "refactor(agent): normalize tool inputs once"
```

---

### Task 4: 将源码对齐机制接入现有 ReAct 循环

**Files:**
- Modify: `packages/agent-core/src/engine.ts`
- Modify: `packages/agent-core/src/context.ts`
- Modify: `packages/agent-core/src/core.test.ts`
- Modify: `packages/agent-core/src/builtins/skill-load.ts`

**Interfaces:**
- Consumes: Task 1-3 的 `prepareAgentStep`、`evaluateAgentStop`、
  `normalizeToolInput`、`createSkillLoadModelTool`。
- Produces: 同一个 `createAgentCore()` 和 `AgentCore.run()` 公共接口；内部使用
  Step plan、Skill catalog 和修复后的工具参数。

- [ ] **Step 1: 写失败的核心集成测试**

在 `packages/agent-core/src/core.test.ts` 增加：

```ts
it("injects the Skill catalog before loadSkill activation", async () => {
  const model = createModel([
    [{ type: "finish", finishReason: "stop" }],
  ]);
  const tools = new ToolRegistry().register(createTool());
  const skills = new SkillRegistry().register(
    {
      name: "today",
      version: "1.0.0",
      title: "Today",
      description: "Read today's data.",
      instructions: "Use today_search.",
      allowedTools: ["today_search"],
      enabled: true,
    },
    tools,
  );
  const core = createAgentCore({
    model,
    tools,
    skills,
    store: new RecordingStore(),
    instructions: "You are CraftingTable.",
  });

  await collect(
    core.run({
      sessionId: "session-1",
      runId: "run-1",
      userMessage: "Plan today",
    }),
  );

  expect(model.requests[0].messages[0].content).toContain(
    "Available Skills:",
  );
  expect(model.requests[0].messages[0].content).not.toContain(
    "Use today_search.",
  );
  expect(model.requests[0].tools?.map((tool) => tool.name)).toEqual([
    "loadSkill",
  ]);
});

it("persists repaired tool arguments before execution", async () => {
  let received: unknown;
  const tool = defineTool({
    name: "typed_tool",
    version: "1.0.0",
    description: "Receive typed input.",
    inputSchema: z.object({
      enabled: z.boolean(),
      tags: z.array(z.string()),
    }),
    sideEffect: false,
    idempotent: true,
    execute(input) {
      received = input;
      return { ok: true };
    },
  });
  const store = new RecordingStore();
  const started: unknown[] = [];
  const originalStart = store.startToolInvocation.bind(store);
  store.startToolInvocation = async (input) => {
    started.push(input.arguments);
    await originalStart(input);
  };
  const model = createModel([
    [
      {
        type: "tool-call",
        providerCallId: "call-1",
        toolName: "typed_tool",
        arguments: {
          enabled: "true",
          tags: "[\"today\"]",
        },
      },
    ],
    [{ type: "text-delta", text: "done" }, { type: "finish", finishReason: "stop" }],
  ]);
  const core = createAgentCore({
    model,
    tools: new ToolRegistry().register(tool),
    store,
  });

  await collect(
    core.run({
      sessionId: "session-1",
      runId: "run-1",
      userMessage: "Use typed tool",
    }),
  );

  expect(started).toEqual([
    { enabled: true, tags: ["today"] },
  ]);
  expect(received).toEqual({ enabled: true, tags: ["today"] });
});
```

现有 Skill 渐进测试的工具名断言改为：

```ts
expect(model.requests[0].tools?.map((tool) => tool.name)).toEqual([
  "loadSkill",
]);
expect(model.requests[1].tools?.map((tool) => tool.name)).toEqual([
  "today_search",
]);
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run packages/agent-core/src/core.test.ts
```

Expected: FAIL，系统指令没有 catalog、首轮仍叫 `skill_load`、修复参数未进入
`startToolInvocation`。

- [ ] **Step 3: 在 engine 启动时冻结 Skill 和 Tool 元数据**

`createAgentCore()` 内增加：

```ts
const enabledSkillDefinitions = Object.freeze(
  (options.skills?.list() ?? []).filter((skill) => skill.enabled),
);
const enabledSkillNames = Object.freeze(
  enabledSkillDefinitions.map((skill) => skill.name),
);
```

把这两个值传入 `executeRun`。每个 Run 自己维护：

```ts
const activeSkills: SkillDefinition[] = [];
let toolCallBudgetExceeded = false;
```

- [ ] **Step 4: 用 prepareAgentStep 生成每轮请求**

在 Step loop 内：

```ts
const baseInstructions =
  input.instructions ?? options.instructions;
const stepPlan = prepareAgentStep({
  stepIndex,
  ...(baseInstructions === undefined
    ? {}
    : { baseInstructions }),
  toolNames: options.toolNames,
  skills: enabledSkillDefinitions,
  activeSkills,
  maxActiveSkills: options.policies.maxActiveSkills,
});
```

请求改为：

```ts
const request: ModelRequest = {
  messages: buildModelMessages({
    ...(stepPlan.instructions === undefined
      ? {}
      : { instructions: stepPlan.instructions }),
    ...(input.history === undefined
      ? {}
      : { history: input.history }),
    userMessage: input.userMessage,
    activeSkills,
    conversation,
  }),
  tools: buildModelToolList({
    tools: options.registeredTools,
    exposedNames: stepPlan.activeToolNames,
    skillNames: enabledSkillNames,
  }),
  toolChoice: stepPlan.toolChoice,
};
```

删除旧 `exposedNames` 计算；`activeTools` 传给 `executeTool` 时使用
`stepPlan.activeToolNames`。

- [ ] **Step 5: 接入标准 loadSkill 与 schema enum**

把判断改为：

```ts
if (toolCall.toolName === LOAD_SKILL_TOOL_NAME) {
  const parsed = parseSkillLoadArguments(
    toolCall.arguments,
    enabledSkillNames,
  );
  // 保留现有 skill-load-start / skill-loaded / skill-load-error 事件。
}
```

错误消息改为：

```ts
message: "loadSkill requires a registered Skill name"
```

`activeSkills` 超过上限、重复加载、禁用 Skill 的现有行为保持；重复加载仍返回
`ok: true` 且不重复 push。

- [ ] **Step 6: 在执行前归一化普通工具参数**

对非 `loadSkill` Tool Call：

```ts
const registeredTool = options.tools.get(toolCall.toolName);
const normalized =
  registeredTool === undefined
    ? {
        ok: false as const,
        value: toolCall.arguments,
        repairedPaths: [],
        issues: ["TOOL_NOT_FOUND"],
      }
    : normalizeToolInput({
        schema: registeredTool.inputSchema,
        value: toolCall.arguments,
      });
const effectiveArguments = normalized.value;
```

后续三处统一使用 `effectiveArguments`：

- `startToolInvocation.arguments`
- `tool-start.data.arguments`
- `executeTool.input`

当 `normalized.ok` 且 `repairedPaths` 非空时记录 best-effort trace：

```ts
options.trace?.record({
  id: `tool-repair-${runId}-${toolCall.providerCallId}`,
  type: "tool-repair",
  name: "tool.input.repaired",
  timestamp: options.now().toISOString(),
  runId,
  stepId,
  attributes: {
    toolName: toolCall.toolName,
    repairedPaths: normalized.repairedPaths,
  },
});
```

Trace 失败不得改变 Run。

- [ ] **Step 7: 用 stop decision 收口终态**

删除分散的 `if (stepIndex + 1 >= maxSteps)` 和最终无终态推断。Step 完成后调用：

```ts
const stop = evaluateAgentStop({
  stepIndex,
  maxSteps: options.policies.maxSteps,
  hasToolCalls: modelResult.toolCalls.length > 0,
  signalAborted: signal.aborted,
  ...(currentStepFailure === undefined
    ? {}
    : { terminalError: currentStepFailure }),
  toolCallBudgetExceeded,
  ...(modelResult.finishReason === undefined
    ? {}
    : { finishReason: modelResult.finishReason }),
});
```

映射：

```ts
if (stop.stopped) {
  switch (stop.reason) {
    case "model-finished":
      terminal = {
        status: "completed",
        ...(stop.finishReason === undefined
          ? {}
          : { finishReason: stop.finishReason }),
      };
      break;
    case "cancelled":
      terminal = { status: "cancelled", error: cancelledError() };
      break;
    case "max-steps":
      terminal = {
        status: "failed",
        error: runtimeError(
          "RUNTIME_MAX_STEPS",
          `Run exceeded maxSteps=${options.policies.maxSteps}`,
        ),
      };
      break;
    case "max-tool-calls":
      terminal = {
        status: "failed",
        error: runtimeError(
          "RUNTIME_MAX_TOOL_CALLS",
          `Run exceeded maxToolCalls=${options.policies.maxToolCalls}`,
        ),
      };
      break;
    case "fatal-error":
      terminal = {
        status: "failed",
        error: currentStepFailure ?? terminal?.error ?? runtimeError(
          "RUNTIME_FAILED",
          "Agent run failed",
        ),
      };
      break;
  }
}
```

仍在每次执行 Tool Call 前检查 tool budget；超限时设置
`toolCallBudgetExceeded = true` 并停止执行后续 Tool。

- [ ] **Step 8: 运行核心测试并确认通过**

Run:

```powershell
pnpm vitest run packages/agent-core/src/core.test.ts packages/agent-core/src/loop.test.ts packages/agent-core/src/skills.test.ts packages/agent-core/src/tool-input.test.ts
```

Expected: PASS，且现有事件顺序、持久化顺序、重试、取消和预算测试全部通过。

- [ ] **Step 9: 提交**

```powershell
git add packages/agent-core/src/engine.ts packages/agent-core/src/context.ts packages/agent-core/src/core.test.ts packages/agent-core/src/builtins/skill-load.ts
git commit -m "refactor(agent): align ReAct loop with source mechanisms"
```

---

### Task 5: Ask Question 与 Gateway 契约回归

**Files:**
- Modify: `apps/agent-gateway/src/tools/askQuestion.test.ts`
- Create: `apps/agent-gateway/src/runtime/sourceAligned.test.ts`
- Modify: `apps/agent-gateway/src/server.test.ts`

**Interfaces:**
- Consumes: `normalizeToolInput()`、`askQuestionInputSchema`、
  `createAskQuestionTool()`、`QuestionBroker`。
- Produces: 回归保证：MiMo 字符串参数被修复后，`ask_question` 仍先发
  `tool-start` 再等待；问题 Schema 保持扁平。

- [ ] **Step 1: 写失败的 MiMo ask_question 归一化测试**

在 `apps/agent-gateway/src/tools/askQuestion.test.ts` 增加：

```ts
import {
  normalizeToolInput,
  toModelToolDefinition,
} from "@craftingtable/agent-core";
import { askQuestionInputSchema } from "../questions/schema";

it("repairs MiMo string fields before question validation", () => {
  const normalized = normalizeToolInput({
    schema: askQuestionInputSchema,
    value: {
      question: "这项工作属于哪个方向？",
      type: "single_select",
      allowCustom: "true",
      options:
        "[{\"id\":\"work\",\"label\":\"工作相关\"},{\"id\":\"personal\",\"label\":\"个人事务\"}]",
      maxSelections: "1",
    },
  });

  expect(normalized).toMatchObject({
    ok: true,
    value: {
      question: "这项工作属于哪个方向？",
      type: "single_select",
      allowCustom: true,
      options: [
        { id: "work", label: "工作相关" },
        { id: "personal", label: "个人事务" },
      ],
      maxSelections: 1,
    },
  });
  expect(
    askQuestionInputSchema.safeParse(normalized.value).success,
  ).toBe(true);
});
```

- [ ] **Step 2: 写 Engine + ask_question 事件顺序测试**

`apps/agent-gateway/src/runtime/sourceAligned.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import type {
  ModelEvent,
  ModelPort,
  ModelRequest,
} from "@craftingtable/agent-model";
import {
  createAgentCore,
  NoopAgentRunStore,
} from "@craftingtable/agent-core";
import { ToolRegistry } from "@craftingtable/agent-tools";
import { QuestionBroker } from "../questions/broker";
import { answerQuestionRequestSchema } from "../questions/schema";
import { createAskQuestionTool } from "../tools/askQuestion";

function modelWithQuestionCall(): ModelPort & {
  requests: ModelRequest[];
} {
  const requests: ModelRequest[] = [];
  const scripts: ModelEvent[][] = [
    [
      {
        type: "tool-call",
        providerCallId: "question-call",
        toolName: "ask_question",
        arguments: {
          question: "选择执行时间",
          type: "single_select",
          allowCustom: "true",
          options:
            "[{\"id\":\"now\",\"label\":\"立即\"},{\"id\":\"later\",\"label\":\"稍后\"}]",
        },
      },
    ],
    [
      { type: "text-delta", text: "已收到答案。" },
      { type: "finish", finishReason: "stop" },
    ],
  ];
  return {
    provider: "test",
    modelId: "test",
    requests,
    async *stream(request) {
      requests.push(request);
      yield* scripts.shift() ?? [];
    },
  };
}

it("emits tool-start with repaired arguments before waiting", async () => {
  const broker = new QuestionBroker();
  const model = modelWithQuestionCall();
  const core = createAgentCore({
    model,
    tools: new ToolRegistry([
      createAskQuestionTool(broker),
    ]),
    store: new NoopAgentRunStore(),
  });
  const iterator = core.run({
    sessionId: "session-1",
    runId: "run-1",
    userMessage: "问我一个问题",
  })[Symbol.asyncIterator]();

  const seen: string[] = [];
  while (true) {
    const next = await iterator.next();
    if (next.done) {
      break;
    }
    seen.push(next.value.type);
    if (next.value.type === "tool-start") {
      expect(next.value.data).toMatchObject({
        toolName: "ask_question",
        arguments: {
          allowCustom: true,
          options: [
            { id: "now", label: "立即" },
            { id: "later", label: "稍后" },
          ],
        },
      });
      broker.submit(
        answerQuestionRequestSchema.parse({
          sessionId: "session-1",
          runId: "run-1",
          invocationId: (
            next.value.data as { invocationId: string }
          ).invocationId,
          clientRequestId: "answer-1",
          action: "skip",
        }),
      );
    }
  }

  expect(seen).toEqual([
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

- [ ] **Step 3: 运行测试并确认失败**

Run:

```powershell
pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/runtime/sourceAligned.test.ts
```

Expected: FAIL，Engine 尚未归一化参数，MiMo 字符串字段未进入 Broker。

- [ ] **Step 4: 强化 Server 测试断言**

在 `apps/agent-gateway/src/server.test.ts` 的
`answers an active question idempotently...` 测试中，回答请求前明确断言：

```ts
const toolStart = pendingEvents.find(
  (event) => event.type === "tool-start",
);
expect(toolStart).toMatchObject({
  type: "tool-start",
  data: {
    toolName: "ask_question",
    arguments: {
      question: "选择发布时间",
      allowCustom: expect.any(Boolean),
      options: expect.any(Array),
    },
  },
});
```

在 disconnect 测试中保留并断言：

```ts
expect(
  terminalEvents.map((event) => event.type),
).toContain("tool-result");
```

- [ ] **Step 5: 运行 Gateway 测试并确认通过**

Run:

```powershell
pnpm test:gateway
```

Expected: PASS。

- [ ] **Step 6: 提交**

```powershell
git add apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/runtime/sourceAligned.test.ts apps/agent-gateway/src/server.test.ts
git commit -m "test(agent): cover source-aligned question flow"
```

---

### Task 6: 真实 MiMo 回归 Eval

**Files:**
- Create: `apps/agent-gateway/src/runtime/realMiMo.test.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `createOpenAICompatibleModel()`、`ModelPort.stream()`、
  `toModelToolDefinition()`、`askQuestionInputSchema`、
  `normalizeToolInput()`。
- Produces: 可选真实模型门禁 `pnpm test:agent:real`；缺少环境变量时跳过，
  有环境变量时必须生成并通过一个 `ask_question` Tool Call。

- [ ] **Step 1: 写真实模型 gated 测试**

`apps/agent-gateway/src/runtime/realMiMo.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { normalizeToolInput, toModelToolDefinition } from "@craftingtable/agent-core";
import { createOpenAICompatibleModel } from "@craftingtable/agent-model";
import type { ModelEvent } from "@craftingtable/agent-model";
import { QuestionBroker } from "../questions/broker";
import { askQuestionInputSchema } from "../questions/schema";
import { createAskQuestionTool } from "../tools/askQuestion";

const baseURL = process.env.CRAFTINGTABLE_AGENT_BASE_URL?.trim();
const apiKey = process.env.CRAFTINGTABLE_AGENT_API_KEY?.trim();
const modelId = process.env.CRAFTINGTABLE_AGENT_MODEL?.trim();
const configured = Boolean(baseURL && apiKey && modelId);

describe.runIf(configured)("real MiMo ask_question contract", () => {
  it(
    "generates a schema-valid ask_question tool call",
    async () => {
      const model = createOpenAICompatibleModel({
        baseURL: baseURL!,
        apiKey: apiKey!,
        modelId: modelId!,
      });
      const tool = createAskQuestionTool(new QuestionBroker());
      const events: ModelEvent[] = [];

      for await (const event of model.stream(
        {
          messages: [
            {
              role: "system",
              content:
                "You must call ask_question exactly once. Ask a single-select question with two options and allow a custom answer.",
            },
            {
              role: "user",
              content: "让我选择现在执行还是稍后执行。",
            },
          ],
          tools: [toModelToolDefinition(tool)],
          toolChoice: "required",
        },
        {
          signal: new AbortController().signal,
          idleTimeoutMs: 60_000,
        },
      )) {
        events.push(event);
      }

      const toolCall = events.find(
        (event) => event.type === "tool-call",
      );
      expect(toolCall).toBeDefined();
      if (!toolCall || toolCall.type !== "tool-call") {
        return;
      }

      const normalized = normalizeToolInput({
        schema: askQuestionInputSchema,
        value: toolCall.arguments,
      });
      expect(normalized.ok).toBe(true);
      expect(
        askQuestionInputSchema.safeParse(normalized.value).success,
      ).toBe(true);
    },
    90_000,
  );
});
```

- [ ] **Step 2: 增加 package script**

`package.json` 的 `scripts` 增加：

```json
"test:agent:real": "node --env-file-if-exists=.env.local ./node_modules/vitest/vitest.mjs run apps/agent-gateway/src/runtime/realMiMo.test.ts"
```

- [ ] **Step 3: 先确认未配置环境时安全跳过**

Run:

```powershell
Remove-Item Env:CRAFTINGTABLE_AGENT_BASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:CRAFTINGTABLE_AGENT_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:CRAFTINGTABLE_AGENT_MODEL -ErrorAction SilentlyContinue
pnpm vitest run apps/agent-gateway/src/runtime/realMiMo.test.ts
```

Expected: PASS with one skipped test。

- [ ] **Step 4: 使用本地真实配置运行**

Run:

```powershell
pnpm test:agent:real
```

Expected: PASS，MiMo 生成一个 `ask_question` Tool Call，参数经过 Schema 校验。

- [ ] **Step 5: 提交**

```powershell
git add apps/agent-gateway/src/runtime/realMiMo.test.ts package.json
git commit -m "test(agent): add real MiMo runtime eval"
```

---

### Task 7: 全量验证与需求收口

**Files:**
- Modify: `docs/requirements.md`
- Modify: `docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md`
- Verify: `tests/unit/sdk/package-boundaries.test.ts`

**Interfaces:**
- Consumes: Task 1-6 全部结果。
- Produces: AG-16 可追踪状态、完整门禁记录、无 AI SDK 依赖证明。

- [ ] **Step 1: 确认无 AI SDK 依赖**

Run:

```powershell
rg -n '"(?:ai|@ai-sdk/[^"]+)"' package.json pnpm-lock.yaml apps packages --glob 'package.json'
rg -n 'from\s+["''](?:ai|@ai-sdk/)' apps packages
pnpm check:boundaries
```

Expected:

- 第一条无输出。
- 第二条无输出。
- `pnpm check:boundaries` PASS。

- [ ] **Step 2: 运行 TypeScript、单元与 Gateway 门禁**

Run:

```powershell
pnpm typecheck
pnpm test
pnpm test:gateway
pnpm build
```

Expected: 全部 PASS。

- [ ] **Step 3: 运行 Go 与 E2E 门禁**

Run:

```powershell
pnpm test:go
go build ./...
go vet ./...
pnpm test:e2e
```

Expected: 全部 PASS。

- [ ] **Step 4: 运行真实 MiMo 门禁**

Run:

```powershell
pnpm test:agent:real
```

Expected: PASS；如果本机 `.env.local` 不完整，保留输出并不得把 AG-16 标记为
已实现。

- [ ] **Step 5: 检查文档与格式**

Run:

```powershell
git diff --check
rg -n "TBD|TODO|implement later|fill in details|待补" docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md docs/superpowers/plans/2026-12-11-craftingtable-agent-source-runtime-hardening.md
```

Expected:

- `git diff --check` 无输出。
- 占位词扫描无输出。

- [ ] **Step 6: 仅在所有门禁通过后更新需求状态**

把 `docs/requirements.md` 中 AG-16 状态从 `待实现` 改为 `已实现`。保持需求和
反向索引链接一致，不删除历史记录。

在 spec 的状态行更新为：

```markdown
状态：已实现并完成源码对齐验收
```

- [ ] **Step 7: 提交收口**

```powershell
git add docs/requirements.md docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md
git commit -m "docs(agent): close source-aligned runtime hardening"
```

---

### Task 8: 模型工具 Schema 兼容性守门

- Goal：消除 `ZodDefault` 被标为 required、未知类型静默降级为 `{}` 以及
  当前 Provider 不兼容的 `anyOf` / `oneOf`。
- Files：
  - `packages/agent-core/src/context.ts`
  - `packages/agent-core/src/context.test.ts`
  - `packages/agent-core/src/engine.ts`
  - `packages/agent-core/src/core.test.ts`
  - `apps/agent-gateway/src/tools/askQuestion.test.ts`

- [x] **Step 1: 写失败测试**

  1. `context.test.ts` 用真实含 `ZodDefault` 的对象断言默认字段不在
     `required` 中。
  2. `context.test.ts` 断言 `z.record()` 和 `z.union()` 抛
     `ModelToolSchemaError`，错误包含工具名和 Schema 路径。
  3. `askQuestion.test.ts` 断言 `allowCustom` 不出现在
     `toModelToolDefinition()` 的 `required` 中。
  4. `core.test.ts` 断言 Schema 构造失败时不调用模型，Run 以不可重试的
     `TOOL_INVALID_DEFINITION` 失败。

- [x] **Step 2: 最小实现**

  1. 在 `context.ts` 统一可选包装器判定，并让 `ZodObject.required` 排除
     `ZodOptional`、`ZodDefault` 和嵌套 `ZodEffects`。
  2. 为转换器传入路径上下文；未知类型抛 `ModelToolSchemaError`。
  3. 递归检查保守方言，拒绝 `anyOf` / `oneOf`，要求顶层为 object。
  4. 将 `buildModelToolList()` 放入 `engine.ts` 的模型步骤 `try` 块，并把
     `ModelToolSchemaError` 映射为 `TOOL_INVALID_DEFINITION`。

- [x] **Step 3: 验证**

```powershell
pnpm vitest run packages/agent-core/src/context.test.ts packages/agent-core/src/core.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts
pnpm typecheck
pnpm build:packages
pnpm test:agent:real
git diff --check
```

---

## Final Acceptance Matrix

| 能力 | 测试 / 验证 |
| --- | --- |
| 无 AI SDK 运行依赖 | `package-boundaries.test.ts`、manifest/import 扫描 |
| 自写 ReAct 循环保留 | `core.test.ts`、`engine.ts` 仍由 `ModelPort` 驱动 |
| Step plan 与 active tools | `loop.test.ts` |
| Skill catalog | `skills.test.ts`、`core.test.ts` |
| 标准 `loadSkill` 与 enum | `skills.test.ts`、`core.test.ts` |
| MiMo 参数修复 | `tool-input.test.ts`、`askQuestion.test.ts` |
| 修复参数先持久化 | `core.test.ts` |
| 模型工具 Schema 守门 | `context.test.ts`、`core.test.ts`、`askQuestion.test.ts` |
| ask_question 阻塞可见性 | `sourceAligned.test.ts`、`server.test.ts` |
| 取消与 SSE 重连 | `server.test.ts` |
| Go Step / ToolInvocation 映射 | 现有 Gateway 与 Go 测试 |
| 真实 MiMo | `pnpm test:agent:real` |
| 前端无回归 | `pnpm test`、`pnpm test:e2e` |
| 后端无回归 | `pnpm test:go`、`go build ./...`、`go vet ./...` |
