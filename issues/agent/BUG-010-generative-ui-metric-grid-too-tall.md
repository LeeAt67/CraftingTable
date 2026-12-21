# BUG-010 Generative UI 指标块在移动端单列导致卡片过长

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 497×601 浏览器视口实测 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

`MetricBlock` 的指标容器在小屏使用 `grid-cols-1`，直到 `sm` 断点才变成两列。
Agent 消息区在 497px 视口中实际宽度约为 411px，因此三个指标连续纵向排列。

## T — 期望（Task）

移动端应保持两列紧凑指标布局，在 390px 以上不产生横向溢出，同时减少单个
Generative UI 卡片的纵向占用。桌面端仍应保持可读的信息密度。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/a247df51-176d-47e7-ad11-bf06bdaf9f2a`。
2. 将视口设置为 `497×601`。
3. 滚动到标题为“今日概览（示例）”的 Generative UI 卡片。
4. 检查卡片、指标网格和输入区占用。

## R — 实际（Result）

Playwright 实测：

```text
card.height = 932
metric grid height = 220
gridTemplateColumns = 411px
viewport = 497x601
```

三个指标各占一整行，卡片超过一个完整视口高度，用户必须滚动较长时间才能看到
列表、比较和图表块。

## 根因

`src/components/agent/generativeUi/generativeUiBlocks.tsx` 的 `MetricBlock`
使用 `grid-cols-1 sm:grid-cols-2`，而 Agent 消息容器在小屏的最大可用宽度不足以
触发 `sm` 断点。指标项的内边距和纵向间距又进一步放大了高度。

## 修复建议

1. 小屏默认使用 `grid-cols-2`。
2. 适度压缩指标项内边距，保留 44px 可点击区域要求之外的纯展示密度。
3. 更新组件测试，断言指标容器使用两列紧凑布局。
4. 在 390px 与 497px E2E 中确认没有横向溢出。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx
pnpm test:e2e --grep "generative ui"
```

并重新测量 497px 视口中的卡片高度，应明显低于修复前。

验证结果：

- Generative UI 卡片测试：指标容器固定以 `grid-cols-2` 起始，8 tests 通过。
- 完整 Playwright：desktop/mobile 均通过，390px 页面无横向溢出。

## 关联

- 设计：
  `docs/superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md`
- 组件：
  `src/components/agent/generativeUi/generativeUiBlocks.tsx`
