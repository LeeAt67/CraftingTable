# BUG-020 Generative UI 柱状图柱子高度为 0

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 页面实测 |
| 影响版本 | `64f385c` + 当前 AG-17 未提交改动 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

`render_ui` 的 `bar_chart` block 由
`src/components/agent/generativeUi/generativeUiBlocks.tsx` 渲染。柱子高度由
组件根据已校验的 `value` 计算，并作为百分比写入柱子的内联 `height`。

真实 MiMo 返回的 `display` 模式结果已通过 Schema 校验，三项指标和柱状图分类、
数值均在页面可见。

## T — 期望（Task）

1. 每个正数数据点都应显示按比例计算且肉眼可见的柱子。
2. 最大数据点的柱子不能与数值、分类标签重叠。
3. 柱状图在 390px 宽度内保持完整，不产生横向溢出。
4. 柱高只能由组件根据已校验数字计算，不能把模型字符串写入 `style`。

## A — 复现（Action）

1. 打开 `http://localhost:5173/#/agent/aafe4c20-952d-446b-b113-d0f39620d928`。
2. 查看助手的“本月收入概览”卡片。
3. 定位“收入构成柱状图”区域。

## R — 实际（Result）

页面能看到 `58400`、`35600`、`21460`、`13100` 及对应分类，但四条柱子均不可见。

页面 DOM 与布局尺寸实测：

```json
{
  "inner": { "height": "160px" },
  "column": { "height": "48.5px" },
  "bar": { "width": "48px", "height": "0px" }
}
```

DOM 中最大柱子的样式为 `height: 100%`，但其父级栏目高度由内容自动撑开，
百分比高度无法解析，最终计算为 `0px`。

## 根因

柱子的 `height` 使用百分比，而父级 `.flex.flex-col` 没有确定高度。浏览器在
自动高度的纵向 flex 容器中把该百分比高度解析为 `0px`。

## 修复建议

在 `generativeUiBlocks.tsx` 中把比例换算为确定像素高度，并为数值、柱子和分类
预留固定高度。最大柱高必须小于外层图表可用高度，避免文本与柱子重叠。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx
pnpm typecheck
```

回归用例必须断言柱子内联高度是确定像素值，并在浏览器中确认四条柱子可见且
390px 宽度无横向溢出。

验证结果：

- `agentGenerativeUiCard.test.tsx`：8 passed。
- `pnpm test`：390 passed，2 skipped。
- `pnpm typecheck`：通过。
- `generative-ui.e2e.ts`（desktop + mobile）：12 passed。
- 页面刷新后柱高为 `96px`、`59px`、`35px`、`22px`，GenUI 卡片数量为 1。
- `390x700` 视口下 `documentOverflow=0`、`chartOverflow=0`，四条柱均可见。

## 关联

- AG-17 Generative UI
- `src/components/agent/generativeUi/generativeUiBlocks.tsx`
- `tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx`
- `tests/e2e/modules/agent/generative-ui.e2e.ts`
- 当前改动未提交
