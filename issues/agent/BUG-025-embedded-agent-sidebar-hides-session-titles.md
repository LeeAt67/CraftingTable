# BUG-025 宽侧栏中的最近会话只显示图标

## 元信息

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-18 |
| 发现方式 | 页面复现 |
| 影响版本 | `d2c331a` |
| 当前分支 | `feat/ask-question-tool` |

> 合并说明：本记录与主线 [BUG-024](./BUG-024-embedded-session-sidebar-titles-hidden.md) 指向同一缺陷。本文件保留分支侧修复提交 `9b7b57f` 的追溯信息，当前以 BUG-024 作为统一入口。

## S — 背景

Agent 路由使用 `WorkspaceSidebar` 的统一宽侧栏。侧栏在 `/agent` 路径下把
`AgentSidebar` 以 `embedded` 模式挂到宽 263px 的中部区域。

`AgentSidebar` 的会话链接同时复用了独立窄导航栏的响应式规则：

- `src/components/agent/agentSidebar.tsx:93` 在视口小于 768px 时使用
  `justify-center`。
- 标题和时间在 `src/components/agent/agentSidebar.tsx:104-108` 使用
  `hidden ... min-[768px]:block`。

这些规则依据全局视口宽度，而不是组件实际所在容器的宽度。

## T — 期望

按照工作台设计
`docs/superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md`
的“视觉基线 / 布局”：

- 窄屏时主导航变成抽屉。
- 抽屉仍使用约 280px 的宽侧栏。
- Agent 路由在宽侧栏中展示完整会话列表。

因此抽屉打开后，每条会话应显示图标、标题和时间，不应退化成只有图标的窄栏。

## A — 复现

1. 打开 `http://127.0.0.1:5174/#/agent/5b0d308a-57ba-4dc5-9f4b-f9ec63a6de15`。
2. 将浏览器视口设为 519×721。
3. 打开左侧主导航抽屉。
4. 查看“最近会话”列表。

## R — 实际

会话列表只剩垂直排列的消息图标，标题和时间全部不可见，会话项看起来像大块空白。

页面实测几何：

```json
{
  "viewport": { "width": 519, "height": 721 },
  "nav": { "width": 263, "height": 467 },
  "link": {
    "width": 263,
    "height": 40,
    "justifyContent": "center",
    "titleDisplay": "none",
    "titleWidth": 0,
    "timeDisplay": "none"
  }
}
```

无障碍树仍能读到完整 `aria-label`，说明会话数据存在，问题只在可见布局。

## 根因

`AgentSidebar` 没有区分“独立窄导航栏”和“宽侧栏内嵌区域”。`embedded`
只调整了外容器，却继续用 `min-[768px]` 响应式类控制会话项和标题显示。

在 519px 视口下，父侧栏虽然已经占据 263px，但会话项仍进入移动端分支，因此
标题和时间被隐藏，图标被居中。

## 修复建议

在 `src/components/agent/agentSidebar.tsx` 中按 `embedded` 明确选择布局：

- `embedded` 始终使用左对齐会话行，并始终显示标题和时间。
- 非 `embedded` 时保留现有窄导航栏与宽屏之间的响应式切换。

不修改全局断点或工作台侧栏宽度。

## 验证方式

- 新增 Playwright 用例：519px 视口打开 Agent 抽屉后，最近会话标题可见。
- 同一用例检查标题和时间均位于视口内，且会话链接仍可导航。
- 运行 `pnpm typecheck`。
- 运行相关 Vitest 与 `pnpm test:e2e`。

回归用例：

- `tests/e2e/modules/agent/responsive.e2e.ts`
- `Agent mobile drawer keeps session titles and timestamps visible`

修复提交：

- `9b7b57f fix(agent): show session titles in embedded sidebar`。

验证结果：

- `pnpm typecheck`：通过。
- `pnpm test`：`399 passed / 2 skipped`。
- `pnpm test:e2e`：`70 passed / 4 skipped`。
- 页面 519px 视口实测：会话链接宽 263px，标题和时间均为可见块，链接内容左对齐。

## 关联

- 设计：`docs/superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md`
- 代码：`src/components/shell/workspaceSidebar.tsx`
- 代码：`src/components/agent/agentSidebar.tsx`
- 发现提交：`d2c331a`
