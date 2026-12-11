# `ask_question` 的 `anyOf` Schema 使 MiMo 把字段编码为字符串

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-11 |
| 发现方式 | 真实页面复现 + 真实 Provider 对照实验 |
| 影响版本 | `373d48b` |
| 当前分支 | `feat/ask-question-tool` |
| 修复提交 | `8903df2` |
| 关闭日期 | 2026-12-11 |

## S — 背景（Situation）

`ask_question` 的运行时契约由
`apps/agent-gateway/src/questions/schema.ts` 中的
`z.discriminatedUnion("type", ...)` 定义。Agent Core 将它转换为模型工具参数
`anyOf` 后，由 OpenAI-compatible Provider 原样发送给 MiMo。

页面链路为：

```text
React Chat -> Agent Gateway -> MiMo -> tool-call arguments
          -> Zod tool validation -> QuestionBroker -> 问题卡
```

## T — 期望（Task）

模型收到的 `ask_question.parameters` 必须是单一扁平 `object`，顶层直接暴露
`question`、`type`、`options`、`allowCustom`、`placeholder`、
`minSelections`、`maxSelections`，并明确 `boolean`、`array`、`integer` 类型。

运行时仍必须拒绝缺失选项、重复选项、非法选择边界和错误类型。单选、多选、文本
三种行为不得改变。

依据：[Ask Question 设计 §6.1](../../docs/superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md#61-askquestioninput)。

## A — 复现（Action）

1. 使用真实 MiMo 配置启动 Go API、真实 Agent Gateway 和页面。
2. 打开会话 `46ccd0fc-6e68-4cc2-bfd1-9fe773574791`。
3. 发送 `你好 问我一个问题`。
4. 在问题卡出现前观察同一 assistant message 的工具失败。

## R — 实际（Result）

Run `ac563a91-aae0-4db4-afeb-5997f16b29df` 连续四次调用 `ask_question` 失败：

```text
Expected boolean, received string
path: ["allowCustom"]

Expected array, received string
path: ["options"]
```

典型 arguments：

```json
{
  "question": "你想让我问你哪方面的问题呢？",
  "allowCustom": "true",
  "type": "single_select",
  "options": "[{\"id\":\"work\",\"label\":\"工作相关\"}]"
}
```

直接调用真实 Provider 并记录原始 tool-call delta，确认供应商返回的
`function.arguments` 分片本身已经包含 `"true"` 和 JSON 字符串形式的 options，
不是 Gateway 解析后二次序列化造成的。

将同一个工具临时改成扁平 `object` 后，用相同消息再次调用真实 Provider，返回：

```json
{
  "question": "你好！很高兴见到你...",
  "type": "single_select",
  "allowCustom": true,
  "options": [
    { "id": "fly", "label": "飞行" }
  ]
}
```

## 根因

MiMo 对当前 `anyOf` 的工具参数 Schema 不能稳定保持嵌套 JSON 类型，倾向把
`allowCustom` 和 `options` 作为字符串生成。runtime Zod 校验正确地拒绝了这些值，
但模型连续重试后耗尽 `maxSteps=4`，用户最终只看到失败。

## 修复建议

1. 将 `askQuestionInputSchema` 改为单一 `z.object(...).superRefine(...)`，
   对文本问题继续剥离选择字段。
2. 模型面向回归用例断言顶层 `type=object`、字段类型为原生
   `boolean`/`array`/`integer`，不再断言 `anyOf`。
3. 保持单选、多选、文本和边界校验用例全部通过。

## 验证方式

```powershell
pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/questions/schema.test.ts
pnpm typecheck
```

真实模型回归：在 `46ccd0fc-6e68-4cc2-bfd1-9fe773574791` 重新发送
`你好 问我一个问题`，必须一次生成合法参数、显示问题卡，并在回答后继续同一 Run。

## 修复记录

`askQuestionInputSchema` 已改为单一扁平 `z.object(...).superRefine(...)`，并用
`z.preprocess(...)` 对文本问题剥离 `options`、`minSelections`、
`maxSelections`。模型面向回归用例现在断言顶层 `type=object` 和原生字段类型。

真实页面回归证据：

- Run：`0c198ebb-b14e-4761-b0e0-314ee2f5e2b9`
- ToolInvocation：`tool-0-call_909d1d0d869d4162bfb7b25b-3ac43a83-8998-4b6b-8576-42ca949324cd`
- arguments：`{ type: "text", allowCustom: true }`
- 工具状态：`completed`
- 回答结果：`status: "answered"`
- Agent Message：`complete`
- 页面行为：问题卡只出现一次，提交后同一 Run 输出“收到你的回答”。

门禁结果：

- `pnpm vitest run apps/agent-gateway/src/tools/askQuestion.test.ts apps/agent-gateway/src/questions/schema.test.ts apps/agent-gateway/src/questions/broker.test.ts apps/agent-gateway/src/server.test.ts`：51 个测试通过。
- `pnpm test`：52 个测试文件、293 个测试通过。
- `pnpm typecheck`：通过。
- `pnpm build:packages`：通过。
- `pnpm check:boundaries`：9 个测试通过。
- `git diff --check`：通过。

## 关联

- 设计：`docs/superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md`
- 计划：`docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md`
- 相关 issue：`BUG-002`
