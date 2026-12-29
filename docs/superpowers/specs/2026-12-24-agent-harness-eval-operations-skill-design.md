# Agent Harness 评测运营 Skill 设计（AG-23）

日期：2026-12-24
状态：已实现
关联需求：AG-23
关联设计：[Agent Harness 评测设计](./2026-12-23-craftingtable-agent-harness-eval-design.md)

## 1. 目标

把 AG-22 已落地的真实模型评测操作流程封装为仓库 skill，统一处理：

- 运行全量 35 条 Harness 回归和局部 smoke；
- baseline / candidate 同条件配对比较；
- 读取 `report.md`、`summary.json`、`traces.jsonl`；
- 区分模型或 Harness 回归、评测契约过窄、评分器误报和基础设施错误；
- 在合入判断中正确使用硬门禁、留出集、`netWins` 和 `inconclusive`。

skill 只承载操作与判断流程，不改变 `packages/agent-eval` 的执行语义、数据集、评分器或调度方式。

## 2. 位置与触发

唯一事实源为 `skills/agent-harness-eval/SKILL.md`。

description 同时描述能力和触发条件，使用户说“跑 35 条 Harness 回归”、“比较 baseline 和 candidate”、“看评测报告/轨迹”或“判断这个评测失败原因”时能命中。

## 3. 核心约束

- 只运行真实模型；不能用 Fake/Scripted Model 冒充真实模型评测。
- 原始产物只留在本地 gitignored 的 `artifacts/agent-eval/`，不进入仓库。
- baseline / candidate 必须满足 suite、dataset hash、模型、repeat 和 case 集合兼容。
- 硬门禁失败不能判为通过，`inconclusive` 不能判为改进成功。
- 失败必须先看 `traces.jsonl` 完成归因，再决定修模型、Harness、case 还是 scorer。
- `repeat=1` 不用于证明稳定性；35 条 Harness 回归不替代 E2E 和知识库 RAG 评测。

## 4. 验收

- skill 目录包含合法 YAML frontmatter 和可执行操作说明；
- 仓库 `skills/README.md` 已登记该 skill；
- 文档中的命令与根 `package.json` 及 CLI 参数一致；
- `--dry-run` 可校验 35 条数据集；
- `git diff --check` 无行尾或空白错误；
- 安装由仓库统一安装器完成，不直接修改运行时安装副本。
