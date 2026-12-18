# BUG-022 render_ui 模型契约缺少关系约束导致连续无效调用

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | Agent |
| 发现日期 | 2026-12-18 |
| 发现方式 | 真实 MiMo Session ToolInvocation 实测 |
| 影响版本 | `64f385c` + 当前 AG-17/AG-18 未提交改动 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

`render_ui` 使用单一扁平 object Schema，避免 MiMo 面对 `anyOf` 时把对象或数组
编码成 JSON 字符串。扁平结构下，不同 `mode`、block `kind` 之间的关系由运行时
superRefine 校验。

真实 MiMo 在演示 generative UI 时连续生成多个非法参数，依据
`ToolInvocation` 错误自我修正，最终才展示成功 UI 和等待中的表单。

## T — 期望（Task）

1. 模型调用 `render_ui` 前能从工具描述和参数 Schema 明确知道关系约束。
2. `tabs.views` 只能是 text/metrics/items/points 的本地完整视图，不能再嵌
   quiz 或其他 block。
3. quiz 必须恰好有一个 `isCorrect=true`。
4. `mode=form` 必须省略 `blocks` 和 `actions`。
5. 保持模型 Schema 为扁平 object，不引入 `anyOf`/`oneOf`。

## A — 复现（Action）

1. 打开
   `http://127.0.0.1:5174/#/agent/5b0d308a-57ba-4dc5-9f4b-f9ec63a6de15`。
2. 发送“给我所有你具有的 generative ui 能力的示例”。
3. 读取
   `GET http://127.0.0.1:3002/api/agent/session/get?sessionId=5b0d308a-57ba-4dc5-9f4b-f9ec63a6de15`。
4. 查看该 Run 的 `render_ui` ToolInvocation。

## R — 实际（Result）

同一个 Run 共产生 5 次 `render_ui` 调用，前 3 次失败：

```text
step 1: TOOL_INVALID_ARGUMENTS
views[5] 含 options，且该 tab view 没有 text/metrics/items/points

step 3: TOOL_INVALID_ARGUMENTS
quiz blocks require exactly one correct option

step 7: TOOL_INVALID_ARGUMENTS
form mode cannot include blocks or actions

step 5: displayed
step 9: running，等待表单提交
```

前三次失败均被后续调用取代，因此 UI 只隐藏失败卡，但模型仍消耗了额外步骤和重试。

第一轮加固后再次发送相同请求，旧的三个错误消失，但 MiMo 又把 `metrics`
放进了 `comparison` block：

```text
metrics is not supported for comparison blocks
```

这说明缺口不是三个孤立规则，而是 block kind 与内容属性之间缺少完整映射。

## 根因

1. `createRenderUiTool()` 的描述只说明 `display requires blocks` 和
   `form requires fields`，没有说明 tabs view 的可选内容、quiz 唯一正确项和
   form 禁止 actions。
2. `generative-ui.ts` 中这些约束只存在于运行时 superRefine，模型调用前的
   JSON Schema 看不到。
3. `packages/agent-core/src/context.ts` 的自定义 Zod JSON Schema 转换器没有保留
   schema `description`，即使后续给字段补说明也不会传给模型。

## 修复建议

1. 在工具描述中明确列出三条关系约束。
2. 给 `mode`、`blocks`、`fields`、`actions`、`views` 和 quiz 相关 schema 增加
   模型可读描述。
3. 让自定义 JSON Schema 转换器保留 Zod `.describe()` 文本。
4. 增加回归测试，断言模型 ToolDefinition 含这些说明，同时仍无
   `anyOf`/`oneOf`。

## 修复记录

1. `createRenderUiTool()` 明确说明：
   `text -> text`、`metric -> metrics`、`list/comparison -> items`、
   `bar_chart -> points`、`quiz -> options`、`tabs -> views`。
2. `generative-ui.ts` 给 `mode`、`blocks`、`fields`、`actions`、`text`、
   `metrics`、`items`、`points`、`options`、`views` 和嵌套 tab view 增加
   `.describe()`。
3. `context.ts` 的 Zod JSON Schema 转换器保留 schema `description`，
   不改变原有扁平 object 结构。
4. 真实 MiMo 再次生成“全部 generative UI 能力示例”后，最新 Run 中：

```text
step 1 render_ui completed isError=false
step 3 render_ui completed isError=false
```

不再出现 `TOOL_INVALID_ARGUMENTS`。

## 验证方式

```powershell
pnpm vitest run packages/agent-protocol/src/generative-ui.test.ts
pnpm vitest run packages/agent-core/src/context.test.ts
pnpm vitest run apps/agent-gateway/src/tools/renderUi.test.ts
pnpm build:packages
pnpm test:agent:real
```

真实 MiMo 冒烟需确认首次合法调用即可完成，原始 ToolCall 参数中
`blocks`、`fields`、`options` 等仍是原生数组和对象。

验证结果：

```text
renderUi.test.ts: 7 passed
context.test.ts: 5 passed
generative-ui.test.ts: 12 passed
pnpm test: 63 files passed, 1 skipped; 399 tests passed, 2 skipped
pnpm typecheck: passed
pnpm build:packages: passed
pnpm test:agent:real: 2 passed
generative-ui.e2e.ts: 16 passed
```

真实 MiMo 原始参数中 `blocks`、`views`、`metrics`、`points` 均为原生 JSON
数组和对象，不是 JSON 字符串；ToolDefinition 仍不含 `anyOf`/`oneOf`。

## 关联

- 架构约束：`docs/superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md`
- Schema：`packages/agent-protocol/src/generative-ui.ts`
- 模型转换：`packages/agent-core/src/context.ts`
- 工具描述：`apps/agent-gateway/src/tools/renderUi.ts`
