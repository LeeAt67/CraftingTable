# CraftingTable Agent Ask Question 设计

**Status:** Approved

**Date:** 2026-12-10

**Scope:** 为 Agent 增加阻塞式 `ask_question` 工具，支持单选、多选、文本、
自定义答案、跳过、刷新后恢复和显式停止

**Target:** `leeatMvp` 的 TypeScript Agent Gateway 与 Agent Core

## 1. 背景

当前 Agent 可以在一次 Run 中连续执行模型步骤和工具步骤，但无法在运行中途向用户
提问并等待回答。模型只能把问题写进普通文本，用户回答后会形成新的 Run，模型无法
可靠地把该回答当作当前工具调用的结果继续执行。

本需求增加一个真正的交互工具。模型调用 `ask_question` 后，当前 Run 保持
`running`，前端显示问题和交互控件；用户回答或跳过后，答案作为 ToolResult 回填，
同一次 Run 继续执行后续模型步骤。

## 2. 目标

1. 模型可以按需调用 `ask_question` 向用户请求澄清或决策。
2. 支持单选、多选和文本三种输入类型。
3. 单选和多选可以通过“其他”输入补充自定义答案。
4. 用户可以回答或跳过；跳过也是一个正常 ToolResult。
5. 回答后继续同一次 Run，不额外创建用户消息或新的 Run。
6. 页面刷新或 SSE 重连后，仍可恢复等待中的问题并提交答案。
7. 现有“停止”可以取消正在等待的问题和整个 Run。
8. 复用现有 ToolInvocation、SSE、Session Detail 和 ToolPart 持久化链路。

## 3. 非目标

- 不支持 Gateway 重启后继续等待。Gateway 重启仍按现有规则将未完成 Run 标记为
  `interrupted`。
- 不新增 `awaiting_input` Run 状态。
- 不新增问题专用 AgentEvent 或 MessagePart 类型。
- 不支持一个工具调用内提交多道问题。
- 不实现自动超时。问题只通过回答、跳过、停止或进程退出结束。
- 不实现问题编辑、撤回后修改或由另一个客户端协作回答。
- 不把用户输入解释为 HTML、Markdown 或可执行内容。

## 4. 核心决策

采用阻塞工具加内存 QuestionBroker 的方案：

```text
Model
  -> ask_question ToolCall
  -> tool-start
  -> QuestionBroker waits on a Promise
  -> Browser submits answer or skip
  -> Gateway resolves the Promise
  -> ToolInvocation completes
  -> tool-result
  -> same Run continues with the next Model Step
```

Run 在等待期间仍是 `running`。前端通过 `toolName === "ask_question"` 和
ToolInvocation 的 `running` 状态识别等待中的问题，不依赖新的 Run 状态。

选择该方案的原因：

- 现有 Agent Core 已经在同一生成器内串行执行 ToolCall，工具返回后自然进入下一次
  Model Step。
- 现有 AgentEvent 的 `tool-start` 和 `tool-result` 足以表达问题生命周期。
- 现有 Go Store 已经持久化 ToolInvocation 的 arguments、result 和 status，因此
  不需要数据库迁移。
- 现有 `/session/:sessionId/stream` 可以重放 Run Journal，页面刷新后可以继续等待。
- 用户已明确接受 Gateway 重启会中断等待中的 Run，不需要引入持久化 Checkpoint。

## 5. 架构

```text
Browser
  │ POST /api/agent/chat
  ▼
TypeScript Agent Gateway
  ├─ RunManager
  │    └─ active Run + SSE Journal
  ├─ QuestionBroker
  │    └─ pending question keyed by invocationId
  ├─ Agent Core
  │    └─ ask_question tool blocks until resolved
  └─ GoHttpAgentStore
       └─ ToolInvocation start / complete through Go API

Browser
  │ POST /api/agent/question/answer
  ▼
Gateway
  -> validate active Run and pending question
  -> validate answer against the original question
  -> QuestionBroker.resolve()
  -> original tool handler returns
  -> tool-result is persisted and streamed
```

职责边界：

