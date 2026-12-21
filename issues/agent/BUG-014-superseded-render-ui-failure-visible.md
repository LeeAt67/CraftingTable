# BUG-014 成功重试后仍显示被取代的 render_ui 失败卡

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P2 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实 MiMo 页面复现 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

MiMo 第一次生成 `render_ui` 表单时遗漏 `version`，工具调用失败；下一 Step
立即生成合法表单并成功展示。

## T — 期望（Task）

用户应看到最终成功的 Generative UI。已被后续合法 `render_ui` 调用取代的
参数校验失败不应作为醒目工具卡留在消息流中；内部失败仍应保留在持久化记录和
调试数据中。

## A — 复现（Action）

1. 打开
   `http://localhost:5173/#/agent/06c6e962-6a11-4b71-a976-e1782b8e22c7`。
2. 等待 MiMo 修正表单并完成 Run。
3. 查看表单卡前后的工具卡。

## R — 实际（Result）

成功表单上方仍显示“`render_ui` 执行失败”，用户无法判断它是否影响最终结果，
消息流也因此显得拥挤和不可信。

## 根因

当前路由逻辑逐条渲染所有 ToolPart，没有识别同一助手消息内后续成功
`render_ui` 已取代先前失败调用。

## 修复建议

1. 仅当同一 Run 中后面存在可解析且非失败的 `render_ui` 时，隐藏先前失败的
   `render_ui` ToolPart。
2. 不隐藏其他工具失败，不删除持久化数据。
3. 增加失败后成功的组件回归测试。

## 验证方式

```powershell
pnpm vitest run tests/e2e/unit/agent/agentMessageList.test.tsx
```

并重新打开真实会话，确认只保留成功表单。

验证结果：

- `agentMessageList.test.tsx`：14 passed，失败后成功重试只保留成功卡片。
- 完整 Playwright：Generative UI desktop/mobile 流程全部通过。

## 关联

- `src/components/agent/agentMessageList.tsx`
- `issues/agent/BUG-009-gateway-default-max-steps-too-low.md`
