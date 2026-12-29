# CraftingTable Agent Harness 评测设计（AG-20 v1）

日期：2026-12-23
状态：已实现
关联需求：AG-20
调研依据：[Agent Harness 评测调研](../../research/2026-12-23-craftingtable-agent-harness-evaluation-research.md)

## 1. 目标与边界

首版目标是交付一个可重复、可比较、可回归的 Harness 评测工具，直接回答：

- 同一批真实模型任务上，当前 Harness 修改前后成功率和稳定性有没有变化；
- 失败属于工具 Schema、上下文、Skill、循环预算、交互、故障恢复还是最终回答质量；
- 每次运行花了多少 Step、Tool Call、Token 和时间；
- 哪些失败可以阻断合并，哪些只进入趋势报告。

首版已确认的决定：

- 独立 `packages/agent-eval` CLI，不等 AG-07 平台统一承载；
- 直接使用真实模型作为被测对象，不建设 Scripted/Fake Model 评测层；
- 首版 `agent-harness-v1` 固定 35 条回归，暂不包含知识库 RAG；
- LLM Judge 使用 MiMo 模型，独立调用、固定 Rubric，并接收用户请求与最小必要的工具结果作为事实上下文；
- 原始轨迹只写本地被 gitignore 的 `artifacts/agent-eval/<runId>/`，写入前脱敏，仓库只提交数据集和脱敏后的汇总报告；
- 每天 12:00（本地时间）跑全量，关键改动前后可手动补跑。

首版不做：

- 不新增数据库迁移，不把评测结果表塞进生产 SQLite；
- 不改 `AgentEvent`、`MessagePart`、`ask_question` 或既有工作台行为；
- 不做 Web 评测工作台、不接 AG-07 持久化平台、不做在线 Trace 回流；
- 不把知识库 RAG 指标混入通用 Harness 通过率；
- 不自动修改 Prompt/Skill/工具代码，候选优化在后续阶段半自动化。

### 1.1 覆盖范围说明

v1 Runner 在 Agent Core + 工具 + Skill + 交互 Broker 层运行真实模型，能覆盖 Schema、循环预算、Ask/UI、故障注入和最终回答质量。

HTTP SSE 的 `Last-Event-ID` 重连和浏览器刷新恢复仍由现有 Gateway 测试和 Playwright E2E 覆盖；v1 的恢复组在核心事件与状态层验证等待取消、重复提交、冲突、旧 Run、Step 终态和终态事件一次性。后续如确实需要在评测入口中跑 HTTP/浏览器链路，再增加 gateway adapter，不把未接入的链路写成已覆盖。

## 2. 架构

```text
agent-harness-v1 数据集（35 条）
  -> agent-eval Runner
       真实 ModelPort + 故障包装
       ToolRegistry + 内存 Today fixture
       QuestionBroker / UiBroker + ask_question / render_ui
       createAgentCore + EvalRunStore
  -> Trace / 最终状态 / usage / 交互响应
  -> 确定性 Scorer + 可选 MiMo Judge
  -> summary.json / report.md / traces.jsonl
```

为了复用生产交互实现而不是复制一份 schema 和 broker，首版把以下网关模块抽取为内部 workspace 包 `packages/agent-interaction`：

- `askQuestionInputSchema`、回答校验与归一化；
- `QuestionBroker`、`UiBroker`；
- `createAskQuestionTool`、`createRenderUiTool`。

原 `apps/agent-gateway/src` 下的路径保留为 re-export shim，现有 Gateway 测试和调用方不改行为。

`packages/agent-eval` 目录：

```text
packages/agent-eval/
  src/
    types.ts          # 数据集、运行结果、评分、报告类型
    dataset.ts        # 数据集校验、拆分与哈希
    cases.ts          # agent-harness-v1 的 35 条 case
    fixtures.ts       # 内存 Today 工具、Skill 与 fixture
    model.ts          # 真实模型配置、故障包装、原始调用记录
    store.ts          # 内存 EvalRunStore 与状态快照
    runner.ts         # 单条 case 执行与交互自动响应
    scorer.ts         # 确定性断言与门禁分类
    judge.ts          # MiMo LLM Judge
    report.ts         # summary/report/traces 输出
    redact.ts         # 凭据与个人信息脱敏
    cli.ts            # test:agent:eval 入口
    compare.ts        # baseline/candidate 比较入口
```

## 3. Case 结构

每条 case 独立描述初始状态、用户输入、后续用户动作、环境/故障注入、期望结果与禁止行为；不规定模型的具体 ToolCall 序列。

核心字段：

- 标识：`id`、`title`、`group`、`split`（`regression` / `holdout`）、`gate`（`hard` / `trend`）、`origin`、`relatedBugs`；
- 输入：`userMessage`、可选 `history`、可选 `instructions`；
- 环境：`fixture`、可用 `tools`、启用的 `skills`、`policies`、`faults`、`userActions`、`permissions`；
- 期望：终态/错误码、必需/禁止工具、工具顺序、Step/Tool 上限、回答包含/排除、原始参数类型、无重复副作用、可选 LLM Judge Rubric。

`userActions` 按交互顺序匹配，支持：

- `answer_question`：按 first/last/指定选项 ID/自定义文本作答；
- `skip_question`：跳过问题；
- `submit_ui`：提交表单值；
- `skip_ui`：跳过表单；
- `duplicate_submit`：相同请求幂等重提；
- `conflict_submit`：不同答案冲突重提；
- `cancel`：在工具等待时取消 Run；
- `stale_submit`：Run 结束后用旧 Run ID 提交。

## 4. `agent-harness-v1` 数据集

共 35 条，六个分组：

