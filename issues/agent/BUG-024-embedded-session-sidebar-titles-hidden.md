# BUG-024 窄屏工作台侧边栏的最近会话只显示图标

| 项目 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | `agent` |
| 发现日期 | 2026-12-21 |
| 发现方式 | 页面真实复现 |
| 当前分支 | `docs/knowledge-base-requirement` |
| 修复提交 | 待提交 |

## S — 背景（Situation）

`WorkspaceSidebar` 在 `/agent` 路由下嵌入 `AgentSidebar` 作为最近会话列表。
`AgentSidebar` 同时支持独立侧栏和嵌入式侧栏，但标题与时间的显示类使用了
`min-[768px]` 视口断点。

当视口窄于 768px 时，`WorkspaceSidebar` 会作为固定抽屉打开，实际宽度为
280px；但 `AgentSidebar` 仍按窄屏独立图标栏处理，隐藏会话标题和时间，并将
每一行居中。

## T — 期望（Task）

1. 嵌入工作台侧边栏时，无论视口宽度是多少，最近会话行都显示图标、标题和
   更新时间，并左对齐。
2. 独立 `AgentSidebar` 的窄屏图标栏行为保持不变。
3. 390px 与 439px 宽度下打开工作台侧边栏时，最近会话标题不再空白。

## A — 复现（Action）

1. 打开 `http://127.0.0.1:5175/#/agent/570592c5-408a-4253-832b-0f5c294b9c7f`。
2. 将视口宽度设为 390px 或 439px。
3. 点击顶栏按钮打开工作台侧边栏。
4. 查看“最近会话”列表。

页面证据：439x600 视口中，会话行只有 `MessageSquare` 图标，标题与时间不可见。

## R — 实际（Result）

最近会话列表显示为多个居中的气泡图标行，没有标题和更新时间。
该问题与当前会话数据和 Agent 运行状态无关，只随视口断点复现。

## 根因

`src/components/agent/agentSidebar.tsx` 将嵌入式状态与独立侧栏共用
`hidden min-[768px]:block` 和 `justify-center min-[768px]:justify-start`。
响应式显示条件绑定整个视口，而不是组件所在的容器宽度，也不区分
`embedded` 场景。

## 修复建议

当 `embedded` 为真时始终显示会话标题和时间并保持左对齐；仅在独立侧栏且
视口窄于 768px 时隐藏文字并居中图标。

## 验证方式

- 新增 `AgentSidebar` 单元测试，覆盖嵌入模式在窄屏样式下仍显示会话标题
  和时间，以及独立模式保留窄屏图标栏行为。
- 在 390px 与 439px 浏览器视口打开工作台侧边栏，确认最近会话行显示
  标题、时间和图标。
- 运行相关 Vitest、`pnpm typecheck`、`pnpm test` 与 `pnpm test:e2e`。

## 关联

- `src/components/shell/workspaceSidebar.tsx`
- `src/components/agent/agentSidebar.tsx`

## 修复记录

- `AgentSidebar` 在 `embedded` 模式下固定使用 `h-8 justify-start`，会话标题和
  时间不再带视口断点隐藏类；独立侧栏继续在窄屏只显示图标，并在
  `768px` 以上显示标题、时间。
- 新增 `tests/e2e/unit/agent/agentSidebar.test.tsx`，覆盖嵌入模式始终显示
  标题和时间、独立模式保留图标栏。
- `tests/e2e/modules/agent/responsive.e2e.ts` 增加 390/768/1024/1440px
  回归断言，确认最近会话标题与时间可见且无横向溢出。
- 浏览器实测：439x600 下侧栏宽 280px，四条会话标题 `display: block`、
  标题宽度约 193px、时间宽度约 25px。
- 门禁结果：`pnpm vitest run tests/e2e/unit/agent/agentSidebar.test.tsx`
  2 passed；`pnpm test` 363 passed / 1 skipped；`pnpm typecheck` 通过；
  `pnpm test:e2e` 52 passed / 4 skipped；`git diff --check` 通过。
- 修复提交：待用户确认后提交。
