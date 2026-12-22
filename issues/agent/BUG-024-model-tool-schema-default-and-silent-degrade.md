# BUG-024 模型工具 Schema 将默认字段标为 required 并静默降级未知结构

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | Agent |
| 发现日期 | 2026-12-22 |
| 发现方式 | 确定性 Schema 转换测试 |
| 影响版本 | `740b097` |
| 当前分支 | `feat/ask-question-tool` |

## S - 背景（Situation）

`toModelToolDefinition()` 通过自定义 `zodToJsonSchema()` 把 Zod 工具参数转换成
模型可见的 JSON Schema。当前实现有两个会让契约静默失真的问题：

1. `ZodObject` 计算 `required` 时只排除 `ZodOptional`，没有排除
   `ZodDefault`。`ask_question` 的 `allowCustom: z.boolean().default(true)`
   因此被标成必填字段，模型必须显式生成一个本来可以省略的默认值。
2. 未识别的 Zod 类型会落到默认分支并输出 `{}`，`ZodUnion` 会输出
   `anyOf`。转换器没有失败，模型却可能收到空结构或当前 Provider 不稳定的
   复杂联合结构。

确定性复现结果：

```text
ASK REQUIRED ["question","allowCustom","type"]
unsupported {"type":"object","properties":{"payload":{}},"required":["payload"],"additionalProperties":false}
union {"type":"object","properties":{"value":{"anyOf":[{"type":"string"},{"type":"number"}]}},"required":["value"],"additionalProperties":false}
```

## T - 期望（Task）

1. `ZodOptional` 和 `ZodDefault` 字段都不进入模型 Schema 的 `required`。
2. 模型 Schema 不输出 `ZodDefault` 的默认值，默认值仍由运行时 Zod 校验补齐。
3. 未识别的 Zod 类型不能静默降级成 `{}`，必须抛出带工具名、路径和类型名的
   明确错误。
4. 当前保守模型方言不接受 `anyOf`/`oneOf`，联合类型必须在工具边界改为扁平
   object，并用运行时校验表达关系约束。
5. Schema 构造失败时 Agent Run 以不可重试的 `TOOL_INVALID_DEFINITION` 失败，
   不调用 Provider，也不把宿主契约错误伪装成模型流错误。

## A - 复现（Action）

```powershell
pnpm exec tsx -e "import {toModelToolDefinition} from '@craftingtable/agent-core'; import {defineTool} from '@craftingtable/agent-tools'; import {z} from 'zod'; const tool=defineTool({name:'unsupported',version:'1.0.0',description:'x',inputSchema:z.object({payload:z.record(z.unknown())}),sideEffect:false,idempotent:true,execute:()=>({})}); console.log(JSON.stringify(toModelToolDefinition(tool).inputSchema));"
```

## R - 实际（Result）

- `ask_question` 模型 Schema 的 `required` 为
  `["question","allowCustom","type"]`。
- `z.record()` 属性被转换为空对象 `{}`。
- `z.union()` 属性被转换为 `anyOf`。
- 转换过程没有抛出错误，问题只能等到模型调用或运行时校验时暴露。

## 根因

1. `required` 判定没有复用可选包装器语义。
2. 自定义转换器的默认分支选择静默返回 `{}`。
3. 没有模型 Schema 兼容性守门，也没有把构造失败映射成不可重试的 Agent 错误。

## 修复建议

1. 统一识别 `ZodOptional`、`ZodDefault` 和嵌套 `ZodEffects` 的可选语义。
2. 为转换器增加路径上下文和 `ModelToolSchemaError`，未知类型直接失败。
3. 在 `toModelToolDefinition()` 递归检查保守方言，拒绝 `anyOf`/`oneOf`，
   并要求顶层是 object。
4. Agent Core 在调用 Provider 前构造工具列表；构造失败时输出
   `TOOL_INVALID_DEFINITION` 终态。
5. 补充 `context.test.ts`、`core.test.ts`、`askQuestion.test.ts` 回归。

## 修复记录

1. `packages/agent-core/src/context.ts` 统一判断
   `ZodOptional`、`ZodDefault` 与嵌套 `ZodEffects` 的可选语义，默认字段不再
   进入模型 `required`。
2. 转换器增加路径上下文；未知 Zod 类型、`nullable`、`anyOf` / `oneOf` 均抛出
   `ModelToolSchemaError`，不再静默生成 `{}`。
3. `toModelToolDefinition()` 在返回前检查顶层为 object，并递归检查保守方言。
4. `packages/agent-core/src/engine.ts` 在调用 Provider 前构造工具列表；构造
   失败时把 `ModelToolSchemaError` 映射为不可重试的
   `TOOL_INVALID_DEFINITION`。
5. 新增 `context.test.ts`、`core.test.ts`、`askQuestion.test.ts` 回归。

## 验证方式

```powershell
pnpm vitest run packages/agent-core/src/context.test.ts packages/agent-core/src/core.test.ts apps/agent-gateway/src/tools/askQuestion.test.ts
pnpm typecheck
pnpm build:packages
pnpm test:agent:real
git diff --check
```

验证结果：

```text
定向 Vitest: 3 files, 24 passed
pnpm build:packages: passed
pnpm typecheck: passed
pnpm test:gateway: 87 passed, 2 skipped
pnpm test: 70 files passed, 1 skipped; 421 passed, 2 skipped
pnpm test:agent:real: 2 passed
git diff --check: passed
```

修复提交：尚未提交，等待用户确认。

## 关联

- [BUG-002](./BUG-002-ask-question-model-schema-empty.md)
- [BUG-006](./BUG-006-ask-question-model-encodes-union-fields-as-strings.md)
- [BUG-022](./BUG-022-render-ui-relational-schema-underspecified.md)
- [Source Runtime Hardening §4.8](../../docs/superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md)
