# 003 - 工具 Schema 不清导致模型重复无效调用（STAR）

日期：2026-12-22
状态：已回答
关联模块：Agent Core、Agent Model、Agent Gateway、工具系统
关联缺陷：`BUG-002`、`BUG-006`、`BUG-022`

## S - Situation

CraftingTable 的 Agent 通过 `ToolInvocation` 执行注册工具。工具参数先由 Zod 定义，再经 `toModelToolDefinition()` / `zodToJsonSchema()` 转成模型可见的 JSON Schema，由 OpenAI-compatible Provider 发给真实模型。真实 MiMo 联调时，模型能发起工具调用，但多次生成不符合契约的参数；在执行器返回 `ToolInvocation` 错误后，ReAct 循环让模型在下一 Step 继续尝试。

具体表现有三类：

1. `BUG-002`：`ask_question` 使用 `z.discriminatedUnion` 定义三个问题分支，但自定义 `zodToJsonSchema()` 没有处理 `ZodDiscriminatedUnion`，最终给模型的参数 Schema 是空对象 `{}`。模型看不到字段，只能猜测参数，连续调用失败并最终触发 `Run exceeded maxSteps=4`。
2. `BUG-006`：Schema 能显示后，`anyOf` 结构又让 MiMo 把 `allowCustom: true` 和 `options: [...]` 编码成 JSON 字符串，Zod 运行时校验正确拒绝，但模型连续重试，页面只看到失败。
3. `BUG-022`：`render_ui` 使用扁平 object Schema，但 `mode`、block `kind` 和内容属性之间的关系约束只存在于运行时 `superRefine`，模型看不到。真实 Run 一共产生 5 次 `render_ui` 调用，前 3 次是 `TOOL_INVALID_ARGUMENTS`；第一轮加固后，模型又把 `metrics` 放进了 `comparison` block。

这几次问题都不是 Gateway 二次序列化造成的。直接记录 Provider 原始 tool-call delta 后确认，错误的字符串化、空参数和关系字段都来自模型实际生成的 `function.arguments`。

## T - Task

目标是让模型在调用工具前就能看到准确、无歧义、与运行时校验一致的参数契约，同时保持安全和兼容：

1. 工具字段、必填项、原生类型和字段间关系对模型可见。
2. 运行时 Zod 校验不放松，非法参数仍然稳定拒绝。
3. `ask_question` 和 `render_ui` 的模型 Schema 保持扁平 object，不把 `anyOf`/`oneOf` 留给 MiMo 解析。
4. 用真实 Provider 回归验证，避免只通过单测却在运行时失败。

## A - Action

1. **先复现并取证**：用确定性测试复现空 Schema；用真实 MiMo 会话保存原始 `function.arguments`，确认问题发生在模型生成阶段，而不是 Gateway 解析阶段。
2. **修复 Schema 转换器**：在 `packages/agent-core/src/context.ts` 支持 `ZodDiscriminatedUnion`；后续把 `askQuestionInputSchema` 改为单一 `z.object(...).superRefine(...)`，对文本问题使用 `z.preprocess` 剥离选择字段，模型参数直接暴露 `boolean`、`array`、`integer` 等原生类型。
3. **修复模型可见描述**：在 `apps/agent-gateway/src/tools/renderUi.ts` 和 `packages/agent-protocol/src/generative-ui.ts` 中明确 `mode`、block kind、`tabs.views`、quiz 唯一正确项、form 禁止 actions 等关系约束；让 JSON Schema 转换器保留 Zod `.describe()` 文本，同时保持扁平结构。
4. **修复运行时加载问题**：`BUG-002` 曾因 Gateway 加载旧的 `packages/agent-core/dist/context.js` 而复发，因此在 Gateway 启动前执行 `pnpm build:packages`，并用真实模型再次验证。
5. **补齐回归**：增加模型面向的 Schema 断言、运行时参数校验、真实 MiMo 回归和 Generative UI E2E，确保字段类型和关系约束同时覆盖。

## R - Result

