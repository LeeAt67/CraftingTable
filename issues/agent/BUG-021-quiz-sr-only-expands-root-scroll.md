# BUG-021 Quiz 的 sr-only legend 撑出页面外层滚动条

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-18 |
| 发现方式 | 浏览器页面实测 + DOM 测量 |
| 影响版本 | `64f385c` + 当前 AG-17/AG-18 未提交改动 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

`render_ui` 的 `quiz` block 在
`src/components/agent/generativeUi/generativeUiBlocks.tsx` 中渲染。为了让单选组
有无障碍名称，`fieldset` 内放置了 `<legend class="sr-only">选择答案</legend>`。

消息正文位于 `[aria-label="会话消息"]` 自己的滚动容器中，应用 Shell 使用
`h-screen overflow-hidden`，正常情况下根文档不应产生纵向滚动。

## T — 期望（Task）

1. 页面根文档高度始终等于浏览器视口高度。
2. 长消息只滚动 `[aria-label="会话消息"]`，不出现外层滚动条。
3. `sr-only` legend 对辅助技术仍可见，不通过删除无障碍名称规避问题。

## A — 复现（Action）

1. 打开
   `http://127.0.0.1:5174/#/agent/5b0d308a-57ba-4dc5-9f4b-f9ec63a6de15`。
2. 在 583×600 视口查看包含 `tabs`、`quiz` 和长表单的 Agent 消息。
3. 滚动到消息底部，再将鼠标移到页面最右侧继续滚动。

## R — 实际（Result）

页面出现外层纵向滚动条，可滚到输入框下方的空白区域。浏览器实测：

```text
window.innerWidth = 583
window.innerHeight = 600
documentElement.clientHeight = 600
documentElement.clientWidth = 577
documentElement.scrollHeight = 1489
body.clientHeight = 600
body.scrollHeight = 600
```

根文档中位置最靠下的元素是：

```text
tag = legend
class = sr-only
text = 选择答案
top = 1488
bottom = 1489
position = absolute
```

## 根因

Tailwind 的 `sr-only` 使用 `position: absolute`。quiz 的 `fieldset` 没有建立定位
上下文，legend 的静态位置逃出了消息滚动容器并计入根文档滚动高度。该问题与
`BUG-004` 的 KaTeX MathML 症状相同，但触发元素和根因不同。

## 修复建议

在 quiz 的 `fieldset` 上建立定位上下文（`relative`），让绝对定位的 `sr-only`
legend 留在字段组和消息滚动容器内部。保留 legend，不使用 `display:none`。

## 修复记录

在 `src/components/agent/generativeUi/generativeUiBlocks.tsx` 的 quiz `fieldset`
增加 `relative`。修复后同一页面实测：

```text
window.innerWidth = 583
window.innerHeight = 600
documentElement.clientHeight = 600
documentElement.scrollHeight = 600
documentElement.scrollWidth = 583
window.scrollY = 0
```

quiz legend 仍存在，辅助名称未删除。

## 验证方式

在包含 quiz 的 Playwright 流程中兜底断言：

```text
documentElement.scrollHeight <= documentElement.clientHeight
```

并确认 legend 仍存在于可访问树，`tabs`、quiz 和表单交互不回归。

验证结果：

```text
Playwright keeps quiz sr-only content inside the message scroller:
desktop 1 passed, mobile 1 passed

generative-ui.e2e.ts:
16 passed
```

## 关联

- 同类历史问题：`issues/agent/BUG-004-root-scrollbar-from-katex-mathml.md`
- 组件：`src/components/agent/generativeUi/generativeUiBlocks.tsx`
- 回归用例：`tests/e2e/modules/agent/generative-ui.e2e.ts`
