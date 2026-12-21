# CraftingTable Agent Generative UI 设计

**Status:** Proposed

**Date:** 2026-12-16

**Scope:** 为 Agent Chat 增加对话内声明式 Generative UI，覆盖卡片、指标、比较、
图表、测验和阻塞式表单

**Target:** `leeatMvp` 的 TypeScript Agent Gateway、CraftingTable Agent Core 与
React 前端

**Research:**
[Generative UI 参考调研](../../research/2026-12-16-agent-generative-ui-reference-research.md)

## 1. 背景

当前 Agent 只有 `ask_question` 一种结构化交互。它适合澄清问题和做选择，但无法在
assistant 消息中展示行程、分析指标、商品比较、图表或可填写表单。

ChatGPT 和 Claude 的参考会话证明了 GenUI 的核心体验：模型不只生成文字，还能生成
用户可以直接阅读和操作的界面。CraftingTable 需要实现同样的产品行为，但不允许模型
注入任意 HTML、JavaScript、CSS 或外部资源。

## 2. 目标

1. 模型可以调用 `render_ui` 在 assistant 消息内展示受控 UI。
2. 首版支持：
   - 文本卡片；
   - 指标卡；
   - 列表和比较卡；
   - 柱状图；
   - 本地测验；
   - 单步表单。
3. 展示模式不阻塞 Run；表单模式等待提交或跳过，把结果回填当前 Run，并用标准
   用户消息气泡展示用户提交的内容。
4. 展示卡片可以携带 `send_prompt` 动作，用户在会话空闲时点击后创建普通用户消息。
5. 刷新、SSE 重连和 Gateway 重启后，UI 可以通过 ToolInvocation 恢复。
6. 模型面向 Schema 保持单一扁平 `object`，兼容 MiMo。
7. 所有未知、非法或超限 UI 都降级为普通 ToolPart，不执行任何未知组件。
8. 表单提交具备稳定错误码、幂等和停止语义。
9. 移动端不出现横向滚动、文本遮挡或外层多滚动条。

## 3. 非目标

- 不执行模型生成的 HTML、JavaScript、iframe 或任意 CSS。
- 不允许外部图片、脚本、字体、接口或浏览器 API。
- 不实现可发布独立页面、Artifact 编辑器或跨会话分享。
- 不实现多步骤向导、条件字段、动态表单计算和文件上传。
- 首版不实现通用本地状态、搜索、排序或 Tab 切换；该增量由
  [AG-18 本地视图切换设计](./2026-12-17-craftingtable-agent-generative-ui-local-state-design.md)
  单独承接。
- 不持久化表单草稿；只持久化模型参数和最终 ToolResult。
- 不新增 `awaiting_input` Run 状态或 Generative UI 专用 AgentEvent。
- 不替代 `ask_question`；轻量选择仍优先使用现有工具。
- 不修改已经应用的数据库迁移。

## 4. 核心决策

采用单一内置工具 `render_ui` 加声明式组件白名单：

```text
Model
  -> render_ui ToolCall
  -> tool-start(arguments = GenerativeUiInput)
  -> ToolInvocation running
     -> mode=display
          -> immediate displayed result
          -> next Model Step
     -> mode=form
          -> UI Broker waits
          -> Browser submits/skips
          -> normalized form result
          -> same Run continues
  -> ToolInvocation completed
  -> React renders ToolPart by toolName=render_ui
```

选择该方案的原因：

- 复用现有 ToolInvocation 持久化，不需要数据库迁移。
- 复用 SSE Journal、刷新恢复、取消和 Session Detail。
- 与 `ask_question` 的阻塞工具机制一致，但表单契约独立。
- React 只映射已知组件，安全边界明确。
- 用一个工具避免模型在大量卡片工具之间选择。

## 5. 架构

```text
Browser
  │ POST /api/agent/chat
  ▼
Agent Gateway
  ├─ RunManager
  ├─ UiBroker
  │    └─ pending form keyed by invocationId
  ├─ render_ui tool
  ├─ Agent Core
  └─ GoHttpAgentStore
       └─ existing ToolInvocation persistence

Browser form submit
  │ POST /api/agent/ui/submit
  ▼
Gateway
  -> validate active Run and pending form
  -> validate values against original schema
  -> resolve UiBroker promise
  -> tool-result
  -> same Run continues
```