- `Agent Core` 负责识别 ToolCall、启动和结束 ToolInvocation、回填 ToolResult。
- `QuestionBroker` 只负责保存等待项、校验当前状态和唤醒 Promise。
- `Agent Gateway` 负责 HTTP 路由、鉴权、请求校验和 Run 归属校验。
- Agent Core 生成的 `invocationId` 必须通过 Gateway 和 Go API 原样持久化，确保
  实时 SSE、刷新后的 Session Detail 和回答 API 使用同一个标识。
- `GoHttpAgentStore` 继续通过现有 Go API 持久化 ToolInvocation，不新增表或迁移。
- `agent-react` 继续消费 AgentEvent；前端业务层负责把 `ask_question` ToolPart
  投影成问题卡片。
- Zustand 继续是前端业务状态唯一事实源。

## 6. 工具契约

### 6.1 AskQuestionInput

```ts
type AskQuestionInput = {
  question: string;
  type: "single_select" | "multi_select" | "text";
  options?: Array<{
    id: string;
    label: string;
    description?: string;
  }>;
  allowCustom?: boolean;
  placeholder?: string;
  minSelections?: number;
  maxSelections?: number;
};
```

约束：

- `question` 长度为 `1..500`。
- `type=single_select` 或 `multi_select` 时必须提供 `2..10` 个选项。
- 选项 `id` 必须匹配 `[A-Za-z0-9_-]{1,64}`，且在一道题内唯一。
- 选项 `label` 长度为 `1..120`，且显示文本不能重复。
- 选项 `description` 可选，长度不超过 `300`。
- 选择类型的 `allowCustom` 默认 `true`。为 `true` 时显示“其他”输入框。
- `single_select` 必须恰好选择一个选项；可同时提交自定义文本。
- `multi_select` 默认 `minSelections=1`、`maxSelections=options.length`。
- `multi_select` 的 `minSelections` 不得小于 `1`，`maxSelections` 不得大于选项数，
  且最小值不能大于最大值。
- `text` 类型忽略 `options`、`minSelections` 和 `maxSelections`。
- `text` 类型提交内容长度必须为 `1..4000`。
- `placeholder` 可选，长度不超过 `200`。

模型面向的 `ask_question.parameters` 使用单一扁平 `object`，顶层直接声明上述
字段，不发送 `anyOf` 分支。该兼容约束来自 MiMo 的真实工具调用：同一模型在
`anyOf` 下会把 `allowCustom` 和 `options` 生成为 JSON 字符串，在扁平 `object`
下则生成为原生 `boolean` 和 `array`。

扁平 Schema 只用于模型提示，运行时仍必须按 `type` 执行完整分支校验。`text` 的
选择字段会被忽略并从规范输入中剥离；`single_select`、`multi_select` 缺少
`2..10` 个合法选项时必须拒绝。

`ask_question` 使用自定义的无限等待语义。它不沿用普通工具默认的 10 秒 timeout，
而是一直等待到回答、跳过、Run 取消或进程退出。实现层必须避免 goroutine 或 Promise
因取消而泄漏。ToolDefinition 的 `timeoutMs` 扩展为 `number | null`；`null` 表示
不创建超时计时器，现有未声明 timeout 的工具仍使用 10 秒默认值。

### 6.2 AnswerQuestionRequest

```http
POST /api/agent/question/answer
Content-Type: application/json
```

```ts
type AnswerQuestionRequest = {
  sessionId: string;
  runId: string;
  invocationId: string;
  clientRequestId: string;
  action: "answer" | "skip";
  answer?: {
    selectedOptionIds: string[];
    text?: string;
  };
};
```

成功响应：

```json
{
  "data": {
    "invocationId": "tool-...",
    "status": "accepted"
  }
}
```

规则：

- `action=answer` 必须携带 `answer`，`action=skip` 不得依赖 `answer`。
- `clientRequestId` 用于幂等重试。
- 相同的 `clientRequestId` 和相同请求体重试时返回相同成功结果。
- 同一问题已解决后，不同 `clientRequestId` 返回
  `AGENT_QUESTION_ALREADY_ANSWERED`。
- 已解决条目保留到 Run 结束，以便识别已接受请求的瞬时重试；Run 结束后由 Broker
  清理该 Run 的全部条目。
