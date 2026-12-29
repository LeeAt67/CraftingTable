# CraftingTable Agent Skills 与 ReAct 工具循环实施计划

日期：2026-12-04
设计：`docs/superpowers/specs/2026-12-04-craftingtable-agent-skills-react-design.md`
状态：已冻结。对应设计已被 `2026-12-04-craftingtable-agent-sdk-design.md` 取代，本计划不再继续执行。

## 1. 文档与边界

- [x] 登记 AG-10，并把 AG-02 更新为已实现。
- [x] 明确只借鉴外部参考实现的 Skill 快照、版本和审计语义。
- [x] 明确首版不接 Market、MCP、Subagent 和远程 Skill。

## 2. 后端 Skill Runtime

- [x] 先写失败集成测试：首轮只有 `skill_load`，加载后只暴露该 Skill 的工具。
- [x] 实现 Skill Definition、静态 Registry 和 `skill_load` Tool。
- [x] Coordinator 在 Run 内维护已加载 Skill 与工具白名单。
- [x] 增加未知 Skill、未暴露工具和跨 Run 隔离测试。
- [x] 将 `today` Skill 接入 composition root。

## 3. 工具调用审计与 API

- [x] 先写失败测试：执行工具后 Session Detail 返回调用参数、结果和状态。
- [x] 增加领域 `ToolInvocation`，从 Step 和 Invocation 联合读取。
- [x] 在 SSE 中增加工具开始与结果事件。
- [x] 确认工具错误、截断和中断状态可从历史恢复。

## 4. 前端展示

- [x] 先写失败 Store 测试：按 `id` 合并同一工具调用的 running 和 completed 状态。
- [x] 扩展 Agent 契约、Schema、Reducer、Materializer 和 Effect。
- [x] 增加折叠工具卡片，展示名称、状态、参数摘要和错误。
- [x] 验证刷新恢复和实时流都能显示工具历史。

## 5. 验证

- [x] `go test ./server/internal/agent/...`
- [x] `go test ./server/... ./tests/e2e/integration/...`
- [x] `go build ./...`
- [x] `go vet ./...`
- [x] `pnpm typecheck`
- [x] `pnpm test`
- [x] `pnpm build`
- [x] UI 涉及工具卡片时运行相关组件测试。