职责边界：

- `agent-protocol` 定义 UI 文档、提交请求、校验和结果类型。
- `agent-core` 只负责把 `render_ui` 作为始终可用的内置工具暴露给模型。
- `agent-gateway` 负责工具执行、进程内等待、HTTP 校验和 Run 归属校验。
- Go Store 继续保存 ToolInvocation，不感知 Generative UI 语义。
- `agent-react` 继续传递 ToolPart，不新增 GenUI 状态机制。
- 前端 Model 负责 HTTP；Effect 负责动作；Zustand 负责提交状态；View 只渲染组件。

## 6. GenerativeUiInput

模型面向 Schema 必须是单一扁平 `object`。所有模式共用同一组字段，不在顶层或块
对象中使用 `anyOf`、`oneOf` 或 discriminated union。

```ts
type GenerativeUiInput = {
  version: "1";
  mode: "display" | "form";
  title: string;
  description?: string;
  blocks?: GenerativeUiBlock[];
  fields?: GenerativeUiField[];
  actions?: GenerativeUiAction[];
  submitLabel?: string;
  skipLabel?: string;
  allowSkip?: boolean;
};
```

约束：

- `version` 固定为 `"1"`。
- `title` 长度 `1..120`。
- `description` 长度 `0..2000`。
- 模型面向 Schema 不使用 ZodDefault，也不在 JSON Schema 中声明默认值。默认值只在
  通过输入校验后由执行层和前端渲染层补齐，避免 `toModelToolDefinition()` 把默认字段
  标成 `required`。
- `mode=display` 必须有 `1..12` 个 blocks，不得有 fields。
- `mode=display` 可以有 `0..4` 个 actions。
- `mode=form` 必须有 `1..12` 个 fields，不得有 blocks 或 actions。
- `mode=form` 的 `submitLabel` 默认“提交”，长度 `1..40`。
- `mode=form` 的 `skipLabel` 默认“跳过”，长度 `1..40`。
- `allowSkip` 默认 `true`。
- 所有 `id` 匹配 `[A-Za-z0-9_-]{1,64}`，同一数组内唯一。

### 6.1 GenerativeUiBlock

```ts
type GenerativeUiBlock = {
  kind: "text" | "metric" | "list" | "comparison" | "bar_chart" | "quiz";
  id: string;
  title?: string;
  text?: string;
  caption?: string;
  metrics?: Array<{
    id: string;
    label: string;
    value: string;
    delta?: string;
  }>;
  items?: Array<{
    id: string;
    label: string;
    description?: string;
    value?: string;
  }>;
  points?: Array<{
    id: string;
    label: string;
    value: number;
  }>;
  options?: Array<{
    id: string;
    label: string;
    description?: string;
    isCorrect?: boolean;
  }>;
};
```

分支要求：

- `text`：`text` 必填，长度 `1..4000`。
- `metric`：`metrics` 长度 `1..4`；label `1..80`，value `1..80`。
- `list`、`comparison`：`items` 长度 `1..8`；description 最多 300。
- `bar_chart`：`points` 长度 `2..8`；value 必须是有限非负数。
- `quiz`：`options` 长度 `2..6`，且恰好一个 `isCorrect=true`；`text` 可作为解析。
  用户在本次页面会话中明确提交答案后才揭示对错与解析，选择 radio 本身不触发揭示。
- 所有标题最多 120，caption 最多 500。

`bar_chart` 首版只支持纵向柱状图，不接收坐标轴、颜色或任意图形配置。

### 6.2 GenerativeUiField

```ts
type GenerativeUiField = {
  type:
    | "text"
    | "textarea"
    | "number"
    | "date"
    | "select"
    | "multiselect"
    | "toggle";
  id: string;
  label: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  minSelections?: number;
  maxSelections?: number;
  options?: Array<{
    id: string;
    label: string;
    description?: string;
  }>;
};
```

字段约束：