- 回答 API 只表示请求已被接受；最终持久化状态仍以 ToolInvocation 完成和
  `tool-result` 事件为准。

### 6.3 AskQuestionResult

```ts
type AskQuestionResult =
  | {
      status: "answered";
      answer: {
        selectedOptionIds: string[];
        selectedOptions: Array<{ id: string; label: string }>;
        text?: string;
      };
    }
  | {
      status: "skipped";
    };
```

在返回模型和持久化前，选项 ID 必须重新映射为服务端已知选项。客户端传入的不存在
选项 ID、重复 ID 或不允许的自定义文本都视为非法答案。

## 7. QuestionBroker

每个等待项至少包含：

```ts
type PendingQuestion = {
  sessionId: string;
  runId: string;
  invocationId: string;
  providerCallId: string;
  question: AskQuestionInput;
  createdAt: string;
  state: "pending" | "resolved" | "aborted";
  lastClientRequestId?: string;
  resolve: (result: AskQuestionResult) => void;
  reject: (error: Error) => void;
};
```

行为：

- 以 `invocationId` 作为主键。
- 工具开始执行时注册等待项，并监听 Run signal。
- Answer API 先校验 `sessionId` 和 `runId` 归属，再校验答案。
- 回答和跳过都通过一次原子状态切换完成，重复 resolve 必须被拒绝。
- 已解决条目保存 `clientRequestId` 和规范化请求指纹；相同请求重试返回 accepted，
  不同请求返回 already answered。
- Run 取消时删除等待项并 reject，使工具返回 cancelled。
- Run 完成时 Broker 中不得残留该 Run 的等待项。
- Broker 不持久化状态；刷新后的恢复依赖 ToolInvocation 和 SSE Journal。

## 8. Agent Core 接入

现有 ToolContext 增加以下可选字段：

```ts
type ToolContext = {
  runId: string;
  sessionId?: string;
  stepId?: string;
  invocationId?: string;
  providerCallId?: string;
  permissions?: readonly string[];
};
```

Agent Core 在 `startToolInvocation` 后、发出 `tool-start` 后调用工具。开始执行工具
时必须把 `invocationId` 和 `providerCallId` 注入 ToolContext，使 QuestionBroker
能够唯一定位等待项。

`ask_question` 作为内置工具注册，并始终出现在模型工具列表中。即使尚未加载 Skill，
或已加载 Skill 的 `allowedTools` 没有声明它，模型仍可调用。它不启用普通工具超时。
工具正常返回后，现有链路会：

1. 将 ToolInvocation 标记为 `completed`。
2. 持久化 `AskQuestionResult`。
3. 发出 `tool-result`。
4. 将结果加入模型 conversation。
5. 创建下一次 Model Step。

取消路径沿用现有 `TOOL_CANCELLED` 语义，将 ToolInvocation 标记为 `cancelled`。

为满足刷新恢复，现有 Tool Invocation 创建契约需要增加 `invocationId`。Go Store
使用该 ID 写入 `agent_tool_invocations.id`，而不是另生成一个 ID；其余字段和表结构
不变。

## 9. Gateway API

新增 `POST /api/agent/question/answer`。

校验顺序：

1. 请求字段和基础类型。
2. 当前 Run 是否仍然 active，且属于指定 session。
3. `invocationId` 是否仍处于 pending。
4. 幂等请求是否与之前的请求一致。
5. `action=answer` 时，答案是否符合原始问题约束。
6. 原子解析问题并返回 accepted。

错误码：

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 请求结构无效 |
| 400 | `AGENT_QUESTION_INVALID_ANSWER` | 选项、数量或文本不符合问题约束 |
| 404 | `AGENT_QUESTION_NOT_FOUND` | invocation 不存在、已过期或 Run 不匹配 |
| 409 | `AGENT_QUESTION_ALREADY_ANSWERED` | 不同请求重复回答同一问题 |
| 409 | `AGENT_RUN_NOT_ACTIVE` | Run 已停止、完成或被替换 |

未知或非法错误码按现有 Gateway 规则降级，不向模型暴露内部异常。

