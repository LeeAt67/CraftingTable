# BUG-009 Gateway 默认 maxSteps 截断正常交互工具链

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P1 |
| 模块 | Agent |
| 发现日期 | 2026-12-17 |
| 发现方式 | 真实 MiMo 页面复现与会话详情核对 |
| 影响版本 | `64f385c` |
| 当前分支 | `feat/ask-question-tool` |

## S — 背景（Situation）

Agent Gateway 将 `CRAFTINGTABLE_AGENT_MAX_MODEL_STEPS` 未配置时的默认值设为 4，
但 Agent Core 自身的默认策略是 8。真实 MiMo 在一个正常的 Generative UI 示例
请求中依次执行：

1. `render_ui` display；
2. `render_ui` form 并等待用户提交；
3. `loadSkill(today)`；
4. 并行执行 `today_summary` 与 `today_search`；
5. 生成最终中文回答。

第 4 个模型 Step 返回工具调用后，循环立即判定耗尽预算，没有机会执行第 5 步。

## T — 期望（Task）

未显式配置步数上限时，Gateway 应与 Agent Core 的默认策略一致，为正常的多工具
流程预留生成最终回答的模型 Step。预算耗尽仍应作为保护机制保留。

## A — 复现（Action）

1. 启动 API、Gateway 与 Web，且 `.env.local` 不设置
   `CRAFTINGTABLE_AGENT_MAX_MODEL_STEPS`。
2. 打开
   `http://localhost:5173/#/agent/a247df51-176d-47e7-ad11-bf06bdaf9f2a`。
3. 发送“你可以有什么 generative ui 给我举例子”。
4. 等待 display 卡和 form 卡出现。
5. 在 form 中提交日期 `2026-12-04`、时区 `Asia/Shanghai`，并查询任务。
6. 等待 Run 结束。

## R — 实际（Result）

Run `318de518-4a84-42f2-870d-37cf2fdbdfb9` 在完成两个 `render_ui`、一个
`loadSkill`、`today_summary` 和 `today_search` 后失败。会话详情记录：

```text
code: RUNTIME_MAX_STEPS
message: Run exceeded maxSteps=4
stepIndex: 3
finishReason: tool-calls
```

页面因此没有生成最终回答，并出现失败横幅和重试入口。

## 根因

`apps/agent-gateway/src/config.ts` 在环境变量缺省时把 `maxSteps` 设为 4；
`.env.example` 也固定为 4。`packages/agent-core/src/policies.ts` 的
`DEFAULT_AGENT_POLICIES.maxSteps` 却是 8。Gateway 的覆盖值使正常的
“工具调用后再总结”流程少一步。

## 修复建议

1. 将 Gateway 未配置时的默认值改为 8，与 Core 对齐。
2. 同步更新 `.env.example` 的默认示例。
3. 增加配置测试，锁定未设置环境变量时 `maxSteps === 8`。

## 验证方式

```powershell
pnpm vitest run apps/agent-gateway/src/config.test.ts
pnpm test:agent:real
```

并在真实页面重跑上述请求，确认 Run 能执行最终模型 Step。

验证结果：

- Gateway 配置测试：未设置环境变量时 `maxSteps === 8`。
- Agent Core 与 Gateway 配置相关测试：14 passed。
- `pnpm test:agent:real`：2/2 passed。
- 真实 MiMo 会话 `e931d926-527d-4c2b-b6c8-d9993028c93d` 已完成表单提交和最终回复。

## 关联

- Generative UI 设计：
  `docs/superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md`
- Generative UI 计划：
  `docs/superpowers/plans/2026-12-16-craftingtable-agent-generative-ui.md`
- 会话：`a247df51-176d-47e7-ad11-bf06bdaf9f2a`
- Run：`318de518-4a84-42f2-870d-37cf2fdbdfb9`