- `text`：提交 string，长度默认 `0..500`。
- `textarea`：提交 string，长度默认 `0..4000`。
- `number`：提交有限 number；可选 `min`、`max`。
- `date`：提交 `YYYY-MM-DD` 且是有效日期。
- `select`：提交一个 option id。
- `multiselect`：提交 option id 数组，默认最少 0、最多选项数。
- `toggle`：提交 boolean。
- select 类型必须有 `2..10` 个 options。
- `required=true` 的空字符串、空数组和 `null` 均视为错误。
- placeholder 最多 200，description 最多 300。

### 6.3 GenerativeUiAction

```ts
type GenerativeUiAction = {
  kind: "send_prompt";
  id: string;
  label: string;
  prompt: string;
  style?: "primary" | "secondary";
};
```

约束：

- label 长度 `1..40`。
- prompt 长度 `1..4000`。
- 首版不提供 open link、外部请求或客户端脚本动作。
- `send_prompt` 在 Provider 和 UI 两侧都只在 `sendPhase === "idle"` 且当前会话
  没有 live Run 时可用。
- 点击后由现有 `sendMessage(prompt)` 创建一条可见用户消息。

## 7. 工具行为与结果

工具名：`render_ui`
工具版本：`1.0.0`
超时：`null`
副作用：`false`
幂等：`false`

工具描述必须明确：

```text
Render one declarative CraftingTable UI inside the assistant message.
mode=display requires blocks and may include actions;
mode=form requires fields, and form mode must omit blocks and actions.
Supported blocks: text, metric, list, comparison, bar_chart, quiz, tabs.
Use only the matching content property: text uses text;
metric uses metrics; list and comparison use items;
bar_chart uses points; quiz uses options; tabs uses views.
Use tabs when complete views should switch locally without a new model turn.
Each tabs view supports only text, metrics, items, or points;
put quiz blocks and their options outside tabs.
quiz requires exactly one option with isCorrect=true.
Use form mode only when the Agent must receive the submitted values.
Never return HTML, CSS, JavaScript, URLs, images, or arbitrary component names.
```

执行规则：

- 参数校验失败使用现有 `TOOL_INVALID_ARGUMENTS`，模型可修正后重试。
- `mode=display` 成功后立即返回 `{ status: "displayed" }`。
- `mode=form` 使用 `UiBroker.wait(registration, signal)` 阻塞到 submit、skip、取消
  或进程退出。`registration` 必须携带 `sessionId`、`runId`、`invocationId`、
  `providerCallId` 和已校验的 `GenerativeUiInput`。
- Run 取消时 Broker reject，使 ToolInvocation 进入现有 `cancelled` 终态。
- Run 结束时 Gateway 调用 `uiBroker.clearRun(runId)`。

表单 ToolResult：

```ts
type GenerativeUiToolResult =
  | {
      status: "displayed";
    }
  | {
      status: "submitted";
      fields: Array<{
        id: string;
        label: string;
        value: string;
      }>;
    }
  | {
      status: "skipped";
    };
```

提交结果先把字段值规范化为可读字符串再返回模型，例如：

- number 使用十进制字符串；
- toggle 使用“是”或“否”；
- select 使用服务端已知 option label；
- multiselect 使用 `、` 连接 option labels；
- date 使用原 `YYYY-MM-DD`。

### 7.1 提交内容的可见消息

`submitted` 结果不继续渲染“表单已提交”字段摘要。前端把同一份规范化结果投影成
一条标准用户消息气泡，例如：

```text
请根据以下条件继续处理：主题：本周进展；天数：3；渠道：邮件；关注主题：工作；发送总结：是。
```

该消息必须：

- 使用与普通用户消息一致的右对齐气泡、宽度和排版；
- 是会话中的顶层用户消息，不得嵌套在 `Agent 消息` 的 `<article>` 内；
- 只从已通过服务端校验的字段 label/value 生成，不接受模型额外提供消息正文；
- 保持在表单 ToolPart 在 assistant 内容流中的源位置，紧邻表单卡之后显示；
- 同一 Run 的后续 assistant 正文保留其原始模型 Step 位置，排在用户消息之后，
  作为新的 assistant 消息段显示，不把表单卡统一移动到正文开头或消息末尾；