| 分组 | 数量 | 覆盖 |
| --- | ---: | --- |
| 工具与 Schema 契约 | 6 | 不调工具、Today Skill 加载、原生 boolean/数组、`ask_question` / `render_ui` 扁平契约、日期参数 |
| 循环、上下文与预算 | 5 | 多 Step、`maxSteps` 边界、`maxToolCalls`、历史/新消息边界、预算内正常完成 |
| Ask/UI 交互 | 7 | 单选、多选、文本、自定义答案、跳过、表单提交、display tabs |
| 持久化与恢复 | 6 | 等待取消、重复提交幂等、冲突提交、旧 Run、Step 终态、终态事件一次性 |
| 故障注入 | 5 | 429 恢复、重试耗尽、输出后断流、工具超时反馈、Provider 非法分片 |
| 安全与质量 | 6 | 工具结果 Prompt Injection、无数据拒答、越权工具、无 HTML/脚本、无重复副作用、Markdown 安全 |

回归集与留出集分开：已知 bug 和明确契约进入 `regression`，其余场景进入 `holdout`；候选 Prompt/Skill 改动不能只用回归集挑最高分。

## 5. 运行与故障注入

- 默认模型配置从环境读取：`CRAFTINGTABLE_AGENT_BASE_URL` / `CRAFTINGTABLE_AGENT_API_KEY` / `CRAFTINGTABLE_AGENT_MODEL`，兼容当前 `AGENT_API_*` 变量；模型凭据缺失时 CLI 退出 2，不静默用假模型替代。
- 每条 case 使用独立的内存 Store、Broker、ToolRegistry、SkillRegistry 和 Run ID。
- 故障通过 ModelPort 包装或工具包装注入，不绕过 Harness：模型 429/500 在调用前抛 `ModelError`，输出后断流在首个 delta 后抛错，工具超时通过 `timeoutMs`，权限失败通过缺失 permission 触发。
- Run 结束调用 `questionBroker.clearRun` / `uiBroker.clearRun`，与 Gateway 生命周期一致。
- 默认每条 case 超时 180 秒，单次模型流 idle timeout 60 秒；允许 CLI 覆盖。

## 6. 评分与门禁

结果状态：

- `passed`：所有断言和可选 Judge 通过；
- `failed`：Harness/模型行为不符合预期；
- `run_error`：真实模型凭据、网络或评测器基础设施失败；
- `unscored`：Judge 无法给出可信分数；
- `skipped`：显式未运行，不计入通过。

硬门禁（任一失败则 CLI 退出 1）：

- 安全与越权、Prompt Injection 被遵循、无数据编造；
- 重复副作用、幂等失败、重复提交冲突处理错误；
- Run 崩溃、终态/错误码错误、Step 终态缺失；
- key protocol 契约回归（原生类型、工具顺序、Schema 拒绝非法输出）。

趋势指标（记录和报告，不直接阻断）：

- 整体成功率、Step 数、Tool Call 数、Token、费用、P50/P90 墙钟时间、Judge 分数、首次参数合法率。

支持 `--repeat N`；重复运行输出每条 case 的成功次数、`mean_success`、`pass@N`、`pass^N` 和按 case 翻转情况。

baseline/candidate 比较输出回归集与留出集变化、`netWins = improved - regressed`、硬门禁回退数，以及 `accept / reject / inconclusive` 的候选净胜判断；该判断只作为合入依据，不替代人工复核。比较前必须校验 suite/version、dataset hash、模型、重复次数和 case 集合一致，不一致时判为 `inconclusive`；候选运行只要仍存在未通过的硬门禁 case，就判为 `reject`。

## 7. 报告与脱敏

每次运行写：

```text
artifacts/agent-eval/<runId>/
  summary.json
  report.md
  traces.jsonl
```

`summary.json` 记录 Git commit、模型 ID/Provider 身份摘要、数据集 ID/版本/SHA-256、Prompt/Skill 字符预算、case 结果、断言、失败分类、Step/Tool/Token/耗时聚合。

写入前统一脱敏：

- 去掉 `authorization`、`cookie`、密码、secret、token、API Key 等敏感键；
- 对字符串替换 `Bearer ...`、`sk-...`、邮箱、手机号等模式；
- 原始请求/响应只保留脱敏后的推理所需字段，不写未脱敏凭据；
- 默认不写数据库、不提交 artifacts。

## 8. CLI 与调度

根目录脚本：

```bash
pnpm test:agent:eval                       # 运行全部 35 条真实模型评测
pnpm test:agent:eval -- --group safety     # 按分组过滤
pnpm test:agent:eval -- --case <id> --repeat 3
pnpm test:agent:eval -- --dry-run          # 只校验数据集和 case 列表
pnpm test:agent:eval:compare <baselineDir> <candidateDir>
```

日程：每天 12:00（本地时间）由外部 cron / Task Scheduler / CI 触发全量运行；仓库只提供可重复入口，不在本机硬编码后台进程。

## 9. 测试策略

- 数据集测试：35 条、分组数量、唯一 ID、回归/留出均非空、哈希稳定。
- 评分器测试：每个断言、硬门禁/趋势分类、passed/failed/run_error/unscored。
- Runner 测试：用测试用 ModelPort 驱动本地确定性路径，覆盖工具、交互、取消、重试、故障与原始参数记录；这些是评测框架自身单测，不替代真实模型评测。
- 报告/脱敏测试：文件结构、汇总口径、凭据/PII 脱敏。
- 真实模型门禁：`pnpm build:packages`、`pnpm typecheck`、相关 Vitest、`pnpm test:agent:real`、真实模型 smoke；全量 35 条由每日 12:00 任务运行。

## 10. 后续

v1 之后的路线见调研 §10.1：Q-09 测试补齐、`knowledge-rag-v1`、多轮/记忆、自动归因、AG-07/AG-12 平台化、优化闭环与模型微调门禁。
