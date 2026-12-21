# CraftingTable Generative UI 本地视图切换设计

**Status:** Implemented

**Date:** 2026-12-17

**Scope:** AG-18，为 `render_ui` display 文档增加受控本地状态交互

**Target:** `agent-protocol` 契约、Agent Chat Generative UI 渲染层、fake provider
与 E2E

**Research:**
[ChatGPT Generative UI 交互测绘 §3、§11](../../research/2026-12-17-chatgpt-generative-ui-interactions-report.md#3-七类交互语义)

## 1. 背景

AG-17 已经支持内联展示卡、指标、列表、比较、柱状图、测验、阻塞式表单和
`send_prompt`。其中除 quiz 外，display 文档是静态的；用户点击展示区按钮只有在
`send_prompt` 场景下才会创建用户消息并启动新 Agent Run。

ChatGPT 的交互测绘表明，本地 Tab、月份切换、筛选和视图导航不应被实现成“每次点击
都发消息”。AG-18 先实现一个最小但可组合的本地状态原语：`tabs` block。

## 2. 目标

1. 模型可以一次声明 2–8 个完整视图。
2. 用户点击视图按钮时只更新当前 Widget 的 React 状态。
3. 切换视图不创建用户消息、不调用 ModelPort、不新增 AgentEvent、不改变 Run。
4. 每个视图可包含文本、指标、列表和柱状图；数据全部来自原始 ToolCall 参数。
5. 当前选中视图只保存在组件内；刷新后按约定回到第一个视图。
6. Schema 继续是扁平 object，不引入 `anyOf`、`oneOf` 或 `ZodDefault`。
7. 无任意 HTML、CSS、JavaScript、URL、className、style、组件名或外部资源。

## 3. 非目标

- 不实现通用表达式语言、搜索、排序、派生计算或条件字段。
- 不实现滑块、文件、地图、媒体、Popover、Modal 或宿主动作。
- 不持久化 Widget 的临时选中视图。
- 不改变 `send_prompt`、form 提交、UiBroker 或 ToolResult 契约。
- 不新增数据库迁移、AgentEvent 或 MessagePart。

## 4. 契约

`GenerativeUiBlock["kind"]` 增加 `tabs`。顶层仍使用现有扁平 block candidate：

```ts
{
  kind: "tabs";
  id: string;
  title?: string;
  caption?: string;
  views: Array<{
    id: string;
    label: string;
    title?: string;
    text?: string;
    caption?: string;
    metrics?: Metric[];
    items?: ListItem[];
    points?: ChartPoint[];
  }>;
}
```

约束：

- `views` 长度为 `2..8`。
- view 的 `id` 在同一个 tabs block 内唯一。
- 每个 view 的 `label` 非空。
- 每个 view 至少包含 `text`、`metrics`、`items`、`points` 之一。
- `metrics` 为 `1..4`；`items` 为 `1..8`；`points` 为 `2..8`。
- 嵌套 metrics、items、points 的 id 分别在各自数组内唯一。
- 第一个 view 是刷新和初次渲染的默认视图。
- 非 tabs block 不允许出现 `views`。

## 5. 渲染行为

```text
render_ui(mode=display, block.kind=tabs)
  -> React tabs block
  -> activeViewId = views[0].id
  -> click/focus view
  -> activeViewId = selected view
  -> rerender metrics/list/chart
  -> no network request, message or Run
```

Tab 使用原生 button、`role=tablist`、`role=tab` 和 `role=tabpanel`：

- `aria-selected` 标记当前视图。
- `aria-controls` / `aria-labelledby` 连接 tab 与 panel。
- 左右方向键移动，Home/End 跳到首尾。
- 只有当前 tab 进入 Tab 顺序。

柱状图继续只使用已校验数字计算高度。模型字符串只作为文本显示，不进入
`style`、`className`、`href` 或 DOM 属性。

## 6. 生命周期

- 刷新：ToolInvocation 参数重建 tabs，默认选择第一个 view。
- Session 切换：组件卸载，临时选择丢弃。
- Run 进行中或已停止：本地 tabs 仍可切换，因为它没有服务端副作用。
- form 与 `send_prompt` 的安全状态保持不变。

## 7. 验收

1. 协议接受合法 tabs，拒绝过少视图、重复 view id、空 view 和非法数值约束。
2. 模型 Schema 不出现 `anyOf`、`oneOf` 或 required 默认字段。
3. 首次渲染显示第一个 view。
4. 点击第二个月份后指标、文本和图表在本地更新。
5. 切换前后用户消息数量不变，也不产生 `send_prompt`。
6. 键盘左右键可切换，ARIA 关系正确。
7. 390px 下无横向溢出，按钮可换行且文字不遮挡。
8. `render_ui` 的 fake provider、现有 form 和 ask_question 行为不回归。

## 8. 文件边界

- `packages/agent-protocol/src/generative-ui.ts`
- `packages/agent-protocol/src/generative-ui.test.ts`
- `packages/agent-core/src/context.test.ts`
- `apps/agent-gateway/src/tools/renderUi.ts`
- `apps/agent-gateway/src/tools/renderUi.test.ts`
- `src/components/agent/generativeUi/generativeUiBlocks.tsx`
- `tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx`
- `scripts/fakeAgentProvider.mjs`
- `tests/e2e/modules/agent/generative-ui.e2e.ts`
- 本设计与对应计划

不修改 Gateway Broker、form submit API、数据库或 Go 持久化实现。