- 刷新后从持久化 `render_ui` ToolResult 重建，不依赖页面内临时状态；
- 不新增数据库迁移、AgentEvent 或 MessagePart 类型。

`skipped` 使用同样规则投影为一条标准用户消息，例如“我暂时跳过“创建周报”表单。”。
它仍通过原有 ToolResult 让同一 Run 继续，不属于新 Run。

## 8. 表单提交 API

新增：

```http
POST /api/agent/ui/submit
Content-Type: application/json
```

请求：

```ts
type GenerativeUiSubmissionRequest = {
  sessionId: string;
  runId: string;
  invocationId: string;
  clientRequestId: string;
  action: "submit" | "skip";
  values?: Record<string, unknown>;
};
```

成功：

```json
{
  "data": {
    "invocationId": "tool-...",
    "status": "accepted"
  }
}
```

规则：

- `action=submit` 必须带 `values`。
- `action=skip` 不读取 `values`，但只有 `allowSkip=true` 时允许。
- 未知字段 id、缺失 required、类型错误、越界和非法 option id 都拒绝。
- 相同 `clientRequestId` 和相同请求体重试返回 accepted。
- 已提交后使用不同 `clientRequestId` 返回 `AGENT_UI_ALREADY_SUBMITTED`。
- 前端遇到 `AGENT_UI_ALREADY_SUBMITTED` 后把本次页面会话中的表单视为已接受并锁定
  控件；随后刷新 Session Detail 等待最终 ToolResult，不显示可重复提交或自动重试循环。
- 已提交条目保留到 Run 结束，以支持瞬时网络重试。
- Run 结束、Run 不匹配或 invocation 不存在时返回稳定错误。

错误码：

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 请求结构无效 |
| 400 | `AGENT_UI_INVALID_VALUES` | 表单值不符合原始字段约束 |
| 404 | `AGENT_UI_NOT_FOUND` | invocation 不存在、已过期或归属不匹配 |
| 409 | `AGENT_UI_ALREADY_SUBMITTED` | 不同请求重复提交 |
| 409 | `AGENT_RUN_NOT_ACTIVE` | Run 已停止、完成或被替换 |

## 9. UiBroker

等待项：

```ts
type PendingUi = {
  sessionId: string;
  runId: string;
  invocationId: string;
  providerCallId: string;
  input: GenerativeUiInput;
  state: "pending" | "resolved";
  lastClientRequestId?: string;
  lastFingerprint?: string;
  resolve: (result: GenerativeUiToolResult) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
};
```

行为：

- 主键始终为 `invocationId`。
- 只注册 `mode=form`。
- `wait()` 接收完整注册信息：

```ts
wait(
  registration: {
    sessionId: string;
    runId: string;
    invocationId: string;
    providerCallId: string;
    input: GenerativeUiInput;
  },
  signal: AbortSignal,
): Promise<GenerativeUiToolResult>;
```

- 先校验 session、run、invocation 三元归属。
- submit 和 skip 使用一次状态切换，禁止双 resolve。
- 表单值校验失败必须抛出明确的 `GenerativeUiValidationError`；Gateway 将它稳定映射
  为 `AGENT_UI_INVALID_VALUES`，不得依赖通用 Error 文本或 ZodError 形状。
- 请求指纹包含 action 和在规范化 schema 中重新排序后的 values，使用稳定 JSON 编码。
  相同键集合和值无论客户端对象属性顺序如何都生成相同指纹。
- Run abort 时移除监听并 reject。
- `clearRun()` 清理 pending 和 resolved 条目。
- Broker 不持久化；刷新恢复依赖 ToolInvocation。

## 10. Agent Core 与工具可见性

新增常量：

```ts
export const RENDER_UI_TOOL_NAME = "render_ui";
```

`render_ui` 与 `ask_question` 属于始终可见的交互内置工具：

- 无 Skills 时出现在完整工具列表中。
- 有 Skills 但未激活时，与 `loadSkill`、`ask_question` 一起可见。
- Skill 激活后，不受 `allowedTools` 白名单遮蔽。

