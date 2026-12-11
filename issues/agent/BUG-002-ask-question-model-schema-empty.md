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
| 关闭日期 | 2026-12-11 |
| 复发日期 | 2026-12-11 |
| 复发修复提交 | `8903df2` |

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

## 复发记录

源码修复没有让运行时自动加载新实现。2026-12-11 的真实 Agent Run
`c19b69a0-90bb-4e2e-81b9-6c4efb1fdb43` 再次连续四次以空对象 `{}` 调用
`ask_question`，每次返回 `TOOL_INVALID_ARGUMENTS`，最终 Run 以
`RUNTIME_MAX_STEPS` / `Run exceeded maxSteps=4` 失败。

检查 Gateway 实际加载的 `packages/agent-core/dist/context.js` 后确认：旧产物只处理
`ZodUnion`，没有 `ZodDiscriminatedUnion` 分支。源码与测试通过，但 Node Gateway 通过
workspace package 的 `dist` 导入 Agent Core，因此运行的是旧构建。

临时重建 `@craftingtable/agent-core` 并重启 Gateway 后，空 Schema 消失，证明复发点是
开发启动链路没有先刷新 packages 构建产物。修复时需要在 Gateway 启动前构建 workspace
packages，并重新执行真实模型回归。

复发修复验证：

- `dev:gateway` 现在先执行 `pnpm build:packages`。
- `tsx` 已登记为根项目开发依赖，`pnpm exec tsx --version` 返回
  `tsx v4.23.15`。
- 重建 packages、重启真实 Gateway 后，页面不再出现空对象工具调用。
- Run `0c198ebb-b14e-4761-b0e0-314ee2f5e2b9` 的 `ask_question` 参数包含完整
  `question`、`type`、`allowCustom`，工具调用一次成功。

## 关联

- Task 5 提交：`213594f feat(agent): register ask question tool`
- 修复提交：`53fa09b fix(agent): expose ask question schema to model`
- Task 5 计划：`docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md`
- Task 7 E2E 依赖模型能够直接生成合法的 `ask_question` 参数。