## 10. SSE 与重连

不新增 AgentEvent 类型。

正常事件顺序：

```text
run-start
step-start
tool-start(ask_question, arguments)
... user waits ...
tool-result(AskQuestionResult)
step-finish
step-start(next model step)
...
run-finish
```

刷新与重连：

- 原 Run 不因浏览器断开而取消。
- 新页面从 Session Detail 恢复 assistant message 和 running ToolInvocation。
- `useAgent.resumeStream()` 重放 Journal，前端继续显示等待卡片。
- 用户在刷新后提交答案时，回答 API 仍能通过 active Run 和 pending invocation 唤醒
  原工具。
- 若 ToolInvocation 不再是 `running` 或 active Run 已变化，卡片显示失效状态并禁用
  提交。

## 11. 前端设计

### 11.1 模型层

新增 `answerAgentQuestion()` transport，并向 `AgentSessionClient` 暴露
`answerQuestion()`。它只负责 HTTP 调用、错误归一化和返回 accepted 状态，不直接修改
Zustand。

### 11.2 Effect 与 Store

- Effect 提供 `answerQuestion()` 动作。
- 提交开始后把对应 ToolPart 标记为本地 submitting 状态。
- 收到 `tool-result` 后以 SDK projection 和最终 Session Detail 为准。
- 如果回答 API 返回错误，保留等待卡片并显示行内错误，不把 Run 当作失败。
- Store 继续按 messageId 保存 ToolPart，不新增独立问题实体。

### 11.3 QuestionCard

当 ToolPart 满足以下条件时使用专用组件：

```ts
part.content.toolName === "ask_question"
```

状态：

- `waiting`：显示问题、控件和操作按钮。
- `submitting`：锁定控件，显示提交中。
- `answered`：显示用户选择、自定义文本和完成状态。
- `skipped`：显示“已跳过”。
- `failed`：显示 ToolError。
- `stale`：Run 不在 active 或 ToolInvocation 不是 running，控件禁用。
- `interrupted`：Gateway 重启或 Run 中断后显示不可恢复状态。

交互：

- `single_select` 使用单选组。
- `multi_select` 使用复选组，并显示已选数量和限制。
- `text` 使用 Textarea。
- `allowCustom=true` 时显示“其他”输入框；空白自定义答案不会提交。
- 提交按钮只在答案有效时启用。
- “跳过”始终可用，除非问题已经解析或 Run 已失效。
- 所有问题、选项和用户文本按纯文本渲染。
- 选择控件使用 `fieldset` 和 `legend`；错误通过 `aria-live` 公布。

卡片顶部显示简短标题“需要你的回答”，主体显示模型问题。回答完成后原地变为摘要，
不新增普通用户消息。

### 11.4 Assistant Message

等待问题期间，assistant message 继续显示为 streaming。问题卡片本身承担等待状态，
不使用长期显示“正在思考”的占位文本。收到下一次 text 或 reasoning 事件后，正常恢复
现有消息流。

## 12. 持久化

不新增数据库迁移。

依赖现有字段：

- `agent_steps.kind=tool`
- `agent_tool_invocations.arguments_json`
- `agent_tool_invocations.result_json`
- `agent_tool_invocations.status`
- `agent_tool_invocations.result_is_error`
- `agent_tool_invocations.updated_at`

等待阶段：

- ToolInvocation 状态为 `running`。
- `arguments_json` 保存 `AskQuestionInput`。
- `result_json` 为空。

完成阶段：

- 回答或跳过时状态为 `completed`。
- `result_json` 保存 `AskQuestionResult`。
- 取消时状态为 `cancelled`。
- Gateway 重启恢复时按现有 Run 恢复规则转为 `interrupted`。

Session Detail 返回的 ToolInvocation 足以在刷新后重建问题卡片，不需要额外表。

## 13. 异常与并发

### 13.1 回答与停止竞争

回答和停止都可能结束等待。QuestionBroker 使用单次状态切换：

- 回答先完成时，工具返回答案，随后取消请求按普通 Run 取消处理。
- 停止先完成时，工具收到 abort，回答 API 返回
  `AGENT_QUESTION_NOT_FOUND` 或 `AGENT_RUN_NOT_ACTIVE`。
