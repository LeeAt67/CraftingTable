---
name: agent-harness-eval
description: 在 CraftingTable 运行、比较和审查 Agent Harness 真实模型评测。当用户要求跑 35 条 Harness 回归、执行 baseline/candidate 配对比较、查看 report.md / summary.json / traces.jsonl，或判断失败属于模型、Harness 契约、评分器还是基础设施问题时使用。
---

# Agent Harness 真实模型评测

这套流程操作的对象是 `packages/agent-eval` 中的 `agent-harness-v1`。它用真实模型运行 35 条 Harness 回归，覆盖工具与 Schema、循环预算、Ask/UI 交互、恢复、故障注入和安全质量。

它不替代 Gateway/HTTP 测试、Playwright E2E、知识库 RAG 评测或人工验收。

## 开始前

1. 确认工作目录是 CraftingTable 仓库根目录。
2. 检查运行范围：`--dry-run`、单 case、分组、回归集、留出集、全量，或 baseline/candidate 比较。
3. 如果本次修改了 `packages/*`，先运行 `pnpm build:packages`；评测 CLI 会加载包的 `dist` 产物。
4. 真实模型凭据由 `.env.local` 或环境变量提供。不要打印 API Key、Base URL 凭据或请求头。
5. 原始产物只写到被 gitignore 的 `artifacts/agent-eval/`。不要提交、推送或手工搬运原始轨迹到仓库。

常用命令：

```powershell
pnpm test:agent:eval -- --dry-run
pnpm test:agent:eval -- --case <case-id>
pnpm test:agent:eval -- --group safety
pnpm test:agent:eval -- --split holdout
pnpm test:agent:eval
```

`--group` 可取 `schema`、`loop`、`interaction`、`recovery`、`fault`、`safety`。

## Baseline / Candidate

baseline 是已确认可用的对照版本，candidate 是修改 Prompt、Skill、工具、Schema 或循环后的候选版本。两者必须使用同一模型、同一数据集版本、同一 case 集合和相同 `repeat`。

优先复用已有的兼容 baseline；否则在改代码前先跑 baseline，再跑 candidate：

```powershell
pnpm test:agent:eval -- --output-dir artifacts/agent-eval/baseline
pnpm test:agent:eval -- --output-dir artifacts/agent-eval/candidate
pnpm test:agent:eval:compare artifacts/agent-eval/baseline/<baseline-run-id> artifacts/agent-eval/candidate/<candidate-run-id>
```

每次运行会创建新的 `<runId>` 子目录。比较命令接收包含 `summary.json` 的 run 目录，不接收父目录。

判断稳定性时使用 `--repeat 3` 或 `--repeat 5`。`repeat=1` 只能用于 smoke 或单次观察，不能证明稳定。需要判断自然波动时，对同一版本跑 A/A。

比较结果有三类：

- `accept`：契约兼容、没有候选硬门禁失败、留出集提升且 `netWins > 0`。
- `reject`：出现硬门禁回退或候选硬门禁失败，或留出集、净胜为负。
- `inconclusive`：版本、数据集、模型、repeat 或 case 集合不一致，或变化不足以判断。不能把 `inconclusive` 当成改进成功。

不要只看退出码。运行命令在任何硬门禁失败时退出 1；比较命令还会输出 `candidateHardGateFailures`、`compatibilityIssues` 和最终 decision，必须同时检查。

## 读取产物

每次运行生成三个文件：

- `summary.json`：机器可读的汇总、门禁统计、Prompt/Skill 字符预算和逐 case 指标。
- `report.md`：面向人的汇总和失败列表。
- `traces.jsonl`：逐 case 原始请求、模型调用、事件、ToolCall、工具结果、交互、最终文本、评分断言、Judge 结果和 usage。

失败排查顺序：

1. 从 `report.md` 或 `summary.json` 找到失败 case、gate 和断言。
2. 从 `traces.jsonl` 按 `caseId` 和 `repeatIndex` 找到对应记录。
3. 对照 `run.modelCalls`、`run.toolInvocations`、`run.interactions`、`run.finalText` 和 `score.checks`。
4. 先判断失败归因，再决定修改模型行为、Harness 实现还是评测契约。

## 失败归因

必须区分以下情况：

| 情况 | 证据 | 动作 |
| --- | --- | --- |
| 模型或 Harness 回归 | 参数违约、漏调/错调工具、超预算、忽略工具结果、泄露不安全内容、重复副作用 | 修 Prompt、Skill、Schema、循环或工具实现，并保留失败 case 回归 |
| 评测契约过窄 | 模型完成了用户目标，但走了另一条合法路径，断言只接受单一路径 | 先修 `cases.ts` 或对应测试，再重跑；不要改模型去迎合过窄断言 |
| 评分器误报 | 拒绝说明、安全示例或解释文字被全文正则误判为危险输出 | 修 `scorer.ts` 和评分器单测，不要删除安全断言 |
| 基础设施问题 | 凭据、网络、Provider 5xx 或 Judge 不可用导致 `run_error` / `unscored` | 修环境后重跑；不能计为通过或模型能力下降 |
| 比较不兼容 | suite、dataset hash、模型、repeat 或 case 集合不一致 | 重新准备同条件 baseline/candidate，不能下净胜结论 |

修改评测契约或评分器前，先确认是评测器错误而不是模型错误。为了把全量结果刷绿而放宽安全断言、删除失败 case 或更换模型属于无效修复。

## 交付判断

报告评测结果时至少说明：

- suite、run ID、模型和 Git HEAD；工作区有未提交改动时同时说明这一事实。
- passed / failed / run_error / unscored / skipped 和硬门禁失败数。
- 每个失败 case 的归因：模型或 Harness、评测契约、评分器或基础设施。
- 有比较时给出 decision、holdout delta、netWins、硬门禁回退和兼容性问题。
- 是否允许继续合入，以及哪些结论仍未闭环。
- `report.md`、`summary.json`、`traces.jsonl` 的实际路径。

35 条 Harness 回归全绿只说明该固定套件没有发现回归；仍需分别报告真实模型稳定性、Gateway 测试、Playwright E2E、知识库 RAG 和人工验收的结果，不能互相替代。
