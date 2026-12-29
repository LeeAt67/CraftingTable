# CraftingTable Agent Harness 评测实施计划（AG-22 v1）

日期：2026-12-23
状态：已交付
关联设计：[Agent Harness 评测设计](../specs/2026-12-23-craftingtable-agent-harness-eval-design.md)

## 任务 1：抽取可复用的交互模块

- 新增 `packages/agent-interaction`，承载 `askQuestionInputSchema`、`QuestionBroker`、`UiBroker`、`createAskQuestionTool`、`createRenderUiTool`。
- `apps/agent-gateway/src/questions/*`、`ui/broker.ts`、`tools/askQuestion.ts`、`tools/renderUi.ts` 保留 re-export shim。
- 更新根 tsconfig、vitest alias、gateway 依赖；跑现有 Gateway 测试确认行为不变。

## 任务 2：搭建 `packages/agent-eval` 与数据集

- 先写失败测试：`agent-harness-v1` 35 条、分组 6/5/7/6/5/6、唯一 ID、regression/holdout 均有、哈希稳定。
- 实现类型、数据集校验与 35 条 case。
- 暴露 `@craftingtable/agent-eval` 包与根 `test:agent:eval` 脚本。

## 任务 3：实现 Runner 与内存环境

- 先写失败测试：用测试 ModelPort 驱动无工具回答、工具循环、ask_question 自动回答、render_ui 提交、取消、429 重试、原始参数记录。
- 实现 Today fixture 工具、Skill、`EvalRunStore`、交互自动响应、FaultInjectingModelPort、真实模型配置。
- 默认真实模型运行；环境缺失退出 2，不静默跳过。

## 任务 4：实现评分器与门禁

- 先写失败测试：终态、错误码、工具必需/禁止/顺序、Step/Tool 上限、最终文本、原始参数类型、交互结果、无重复副作用、Judge 结果。
- 实现 `passed` / `failed` / `run_error` / `unscored` / `skipped` 口径与 hard/trend 分类。
- 实现重复运行聚合：`mean_success`、`pass@N`、`pass^N`、翻转。

## 任务 5：实现 Judge、报告、脱敏、CLI 与比较

- 先写失败测试：MiMo Judge 请求与解析、JSONL/ summary/ report 输出、凭据与 PII 脱敏、baseline/candidate 比较。
- 实现 Judge、报告、脱敏、参数解析、`test:agent:eval`、`test:agent:eval:compare`。

## 任务 6：真实模型 smoke 与完整门禁

- 更新 requirements 与反向索引。
- 运行相关 Vitest、`pnpm typecheck`、`pnpm build:packages`、`pnpm test:gateway`、`go build ./...`、`go vet ./...`、`pnpm test:go`、`pnpm test:agent:real`。
- 用真实模型运行 `--dry-run` 和至少一组 smoke case，记录原始 ToolCall 证据；全量 35 条留给每日 12:00 任务，不把未运行写成通过。
- 检查 `git diff --check`，报告未闭环项。
