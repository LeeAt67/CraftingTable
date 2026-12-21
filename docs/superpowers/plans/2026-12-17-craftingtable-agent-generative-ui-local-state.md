# Generative UI 本地视图切换实施计划

**Goal:** 在不改变 Run、消息和 ToolResult 语义的前提下，为 `render_ui` display
文档增加受控 `tabs` 本地视图切换。

**Architecture:** `agent-protocol` 新增扁平 tabs block；React 使用白名单组件和
组件内 state 渲染；fake provider 提供可重复的月份切换数据；Playwright 证明切换
不会创建用户消息或新 Run。

**Status:** Completed

## 1. 契约测试

先扩展 `packages/agent-protocol/src/generative-ui.test.ts`：

- 合法 tabs block 可解析。
- 少于 2 个 view 被拒绝。
- 重复 view id 被拒绝。
- 没有可见内容的 view 被拒绝。
- tabs 之外的 block 不允许 `views`。
- 模型 Schema 仍无 union keyword。

运行：

```powershell
pnpm vitest run packages/agent-protocol/src/generative-ui.test.ts
```

预期先失败，因为 `tabs` 尚未实现。

## 2. Schema 与模型提示

实现：

- `tabViewSchema`
- `tabs` block kind
- `views` 白名单字段
- view 内容与嵌套 id 校验
- `render_ui` 工具描述加入 `tabs`

补充 Agent Core JSON Schema 断言，确认仍无 `anyOf`/`oneOf`。

## 3. React tabs block

先扩展 `tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx`：

- 首屏显示第一个 view。
- 点击第二个 view 后文本、指标和 chart 数字更新。
- ARIA tab 状态正确。
- 左右方向键切换。
- 390px 不溢出。

实现 `TabsBlock`：

- 白名单内渲染现有 metric/list/bar chart 内容。
- `useState` 保存 active view id。
- 不调用 `onPrompt` 或 form callback。
- 模型字符串按纯文本显示。

## 4. E2E 本地交互

扩展 `scripts/fakeAgentProvider.mjs`：

- 新 trigger：`生成式UI本地交互测试`。
- 返回两个月份的完整 view。

扩展 `tests/e2e/modules/agent/generative-ui.e2e.ts`：

- 启动 Run 并渲染 tabs。
- 记录用户消息数量。
- 点击第二个月份。
- 验证指标与图表改变。
- 验证用户消息数量不变。
- 验证第二轮模型没有被调用。

## 5. 验证

按影响范围运行：

```powershell
pnpm vitest run packages/agent-protocol/src/generative-ui.test.ts packages/agent-core/src/context.test.ts apps/agent-gateway/src/tools/renderUi.test.ts tests/e2e/unit/agent/agentGenerativeUiCard.test.tsx
pnpm typecheck
pnpm build:packages
pnpm test:e2e --grep "generative ui"
git diff --check
```

如果真实 MiMo 环境可用，再运行：

```powershell
pnpm test:agent:real
```

记录原始 tool call 中 `views`、`metrics`、`points` 是数组，不把未运行或失败的结果
写成通过。

## 6. 完成标准

- AG-18 需求状态从 `提案` 改为 `已实现`。
- 计划与反向索引同步。
- 所有相关门禁通过后才声明完成。
- 不提交、不推送、不合并，等待用户明确指令。

## 7. 实施结果

代码与测试已完成：

- `tabs` block 支持 `2..8` 个完整 view，可包含文本、指标、列表和柱状图。
- 点击或使用左右方向键、Home、End 只在组件内切换。
- 切换不创建用户消息、不调用 ModelPort、不改变 Run。
- 桌面和 390px 移动端布局通过。

验证结果：

| 命令 | 结果 |
| --- | --- |
| `pnpm vitest run` 相关 4 个文件 | 33 passed |
| `pnpm test` | 397 passed，2 skipped |
| `pnpm typecheck` | passed |
| `pnpm build:packages` | passed |
| `pnpm test:e2e --grep "generative ui"` | 14 passed |
| `pnpm test:e2e` | 66 passed，4 skipped |
| `pnpm test:agent:real` | 2 passed |
| `go build ./...` | passed |
| `go vet ./...` | passed |
| `pnpm test:go` | passed |
| `git diff --check` | passed |

真实 MiMo 原始 ToolCall 中的关键结构：

```json
{
  "blocks": [
    {
      "kind": "tabs",
      "views": [
        {
          "metrics": [{ "id": "may-income", "label": "5月收入" }],
          "points": [
            { "id": "may-chart", "label": "5月", "value": 0 },
            { "id": "june-chart", "label": "6月", "value": 0 }
          ]
        }
      ]
    }
  ]
}
```

`views`、`metrics`、`points` 都是原生 JSON 数组，不是 JSON 字符串。