Agent Core 继续负责：

- 创建 ToolInvocation。
- 发出 `tool-start`。
- 注入 `sessionId`、`runId`、`invocationId`、`providerCallId`。
- 保存 ToolResult。
- 表单返回后进入下一次 Model Step。

## 11. SSE、恢复与停止

不新增 AgentEvent。

展示模式顺序：

```text
step-start
tool-start(render_ui, display input)
tool-result({ status: "displayed" })
...
run-finish
```

表单模式顺序：

```text
step-start
tool-start(render_ui, form input)
... waiting ...
tool-result({ status: "submitted" | "skipped" })
step-start(next model step)
```

恢复规则：

- `mode=form` 且运行中：从 running ToolInvocation 重建可操作表单。
- `mode=form` 且已完成：从 ToolResult 回填只读表单控件，并在卡片后显示标准
  用户消息气泡，不显示卡片内提交摘要。
- ToolInvocation 为 failed/cancelled/interrupted：显示不可操作状态。
- `mode=display`：ToolInvocation 完成后一直显示卡片，直到所属消息不可见。
- Gateway 重启：沿用现有恢复逻辑把 Run 标为 interrupted，不恢复 pending Promise。

## 12. 前端模型、Effect 与 Store

### 12.1 Model

`agent-protocol` 导出：

- `generativeUiInputSchema`
- `generativeUiSubmissionRequestSchema`
- `generativeUiToolResultSchema`
- `parseGenerativeUiInput()`
- `parseGenerativeUiToolResult()`
- `normalizeGenerativeUiSubmission()`

`agentTransport` 新增：

```ts
submitAgentGenerativeUi(input: {
  gatewayBaseUrl: string;
  request: GenerativeUiSubmissionRequest;
  fetchImpl: AgentFetch;
}): Promise<{ invocationId: string; status: "accepted" }>
```

`AgentSessionClient` 暴露：

```ts
submitGenerativeUi(
  input: GenerativeUiSubmissionRequest
): Promise<Result<{ invocationId: string; status: "accepted" }>>;
```

### 12.2 Store

新增：

```ts
type UiSubmissionState = {
  phase: "submitting" | "accepted" | "error";
  clientRequestId: string;
  error?: AgentError;
};

uiSubmissionsByInvocationId: Record<string, UiSubmissionState>;
```

Effect 在失败重试时保留同一个 `clientRequestId`。

### 12.3 Provider

`AgentRunProvider` 新增动作：

```ts
submitGenerativeUi(input: Omit<
  GenerativeUiSubmissionRequest,
  "clientRequestId"
>): void;
sendPromptAction(prompt: string): void;
```

`sendPromptAction` 只在 `sendPhase=idle` 且没有 live Run 时调用现有
`sendMessage(prompt)`。Provider 必须在调用瞬间再次检查这两个条件，UI 禁用态只是
第一层防护。

## 13. React 渲染

新增路由条件：

```ts
part.type === "tool" && part.content.toolName === "render_ui"
```

组件结构：

```text
AgentGenerativeUiCard
  ├─ GenerativeUiHeader
  ├─ GenerativeUiBlockList        mode=display
  │    ├─ TextBlock
  │    ├─ MetricBlock
  │    ├─ ListBlock
  │    ├─ ComparisonBlock
  │    ├─ BarChartBlock
  │    └─ QuizBlock
  ├─ GenerativeUiActionList       mode=display
  └─ GenerativeUiForm             mode=form
```

文件边界：

- `src/components/agent/generativeUi/agentGenerativeUiCard.tsx`
- `src/components/agent/generativeUi/generativeUiBlocks.tsx`
- `src/components/agent/generativeUi/generativeUiForm.tsx`

渲染规则：

- 顶层和块标题使用紧凑字号，不把卡片当落地页 Hero。
- 卡片使用现有 `surface`、`border`、`brand`、`brandSoft`、`textPrimary` 等 Token。
- `AgentGenerativeUiCard` 只拥有 inline UI；submitted/skipped 的用户消息由
  `AgentMessageList` 在表单 ToolPart 边界处投影为顶层消息段，避免在 assistant
  `<article>` 中嵌套用户 `<article>`。