1. **`ask_question` 不再需要模型猜参数**：Schema 修复后，真实 Run `0c198ebb-b14e-4761-b0e0-314ee2f5e2b9` 的调用参数包含完整的 `question`、`type`、`allowCustom`，工具一次完成，问题卡只出现一次，用户回答后同一 Run 继续输出最终回复。
2. **`render_ui` 首次调用即可通过校验**：补齐描述后，真实 MiMo 的最新 Run 中 `render_ui` 在 step 1、step 3 均为 `completed` 且 `isError=false`；原始参数里的 `blocks`、`views`、`metrics`、`points` 都是原生数组和对象，不是 JSON 字符串。
3. **契约测试和真实验证同时通过**：相关验证包括 `askQuestion.test.ts`、`schema.test.ts`、`context.test.ts`、`renderUi.test.ts`、`generative-ui.test.ts`、`pnpm typecheck`、`pnpm build:packages`、`pnpm test:agent:real` 和 Generative UI E2E。真实 Provider 回归不再出现 `TOOL_INVALID_ARGUMENTS`。
4. **得到一条工程结论**：模型收到工具错误后在下一 Step 修正，属于 ReAct 的隐式 Observation 反馈，不是独立的 Reflection。它成本高、轮次不可控，不能替代工具契约设计。先把 Schema、字段描述、运行时校验和真实模型回归做对，比无条件增加一轮自我反思更可靠。

## 面试口述版

我在 CraftingTable 的 Agent 工具链里遇到过一类很有代表性的问题：模型不是不会调用工具，而是工具契约没有把类型和关系准确告诉模型。`ask_question` 一开始因为 `ZodDiscriminatedUnion` 没转换，模型拿到的是空 `{}`；后来 `anyOf` 又让 MiMo 把 boolean 和数组写成字符串；`render_ui` 的运行时关系约束没有出现在模型 Schema 里，模型连续生成了 3 次非法参数。

我先用确定性测试和真实 Provider 原始 delta 确认问题不在 Gateway，而是在模型看到的契约。然后修 JSON Schema 转换器，把 `ask_question` 改成扁平 object 加 `superRefine`，给 `render_ui` 补全字段描述，并让转换器保留 `.describe()`；同时修掉旧 `dist` 导致的复发。最后用真实 MiMo、模型面向单测和 E2E 验证，工具调用从连续失败变成首次合法调用。

我的结论是：`Observation -> 错误 -> 下一 Step 重试` 是 ReAct 的隐式纠错，不是正式 Reflection。对生产 Agent 来说，先把工具契约做成确定性的、模型可见的约束，再考虑有外部验证信号的显式 Reflection，成本和可靠性都更好。

## 可能追问

1. **为什么不直接保留 `anyOf`？**
   回答：`anyOf` 在 JSON Schema 语义上更精确，但当前真实模型不能稳定保持嵌套类型，会把 boolean 和数组写成字符串。我们在模型输入侧使用扁平 object，在运行时用 `superRefine` 补足关系校验，兼顾模型兼容性和运行时不变量。

2. **为什么不把所有约束都塞进 JSON Schema？**
   回答：当前自定义转换器只覆盖项目需要的子集，复杂关系约束直接生成 JSON Schema 容易引入模型不兼容的结构。模型可见说明和运行时校验分层处理，既让模型知道约束，也不把安全边界交给模型。

3. **这和 Reflection 有什么关系？**
   回答：模型看到 `TOOL_INVALID_ARGUMENTS` 后在下一步修正，是 ReAct 的隐式反馈循环，不是显式 Reflection；它没有独立 critic、验证器和最大修订轮数。我会先消除契约歧义，只有在有测试、规则或人工评分等外部验证信号时，才增加有界的 Reflection。

4. **追问：这是不是说明模型太差？**
   回答：不能简单归结为模型差，但要分三层看。`BUG-002` 完全不是模型问题，宿主给模型的是空 Schema `{}`；`BUG-006` 是模型对 `anyOf` 的兼容性弱点，但宿主也暴露了模型不稳定的结构，修复改成扁平 object 后模型能稳定生成原生类型；`BUG-022` 是运行时关系约束没有完整告诉模型，宿主契约表达不充分，补齐描述后模型才能一次合法调用。准确说法是：不同模型对复杂 JSON Schema 的鲁棒性确实有差异，但宿主不能假设模型会自动正确解释复杂结构。换更强模型可以降低概率，不能替代模型可见契约、运行时校验和真实 Provider 回归。

## 证据

- [BUG-002 `ask_question` Schema 为空](../../issues/agent/BUG-002-ask-question-model-schema-empty.md)
- [BUG-006 `anyOf` 导致字段字符串化](../../issues/agent/BUG-006-ask-question-model-encodes-union-fields-as-strings.md)
- [BUG-022 `render_ui` 关系约束缺失](../../issues/agent/BUG-022-render-ui-relational-schema-underspecified.md)
- `ask_question` 修复提交：`53fa09b`、`8903df2`
- 关键路径：`packages/agent-core/src/context.ts`、`apps/agent-gateway/src/questions/schema.ts`、`apps/agent-gateway/src/tools/renderUi.ts`、`packages/agent-protocol/src/generative-ui.ts`
