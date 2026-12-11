# Provider 显式 `null` 工具分片导致 Agent Run 失败

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-11 |
| 发现方式 | 真实模型页面复现 |
| 影响版本 | `89919c6` |
| 当前分支 | `feat/ask-question-tool` |
| 修复提交 | `cbcb33e` |
| 关闭日期 | 2026-12-11 |

## S — 背景（Situation）

Agent Gateway 的 OpenAI-compatible Provider 在
`packages/agent-model/src/providers/openai-compatible/response.ts` 读取
`choice.delta.tool_calls`，交给
`packages/agent-model/src/providers/openai-compatible/tool-calls.ts` 中的
`parseToolCallFragments()` 校验并累积。

模型每轮调用 `ask_question` 时，需要用流式 tool-call 分片传回调用 ID、工具名
和 JSON 参数。Session、Run、ToolInvocation 与问题卡都依赖这些分片先被正确归一化。

## T — 期望（Task）

Provider 返回的合法 tool-call 分片即使把可省略字段显式编码为 `null`，Adapter
也应把它们视为“本轮没有提供值”，继续按 `index` 累积工具调用。不得因此把整个
Run 判定为失败。

依据：[Ask Question 设计 §6 工具契约](../../docs/superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md#6-工具契约)。

## A — 复现（Action）

1. 启动真实模型预览，打开
   `http://127.0.0.1:4174/#/agent/46ccd0fc-6e68-4cc2-bfd1-9fe773574791`。
2. 在输入框发送“问我一个问题”。
3. 等待模型完成 Reasoning 并开始生成 `ask_question` tool call。
4. 观察该 assistant message 变为失败并显示“重试”。

## R — 实际（Result）

两次 Run 的 `error` MessagePart 均为：

```text
code: MODEL_INVALID_RESPONSE
message: Provider returned malformed tool call deltas
retryable: false
```

直接读取供应商 SSE 可稳定看到首个分片包含 ID 和工具名，后续分片则显式返回
`null`：

```json
{
  "index": 0,
  "id": "call_fac5d84853384113a0bf8fe4",
  "function": {
    "arguments": "",
    "name": "ask_question"
  },
  "type": "function"
}
```

```json
{
  "index": 0,
  "id": null,
  "function": {
    "arguments": "{\"question\": ",
    "name": null
  },
  "type": "function"
}
```

持久化 SessionDetail 中失败 Run 为
`baed5e2b-4ab2-409c-a46c-e626292a9683` 和
`ef5a2786-939a-4711-a3c3-82225297b733`，两者都没有建立
`ask_question` ToolInvocation。

## 根因

`tool-call-fragment` 的 Zod Schema 用 `.optional()` 表示字段可省略，但真实
Provider 在后续分片发送的是 JSON `null`。`z.string().min(1).optional()` 不接受
`null`，因此 `parseToolCallFragments()` 在第二类分片进入累积器前就抛出
`MODEL_INVALID_RESPONSE`，信息为
`Provider returned malformed tool call deltas`。

## 修复建议

在 `tool-calls.ts` 中把 tool-call 分片的可选 `id`、`function.name` 和
`function.arguments` 规范为“缺省或 `null` 均表示本轮无值”。累积器必须跳过
`null` 参数，不能把 `JSON.stringify(null)` 拼进参数 JSON。

先增加覆盖真实分片形态的失败测试，再修改 Schema 与累积逻辑。

## 验证方式

```powershell
pnpm exec vitest run packages/agent-model/src/openaiCompatible.test.ts
pnpm typecheck
```

回归用例：`OpenAI-compatible model adapter > accepts explicit null optional
fields in streamed tool call fragments`。

修复后还需在真实模型预览中重发“问我一个问题”，确认出现可交互问题卡，并完成
回答后的同 Run 续跑。

## 修复记录

`toolCallFragmentSchema` 的 `id`、`function.name`、`function.arguments`
改为接受 `null`；累积器跳过 `null` 参数，避免把 JSON `null` 拼进工具参数。

RED 证据：

```text
ZodError:
path: ["0", "id"] Expected string, received null
path: ["0", "function", "name"] Expected string, received null
```

GREEN 与门禁：

- `pnpm vitest run packages/agent-model/src/openaiCompatible.test.ts`：
  1 个文件、10 个测试通过。
- `pnpm typecheck`：通过。
- `pnpm test`：52 个文件、292 个测试通过。
- `pnpm --filter @craftingtable/agent-model build`：通过。

真实模型回归：

- 会话重试后出现“需要你的回答”文本问题卡。
- 提交“完成今天的 bug 修复”后，卡片变为“已完成”。
- 同一 Run 继续生成最终回复，assistant message 最终状态为 `complete`。
- 新 Run `ee3bcd55-b4e4-4c0a-b2b3-1b532b2c2863` 中成功的
  `ask_question` ToolInvocation 状态为 `completed`。

## 关联

- 关联需求：AG-14 `增加阻塞式 ask_question 工具`
- 设计：`docs/superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md`
- 实施计划：`docs/superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md`
- 同链路缺陷：`issues/agent/BUG-002-ask-question-model-schema-empty.md`
- 同链路缺陷：`issues/agent/BUG-003-tool-call-complete-step-id.md`