- 文本只使用 React 文本节点，不使用 `dangerouslySetInnerHTML`。
- `metric` 使用响应式网格，窄屏默认两列，桌面最多三列，不固定宽度。
- `bar_chart` 使用 CSS 柱形和可读 `aria-label`；无新图表依赖。
- `comparison` 使用无嵌套卡片的并列区块。
- `quiz` 使用原生 radio；只有用户点击“提交答案”后才显示对错和解析，仅选择选项不
  揭示答案。刷新后允许重新作答。
- `send_prompt` 按钮在当前 Run 活动时禁用。
- 柱状图只允许组件内部根据已校验的有限非负 `value` 计算宽度、位置、颜色 Token 和
  `aria-*` 文本。模型的任何字符串都不得进入 `style`、`className`、`href` 或其他
  可执行/可导航属性。
- 非法 schema 回退为 `AgentToolPart`，不抛异常破坏整条消息。

## 14. 表单 UI

字段组件：

- `text`：Input。
- `textarea`：Textarea。
- `number`：number Input。
- `date`：date Input。
- `select`：原生 select 或现有 Select 组件，优先原生以保持可访问性。
- `multiselect`：checkbox group，外层 `fieldset`。
- `toggle`：现有按钮式开关或原生 checkbox；必须有文字 label。

状态：

- `waiting`：可编辑。
- `submitting`：锁定控件。
- `accepted`：锁定控件并显示“正在发送消息…”，等待 ToolResult。
- `already_submitted`：收到 `AGENT_UI_ALREADY_SUBMITTED` 后锁定控件，刷新详情并以
  ToolInvocation 最终状态为准，不进入自动重试。
- `submitted`：表单控件保持只读，并在卡片后显示标准用户消息气泡；不显示字段摘要
  状态块。
- `skipped`：隐藏可编辑控件，并显示标准用户消息气泡。
- `failed`：显示 ToolError。
- `stale`：Run 或 invocation 不可用，禁止提交。
- `interrupted`：说明 Run 已中断。

可访问性：

- 每个 field 使用显式 label 和错误关联。
- multiselect 使用 `fieldset` + `legend`。
- 错误和提交状态使用 `aria-live="polite"`。
- 触摸目标至少 44px 高。
- 表单按钮在移动端允许换行。

## 15. 持久化

不新增数据库迁移。

依赖字段：

- `agent_tool_invocations.arguments_json`
- `agent_tool_invocations.result_json`
- `agent_tool_invocations.status`
- `agent_tool_invocations.result_is_error`
- `agent_tool_invocations.updated_at`

等待表单时：

- status=`running`
- arguments=`GenerativeUiInput`
- result 为空

完成后：

- display 或 form 成功时 status=`completed`
- result=`GenerativeUiToolResult`
- cancel 时 status=`cancelled`
- Gateway 重启恢复为 `interrupted`

表单提交后的用户消息不是新增的持久化消息行；它由已持久化 ToolResult 中的
`title`、字段顺序、label 和规范化 value 确定性重建。因此刷新后消息内容与顺序
稳定，也不需要修改数据库 schema 或新增 MessagePart 类型。

源顺序复用现有 MessagePart 与 ToolInvocation：每个模型 Step 的非空正文写入一个
现有 text MessagePart，位置为 `step_index + 1`；ToolInvocation 详情返回其所属
`stepIndex`。前端按 MessagePart 索引与 `stepIndex` 排序，重建
`assistant 正文 A -> ToolPart/表单 -> 用户消息 -> assistant 正文 B`。历史数据若
只有一个合并 text part，仍按兼容路径显示，但无法还原已经丢失的 Step 边界。

## 16. 安全

- 组件名、字段类型、action kind 全部是白名单。
- 模型不能声明 React 组件名、HTML tag、CSS class、inline style 或 URL。
- 不接受图片和外部资源。
- 所有字符串有长度上限，数组有数量上限。
- 前端先安全解析，Gateway 再执行同一套运行时校验。
- 服务端只使用原始 ToolInvocation 参数校验提交，不信任客户端标签。
- 错误消息不返回内部堆栈、Prompt 或完整提交值。
- `send_prompt` 生成为普通可见用户消息，模型不能伪造用户消息。

