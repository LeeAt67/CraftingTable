# BUG-004 KaTeX MathML 撑出页面外层滚动条

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-11 |
| 发现方式 | 浏览器页面复现 |
| 影响版本 | `89919c6` 及之后的 Markdown/KaTeX 渲染 |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景

Agent 回复使用 `AgentMarkdown` 渲染 Markdown 与 KaTeX。KaTeX 同时输出可见的
`.katex-html` 和供辅助技术读取的 `.katex-mathml`；后者由 KaTeX 样式设置为绝对定位，
并通过裁剪隐藏。

当前 `.agent-markdown` 没有建立定位上下文，因此 `.katex-mathml` 会以页面初始包含块
作为定位基准，而不是留在各自的消息内容区域内。

## T — 期望

页面根元素不应产生纵向滚动。Agent 会话内容只应在
`[aria-label="会话消息"]` 自身的滚动容器中滚动，页面外层不得出现第二个滚动条。

## A — 复现

1. 打开 `http://127.0.0.1:4174/#/agent/46ccd0fc-6e68-4cc2-bfd1-9fe773574791`。
2. 在真实模型会话中发送包含行内公式的 Markdown 请求。
3. 等待包含 KaTeX 公式的回复完成。
4. 将鼠标移到页面最右侧并滚动滚轮。

## R — 实际

页面出现外层纵向滚动条，并可滚动到消息区和输入框下方的空白区域。Playwright 在
1440×900 视口测得：

```text
documentElement.clientHeight = 900
documentElement.scrollHeight = 1584
body.clientHeight = 900
body.scrollHeight = 900
```

运行时隐藏 `.katex-mathml` 后，`documentElement.scrollHeight` 立即恢复为 `900`。

## 根因

`src/styles/agentMarkdown.css` 的 `.agent-markdown` 没有 `position: relative`。
KaTeX 自带的 `.katex-mathml` 是绝对定位元素，在没有近层定位祖先时，其隐藏 MathML
内容的静态位置和溢出被计入根滚动区域。

## 修复建议

给 `.agent-markdown` 建立定位上下文，使 `.katex-mathml` 锚定在各自 Markdown 内容
容器内。只改 `src/styles/agentMarkdown.css`，不隐藏 MathML，保留辅助技术可读内容。

## 修复记录

在 `.agent-markdown` 增加 `position: relative`。修复后同一会话实测：

```text
documentElement.clientHeight = 900
documentElement.scrollHeight = 900
window.scrollY = 0
```

消息容器仍保持独立滚动：

```text
[aria-label="会话消息"].clientHeight = 688
[aria-label="会话消息"].scrollHeight = 1918
```

## 验证方式

Playwright 渲染包含 KaTeX 的 Agent 回复后断言：

```text
documentElement.scrollHeight <= documentElement.clientHeight
```

同时确认 `.katex-display` 仍可见，页面没有横向溢出，并运行：

```text
pnpm typecheck
pnpm test
pnpm exec playwright test tests/e2e/modules/agent/markdown.e2e.ts --project=desktop
```

验证结果：

```text
pnpm typecheck: passed
pnpm test: 52 files, 291 tests passed
markdown.e2e.ts --project=desktop: 4 passed, 1 skipped
```

## 关联

- Markdown/KaTeX 合并提交：`89919c6`
- 修复提交：`d55f741`
- 样式：`src/styles/agentMarkdown.css`
- 组件：`src/components/agent/agentMarkdown.tsx`
- 回归测试：`tests/e2e/modules/agent/markdown.e2e.ts`
