# `ask_question` 模型工具参数 Schema 为空

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-10 |
| 发现方式 | Task 5 任务评审中的确定性测试复现 |
| 影响版本 | `213594f` |
| 当前分支 | `feat/ask-question-tool` |
| 修复提交 | `53fa09b4cc8dfa6c1aa3f0ac4170752331fe600e` |
| 关闭日期 | 2026-12-10 |

## S — 背景（Situation）

Agent Core 通过 `toModelToolDefinition()` 把工具注册表中的 Zod `inputSchema`
转换为模型工具参数。`ask_question` 的契约由
`apps/agent-gateway/src/questions/schema.ts` 中的
`z.discriminatedUnion("type", ...).superRefine(...)` 定义，实际包含 text、
single_select、multi_select 三个问题分支。

OpenAI-compatible Provider 在
`packages/agent-model/src/providers/openai-compatible/request.ts` 中把生成的
`inputSchema` 原样写入 function tool 的 `parameters`。

## T — 期望（Task）

模型收到的 `ask_question` 工具参数必须包含三个问题分支，以及 `question`、
`type`、`options`、选项字段等契约，使模型无需猜测即可构造合法调用。

依据：[Ask Question 设计 §6 工具契约](../../docs/superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md#6-工具契约)、
[实施计划 Task 5](../../docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md#task-5-注册并始终暴露-ask_question)。

## A — 复现（Action）

1. 在 `feat/ask-question-tool` 分支检出 `213594f`。
2. 运行 `pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts`。
3. 用例 `exposes every question variant to the model` 使用真实的
   `createAskQuestionTool(new QuestionBroker())` 调用
   `toModelToolDefinition()`，并断言模型参数包含三个 `anyOf` 分支。

## R — 实际（Result）

测试稳定失败：

```text
FAIL apps/agent-gateway/src/tools/askQuestion.test.ts > ask_question tool > exposes every question variant to the model
AssertionError: expected {} to deeply equal { anyOf: ArrayContaining{…} }
```

Provider 最终把空对象作为 function tool 的 `parameters` 发送给模型。模型看不到
`question`、`type`、`options` 等字段，只能猜测调用参数。

## 根因

`packages/agent-core/src/context.ts` 的 `zodToJsonSchema()` 处理了外层
`ZodEffects` 并递归到内层 Schema，但 switch 只处理 `ZodUnion`，没有处理
`ZodDiscriminatedUnion`，因此内层分支落入 `default: return {}`。

## 修复建议

在 `zodToJsonSchema()` 中让 `ZodDiscriminatedUnion` 与 `ZodUnion` 一样遍历
`_def.options` 并生成 `anyOf`。在 `askQuestion.test.ts` 保留模型面向的回归断言，
同时验证三个问题分支及选项字段。

## 验证方式

```powershell
pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts packages/agent-core/src/core.test.ts
pnpm typecheck
```

回归用例：`ask_question tool > exposes every question variant to the model`。

## 修复记录

`zodToJsonSchema()` 现在把 `ZodDiscriminatedUnion` 与 `ZodUnion` 都转换为
`anyOf`，并新增模型面向回归用例，验证 text、single_select、multi_select
三个分支以及问题、选项字段实际出现在 `toModelToolDefinition()` 的输出中。

验证结果：

- 聚焦测试：2 个文件、12 个测试通过。
- `pnpm typecheck`：通过。
- `git diff --cached --check`：提交前通过。

RED 证据：`expected {} to deeply equal { anyOf: ArrayContaining{…} }`。

## 关联

- Task 5 提交：`213594f feat(agent): register ask question tool`
- 修复提交：`53fa09b fix(agent): expose ask question schema to model`
- Task 5 计划：`docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md`
- Task 7 E2E 依赖模型能够直接生成合法的 `ask_question` 参数。