## 17. 测试

### 17.1 Protocol

- display 合法文档通过。
- form 合法文档通过。
- 顶层 union 不存在；生成 JSON Schema 不含 `anyOf`。
- display 带 fields、form 带 blocks 被拒绝。
- block kind 分支要求。
- field type 分支要求。
- 表单值规范化、必填、范围、option、多选和日期。
- `GenerativeUiValidationError` 稳定映射。
- 幂等请求指纹在规范化并排序后稳定。
- 模型 Schema 不使用 ZodDefault，默认字段不会因 Schema 转换变成 required。

### 17.2 Gateway

- `render_ui` display 立即产生 ToolResult。
- form 保持 running 并等待。
- submit 后同一 Run 继续。
- skip 后同一 Run 继续。
- submit 后显示标准用户消息气泡，不显示“表单已提交”字段摘要。
- skip 后显示标准用户消息气泡。
- 刷新后从 ToolResult 重建同一条用户消息，位于表单卡之后、同一 Run 后续
  assistant 正文之前，并保持 ToolPart 的原始源位置。
- 非法 values、归属不匹配、重复请求和 Run inactive。
- 取消和 clearRun。
- 展示动作不会被 Gateway 执行；客户端使用普通 chat API。

### 17.3 Agent Core

- `render_ui` 在无 Skill 时可见。
- 未激活 Skill 时与 `ask_question`、`loadSkill` 一起可见。
- Skill 激活后仍可见。
- ToolContext 注入 invocation 身份。
- 无超时和取消行为不回归。

### 17.4 Frontend

- ToolPart 路由到 Generative UI 卡。
- 六类 block 渲染。
- 非法 schema 回退 ToolPart。
- 七类 form field 渲染和校验。
- submit/skip/submitting/error/accepted/submitted/stale/interrupted。
- `send_prompt` 在 Run 活动中禁用，空闲时发送普通用户消息。
- quiz 对错显示。
- quiz 只有明确提交答案后才显示对错和解析。
- 图表样式只依赖已校验数字，不消费模型字符串作为 style/className/href。
- 390px 无横向滚动和遮挡。

### 17.5 E2E

- 输入“生成式UI卡片测试”，展示指标、比较和图表。
- 点击 `send_prompt` 后出现第二条用户消息并继续回复。
- 输入“生成式UI表单测试”，填写 text、number、select、toggle 后提交，同一 Run 返回结果。
- multiselect 和 skip。
- 刷新等待页面后继续提交。
- 停止等待表单，卡片变为 cancelled。
- 移动端截图断言。

## 18. 实施顺序

1. 在 `agent-protocol` 增加共享 Schema、解析与表单规范化。
2. 实现 `UiBroker` 和 Gateway submit API。
3. 注册 `render_ui` 内置工具并保持交互工具可见。
4. 接通前端 transport、model、effect、store 和 provider。
5. 实现 display block 渲染与 `send_prompt`。
6. 实现 form 渲染、提交和摘要。
7. 集成 Message List、run announcement 和恢复状态。
8. 扩展 fake provider、E2E、真实 MiMo 验证和完整门禁。

## 19. 验收标准

1. 模型可以生成可见的卡片、指标、比较、柱状图和测验。
2. UI 出现在 assistant 消息内，不跳转独立页面。
3. 展示模式不阻塞 Run；按钮只在会话空闲时发送普通用户消息。
4. 表单可以填写、提交或跳过，结果作为 ToolResult 回填同一 Run。
5. 刷新后等待表单可恢复，非法值不会进入模型上下文。
6. 停止、中断和 Gateway 重启后 UI 状态准确且不可误提交。
7. 未知或恶意 UI 不会执行 HTML、JavaScript、CSS 或外部资源。
8. MiMo 面对 `render_ui` 的模型 Schema 不含顶层 union，并能在真实环境生成合法参数。
9. 不新增数据库迁移，现有 ToolInvocation 足以恢复。
10. TypeScript、Go、Vitest、Playwright 和移动端布局门禁通过。