- 任何情况下都不得同时持久化 answered 和 cancelled 两个结果。

### 13.2 Gateway 重启

- Broker 是进程内状态，重启后不会恢复 pending Promise。
- 现有启动恢复逻辑将遗留 running Run 标为 interrupted。
- 前端看到 interrupted ToolInvocation 后显示不可操作卡片。

### 13.3 非法模型输入

- 选项不足、重复 ID、文本类型仍传 options 等问题由工具参数校验拒绝。
- 拒绝使用现有 `TOOL_INVALID_ARGUMENTS`，不进入等待。
- 模型收到工具错误后可以修正参数并重新调用。

### 13.4 非法用户答案

- 不存在的选项、数量越界、不允许的自定义文本和空文本在 API 层拒绝。
- 卡片保持等待状态，错误显示在卡片内。
- 模型不会收到非法中间答案。

### 13.5 数据序列化失败

- ToolInvocation arguments 或 result 无法序列化时按现有工具错误路径失败。
- 不允许把问号、内部堆栈或完整异常返回给模型。

## 14. 测试

### 14.1 QuestionBroker Unit

- 注册、回答和跳过。
- 相同 clientRequestId 幂等。
- 不同请求重复回答。
- 回答与 abort 竞争。
- sessionId、runId 或 invocationId 不匹配。
- resolved 或 aborted 后清理等待项。

### 14.2 Agent Core Unit

- `ask_question` 阻塞时生成器保持运行。
- 注入的 invocationId 和 providerCallId 正确进入 ToolContext。
- 回答后工具返回并继续下一次 Model Step。
- 跳过产生正常 ToolResult。
- abort 产生 cancelled ToolInvocation。
- 普通工具 timeout 行为不回归。

### 14.3 Gateway Unit

- answer 路由成功解析问题。
- invalid answer 返回稳定错误码。
- not found、already answered 和 inactive Run 返回正确状态。
- 相同 clientRequestId 重试。
- 原 SSE 流在等待期间保持打开。
- 刷新后 Journal 重放。
- 停止等待中的问题。

### 14.4 Frontend Unit

- 单选、多选、文本三种渲染。
- 自定义答案输入与空白校验。
- multi select min/max。
- 提交按钮禁用和 submitting 状态。
- answered、skipped、failed、stale 和 interrupted 摘要。
- ToolInvocation 恢复后问题卡片可操作。
- 回答 API 错误时保留问题。

### 14.5 E2E

- 模型调用单选问题，用户回答后继续生成最终回复。
- 多选并附加自定义文本。
- 文本问题提交后继续生成最终回复。
- 用户跳过后模型继续。
- 刷新页面后回答。
- 等待期间点击停止。
- Gateway 重启后的 interrupted 卡片。

## 15. 实施顺序

1. 扩展 ToolContext 并增加 QuestionBroker 单测。
2. 实现 `ask_question` 工具和无限等待的取消语义。
3. 增加 Gateway answer API、幂等和错误码。
4. 接通 Agent Core 的 invocation 上下文。
5. 增加前端 transport、Effect 动作和 Session Detail 投影。
6. 实现 QuestionCard 和三种输入状态。
7. 增加 SSE、刷新、停止和重启测试。
8. 运行 TypeScript、Go 与 Playwright 门禁。

## 16. 验收标准

1. 模型能够调用 `ask_question` 并暂停当前 Run 等待用户。
2. 单选、多选和文本三种问题都能提交并回到同一次 Run。
3. 选择类问题支持自定义答案，且非法答案不会进入模型上下文。
4. 用户可以选择跳过，模型收到明确 skipped ToolResult 后继续。
5. 刷新或 SSE 重连后，等待中的问题可以恢复和回答。
6. 停止按钮可以取消等待中的问题及 Run。
7. Gateway 重启后问题卡片显示 interrupted，不能继续提交。
8. 回答不会额外生成普通用户消息。
9. 没有新增数据库迁移，现有 ToolInvocation 数据可完整还原卡片。
10. 现有普通工具、文本流和 Reasoning 流测试不回归。
