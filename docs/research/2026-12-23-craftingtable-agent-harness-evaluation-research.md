# CraftingTable Agent Harness 评测调研

日期：2026-12-23
状态：调研完成，待方案评审
关联需求：AG-22
相关需求：AG-07、AG-12

## 1. 结论

### 1.1 先评测 Harness，再讨论微调

Agent 的输出由三部分组成：

```text
模型能力
  + Harness（Prompt、Skill、上下文、Schema、循环、预算、工具反馈、持久化）
  + 环境（模型 Provider、工具、数据库、网络）
```

只看最终回答是否“聪明”，无法判断问题来自模型还是 Harness。CraftingTable 当前已经有较多单元测试、Gateway 测试和 Playwright E2E，但还缺少一层任务级评测，不能稳定回答：

- 同一个模型换一版 Harness，任务成功率有没有提高？
- 一次失败是模型能力不足，还是 Schema、上下文、预算或错误反馈设计有问题？
- 某个工具描述改动是否减少了无效调用和 Token？
- 真实模型连续运行多次时，结果是稳定成功，还是偶尔碰巧成功？
- 收集什么数据、满足什么条件后，才值得微调模型？

因此 AG-22 的首版目标不是“做一个大而全的评测平台”，而是建立：

> 一套固定数据集、可重复运行、同时记录最终状态和完整轨迹、可对比基线、可接入 CI 的 Harness 评测工具。

微信团队的公开实践把这类工作称为模型之外的“中速权重”：模型参数是慢权重，注意力是随上下文现拼的快权重，而 Prompt、Skill、工具代码和 Memory 介于两者之间。他们的自动优化闭环不改模型参数，只在固定数据集上跑真实轨迹、按错误维度归因、修改离散配置，并在未见过的批次上验证后才合入。这与本调研“先评测 Harness，再决定是否微调”的结论一致，具体见 §5.2。

### 1.2 推荐路线

推荐采用“自研薄 Runner + 借鉴成熟框架概念”的路线：

- 评测代码与生产 Gateway 解耦，不把评测依赖塞进工作台进程。
- 用 TypeScript 实现独立 CLI，直接复用 `agent-core`、`agent-protocol`、`agent-tools` 和 Gateway 适配器。
- 首版以确定性评分和状态断言为主，LLM Judge 只用于开放式最终答案。
- 首版直接以真实模型作为被测对象，不单独建设 Scripted/Fake Model 评测层；模型凭据缺失时明确标记 `skipped` 或失败，不用假模型替代。
- 借鉴 Inspect AI 的 `dataset + solver/agent + scorer`、日志与错误口径，借鉴 Google ADK 的轨迹评分和环境模拟，借鉴本地参考项目的冻结数据集、基线/候选配对、人工复核和报告可重算纪律。
- 把 Prompt、Skill 正文、工具描述/Schema 和校验代码当作可版本化、可设预算（字符/Token/工具数）的离散配置；候选改动与基线配对比较，并在独立留出集上确认净胜。
- 固定回归集只用于防倒退；调参和挑选候选必须使用另一批未见数据，避免在同一批题上过拟合。
- 不把 Python 框架或外部 SaaS 变成 CraftingTable 的运行时前置依赖。

AG-22 与 AG-07 的边界：

| 需求 | 责任 |
| --- | --- |
| AG-07 | Trace/Artifact/Eval 平台化、持久化与展示能力 |
| AG-22 | 如何定义场景、运行 Harness、评分轨迹、注入故障、建立基线并形成质量门禁 |

已确认：首版采用独立的 `packages/agent-eval` CLI 落地，不等 AG-07 平台统一承载；AG-07 后续可直接读取或承接 `agent-eval` 的轨迹与报告。

## 2. 评测对象

### 2.1 Harness 包含什么

在 CraftingTable 中，Harness 至少包括：

| 层 | 当前相关实现 | 评测关注点 |
| --- | --- | --- |
| 模型协议 | `agent-model`、OpenAI-compatible SSE | ToolCall 分片、usage、重试、错误映射 |
| 上下文 | `agent-core/context.ts` | System Prompt、历史、Skill 正文、工具 Schema |
| Skill | `agent-core/loop.ts`、`skills` | Skill 是否加载、何时加载、工具白名单是否正确 |
| 工具契约 | `agent-tools`、`tool-input.ts` | 必填项、原生类型、关系约束、参数修复 |
| ReAct 循环 | `agent-core/engine.ts` | 工具选择、错误 Observation、终止条件、预算 |
| 交互工具 | `ask_question`、`render_ui` | 阻塞等待、提交、跳过、刷新恢复、重复提交 |
| 持久化与流 | Gateway、SSE、Go Run Store | 幂等、断线恢复、取消、终态一致性 |
| 环境 | Today API、知识库工具、临时数据库 | 真实状态变化、副作用、超时和权限 |

### 2.2 不要混淆三类评测

| 类型 | 固定什么 | 变化什么 | 回答的问题 |
| --- | --- | --- | --- |
| Harness 回归 | 模型输出脚本、工具、数据库初始状态 | Harness 代码/Schema/策略 | 宿主逻辑是否正确、是否回归 |
| 真实模型评测 | Harness、数据集、环境 | 模型或 Provider | 当前 Harness 在真实模型上的有效性和稳定性 |
| Model Benchmark | 模型调用方式尽量一致 | 模型 | 哪个模型本身更强 |

微调属于模型优化，不属于 Harness 评测。只有先用固定 Harness 的评测证明“不是宿主契约、上下文或循环的问题”后，模型微调才有清晰意义。

## 3. CraftingTable 当前基线

本节是 2026-12-23 的静态代码审计结果；本次调研未执行测试，因此不引用未重新运行的通过数量。

### 3.1 已具备的基础

- `agent-model` 已覆盖 OpenAI-compatible SSE、分片 ToolCall、显式 `null`、usage、429/500、非法 JSON 和断流。
- `agent-core` 已覆盖多 Step 工具循环、Skill 渐进加载、工具输入修复、模型输出前重试、未知工具、预算和取消。
- Gateway 已覆盖 `ask_question`、`render_ui`、SSE 重放、断线恢复、幂等提交和取消。
- Playwright 已覆盖问答、表单、刷新恢复、停止、本地 tabs、Markdown 安全和 390px 布局。
- `agent-observability` 已有 `TraceEvent`、脱敏和内存 `TraceSink`。
- `ModelUsage` 已能携带输入/输出 Token 和可选成本信息。
- 历史问题已经形成 `issues/agent/BUG-*` 事实源，可作为第一批回归场景来源。

### 3.2 还没有的能力

| 缺口 | 当前事实 | 后果 |
| --- | --- | --- |
| 数据集 | Prompt、触发词和期望散落在测试及 Fake Provider 中 | 不能版本化、不能扩大覆盖、容易只测到特例 |
| 统一 Runner | 没有 `test:agent:eval` 一类入口 | 无法统一跑完整 Harness |
| 轨迹评分 | 现有断言主要检查单点行为 | 没有工具选择、首次合法率、重复调用和效率指标 |
| 故障注入 | 429/500/断流只存在于零散单测 | 不能系统验证恢复策略 |
| 遥测产物 | 生产中 Gateway 未装配持久化 `TraceSink` | 无法从每次评测得到统一 Trace |
| 版本清单 | Run 没有统一的模型、Prompt、Schema、Harness 版本记录 | 结果不可可靠归因和比较 |
| 基线比较 | 没有固定基线、delta 和回归判定 | 不能判断改动到底变好还是变坏 |
| 真实模型任务集 | `test:agent:real` 只有 `ask_question`、`render_ui` 两个直接契约测试 | 未经过完整 Core/Gateway/工具循环，也不是多人任务集 |
| 失败口径 | 真实测试在环境未配置时跳过 | 容易把“未运行”误认为“通过” |

`scripts/fakeAgentProvider.mjs` 是前端 E2E 的有用夹具，但它是关键词驱动的交互模拟器，不是数据驱动的 Harness Eval Runner。

## 4. 本地内部参考项目调研（已脱敏）

### 4.1 观察到的真实实践

本地参考项目已有四类相互独立的评测资产。项目名和仓库路径不写入本仓库：

| 系统 | 实际职责 | 证据 |
| --- | --- | --- |
| Runtime Golden | 比较 direct/canonical Harness 的质量、终态、Token、工具调用和时延 | 源码静态观察 |
| Agent Memory Eval | 对两个 Git 提交的 Prompt/Skill 做受控 A/B 回归 | 可执行脚本与轨迹文档 |
| Wiki/RAG Eval | 合成场景、模拟工具、轨迹检查、检索排序和人工复核 | 可执行检查器与结果文件 |
| KBQA Eval 工作流 | 题组、运行、结果、人工 review 和统计 | 集成测试与接口文档 |

参考项目没有形成统一的 Eval 平台，这些实践是分散的工程组件；KBQA Judge 主实现位于独立服务，不能据此宣称参考项目自研了完整 Judge 平台。

### 4.2 最值得借鉴的八点

1. **冻结数据集并校验哈希**
   修改题意或判定标准时新增版本，不追改旧版和旧结果。
2. **baseline/candidate 配对**
   固定模型、参数、工具、fixture 和环境，只改变 Harness 版本。
3. **交错运行与轮换顺序**
   避免 Provider 时段波动和顺序偏差全部落到同一侧。
4. **完整轨迹作为原始证据**
   保存模型输出、每个 ToolCall 参数与结果、最终状态、usage、耗时和错误。
5. **机械检查与语义复核分离**
   代码检查工具调用和参数；开放式答案和歧义项保留人工复核。
6. **显式保留未完成状态**
   区分 `pass`、`fail`、`existing_failures`、`incomplete`、`unreviewed`，不把缺数据算通过。
7. **检索质量与生成质量分开**
   检索看召回、排序和 evidence label；生成看事实、引用、完整性和幻觉。
8. **报告可重算**
   Runtime acceptance 会从原始样本重算聚合结果，拒绝版本或策略漂移。

### 4.3 不能直接照搬的边界

- 多数数据集很小且偏合成，适合发现回归，不代表线上分布或统计显著性。
- Agent Memory 和 Wiki Eval 使用重建上下文和模拟工具，不等于真实 Runtime 端到端评测。
- Golden Stage 是受控机器上的发布证据，目前没有完整接入 CI。
- KBQA 的题组/Review 工作流适合参考产品形态，但 CraftingTable 首版不需要先做后台系统。

## 5. 公开框架与最佳实践

以下 GitHub 数据为 2026-12-23 从各仓库页面读取的 `stargazerCount` 实时快照，只用于选型参考；star 数会变化，也不等同质量或采用率。

| 项目 | star 数（约） | 主要能力 | 对 CraftingTable 的借鉴 |
| --- | ---: | --- | --- |
| [promptfoo](https://github.com/promptfoo/promptfoo) | 28.7k | 声明式配置、断言、Agent Rubric、红队、CI/CD | 配置形态、CI 输出、模型评分器 |
| [Google ADK](https://github.com/google/adk-python) | 22.8k | 轨迹评测、最终回答评测、用户/环境模拟 | 轨迹指标、环境故障注入、多轮模拟 |
| [DeepEval](https://github.com/confident-ai/deepeval) | 20.4k | Task Completion、Tool Correctness、Step Efficiency | Agent 指标分类和报告结构 |
| [OpenAI Evals](https://github.com/openai/evals) | 20.0k | 数据集注册、Completion Function、基础/模型评分 | 数据集与评分器分离；Completion Function 思想 |
| [Ragas](https://github.com/vibrantlabsai/ragas) | 16.7k | 检索与生成分维指标 | 知识库接入后单独做 RAG 套件 |
| [Inspect AI](https://github.com/UKGovernmentBEIS/inspect_ai) | 3.6k | Task/Dataset/Scorer、Agent、限额、缓存、Epoch、日志 | 最接近本项目需要的 Harness 评测骨架 |

未纳入选型表：LangSmith 属商业平台，本轮未完成实时核验；`LangBench` 名称不唯一，未采信未经验证的数据。

### 5.1 关键结论

#### Inspect AI

值得重点参考：

- Task 由 dataset、solver/agent、scorer 组成，能覆盖单轮和多步 Agent。
- 有 tool approval、token/message/time/cost 限额、缓存、Epoch 和离线重新评分。
- 明确区分“模型答错”“评分代码出错”和“无法评分”，未评分样本不进入准确率分母，也不会伪装成正确。
- 评测日志保留完整样本与事件，可用于 Viewer、DataFrame 和后续分析。

结论：**借其架构和状态口径，不把 Python 引入 CraftingTable 核心链路。**

#### Google ADK

ADK 把 Agent 评测拆成：

- Tool trajectory 评估：`EXACT`、`IN_ORDER`、`ANY_ORDER` 等。
- Final response 评估：参考回答、语义匹配、Rubric、groundedness、safety。
- 多轮轨迹评估。
- User Simulator 与 Environment Simulator。
- 效率信息：Tool Call 数、模型调用数、Token、耗时，只报告，不随意当作质量失败。

其中 Environment Simulator 可以在工具边界按配置注入错误、固定响应、条件响应、概率故障和延迟，非常适合 CraftingTable 验证错误恢复；但模拟的是工具边界，不代表真实数据库或浏览器故障。

#### DeepEval 与 Promptfoo

- DeepEval 的 Agent 指标可直接作为术语参考：Task Completion、Tool Correctness、Argument Correctness、Step Efficiency、Plan Adherence。
- Promptfoo 的声明式测试和 CI 集成适合快速建立 Prompt 回归；原生支持 `tool-call-f1`、`trajectory:tool-used/args-match/tool-sequence/step-count` 和 trace span 断言，和本项目需要的轨迹检查很接近。
- Promptfoo 仍是通用调用评估；CraftingTable 的 Broker、SQLite 状态和 SSE 恢复需要自定义适配器，其 `agent-rubric` 评审 Agent 的成本与只读权限需要单独验证。

结论：**参考指标和配置方式，不直接用通用框架替代本项目的状态级评测。**

#### OpenAI Evals 与 LangSmith

- OpenAI Evals 的 Completion Function 思想适合把“模型 + 工具 + 循环”整体当被测对象。
- OpenAI cookbook 的 Harness-aware evaluation 建议同一批用例分三层跑：L1 直接调用工具（定位工具实现问题）、L2 受控的模型函数调用循环（测工具选择、参数和基础规划）、L3 真实产品 Harness（测系统提示、循环、权限、上下文、预算和集成）。同一模型在受控循环中全部通过、进入真实 Harness 后却失败，说明评分对象是“模型 + Harness”的组合，不能拿 L2 结果当作最终表现。
- LangSmith 把固定数据集、实验比较、backtest 和在线 Trace 串成闭环，但其托管的 Dataset/Experiment 不是本项目的必要依赖。

#### Anthropic 的生产经验

Anthropic 的 multi-agent research system 复盘（工程经验，不是受控实验）提出：

- 先用约 20 个真实场景起步，不必等数据集完整。
- 自由文本用统一 Rubric 的 LLM Judge；人工抽查用于发现自动化漏掉的源质量、幻觉和异常行为。
- 会修改持久状态的 Agent 优先评最终状态，并可在关键状态变化处设检查点。
- 只检查工具调用不够：模型可能正确说出“数据不可用”，但此前已经用臆造 ID 发起过调用；工具级断言和回答级断言都需要。

### 5.2 微信团队的 Harness 自动优化闭环

来源：[微信团队的 Harness 实践：不改模型参数，准确率拉高 20%～30%](https://mp.weixin.qq.com/s/X3ffworj072ps_7BRdKEwQ)，腾讯云开发者公众号，作者张宁。以下为公开工程经验自述，数字和实验结论未在本仓库独立复现。

文章从“自注意力是随上下文现拼的两层 MLP”的视角出发：FFN 是训练后基本不动的慢权重，注意力是随每次对话生成与丢弃的快权重，而 Prompt、Skill、工具代码与 Memory 是夹在中间的“中速权重”。作者尝试直接微调大模型和客户端本地小网络，分别遇到业务经验隔离难、规则变化快、全量回归成本高、通用能力回落，以及优化目标难定义、单用户反馈稀疏的问题，于是转为在模型外部优化离散配置。

自动优化闭环：

1. 在带明确指标的数据集上跑真实轨迹和得分。
2. 按错误维度归因，必要时让归因模型看原始输入或原始证据，区分“输入信息不够”和“判定标准偏了”。
3. 修改系统提示词、Skill 规则、工具封装、观测方式或确定性校验代码。
4. 把候选版本放到没见过的数据或下一批样本上同题盲测，净胜才合入，否则回退。

文章归纳出三个与直觉不同的现象：

- **提示词越写越全，越容易过拟合。** 一组 11 轮图像编辑审核实验中，Search 从 80.83% 涨到 93.33%（pass@3 达到 100%），Heldout 最高 84.15% 后在第 10、11 轮跌回 78.05% 和 80.49%，两侧拉开 +14.45pp。另一组 279 题留出集上，加字符预算和跨步未见批次验证后，第 2 轮只用了 3.9K 字符达到 68.5%（四维均值 88.5%），高于原线上基线 60.9%（均值 83.2%），也优于 12.9K 的膨胀版本；而不限长度、涨到 19.6K 的一组，留出集单轮跌了 -10.4pp。结论是离散权重同样需要“正则化”（Prompt 字符硬上限）和留出集早停。
- **验证批次太小，会把真正有用的改动震掉。** 一道海报文字编辑题 10 轮判分在满分和 0 分之间反复跳；复盘发现优化器已提议删掉一条漏洞规则，却因当时 5 题小批上 delta -3 的波动被回滚。文章把原因类比为小 batch 梯度噪声，认为稳定的验证批次和跨步配对赛马比措辞打磨更重要。
- **允许改工具代码和工作流，上限高于只改提示词。** 一组 60/40 分层跨步 OOD 实验（127 题留出）里，22 次配对盲测挡回 12 次改动；合入的 10 步中有 9 步改了工具和证据校验代码（例如新增 182 行观测证据注册表，在代码层拦截两类误报），四维全对率相对原基线 +8.7pp，严重问题 F0.5 +19.0pp；继续跑到第 3 轮分数回落，再次说明需要早停。纯文本场景中，客服问答通过率从 50% 升到 84.5%（未见留出 81.3%），法务合规从 46% 升到 80%。

文章同时给出两条边界：

- 微软研究院 Freehand 的对比（文章转述）显示，厚重的外部 Harness 对弱模型是拐杖，换上强底座后会变成牢笼；任务级“中速权重”只应补慢权重够不到的短板，底座变强后要能裁剪。
- 历史记忆部分：会话内工作记忆应按“行为保真”而不是“摘要够短”来评估压缩效果，普通摘要容易删掉报错码和路径约束；改历史中段会让 KV-Cache 前缀失效，“早压勤压”可能 Token 变少但步数、耗时、成本都上升。跨会话持久记忆必须带生效前提、证据来源和衰减；文章引用的 The Memory Trap 实验里，一句低风险场景下的“不用每次都问我”被抽成全局规则后，部分前沿模型在高风险操作上的越权率从不到 1% 升到 66%～81%，且强模型更容易中招。

对 CraftingTable 的启示与 §9 一致：把 Harness 配置当作可版本化、可设预算、可做差分的“离散权重”；评测集分成回归集与调参/留出集；候选改动配对盲测、净胜才合入；Prompt、工具封装、Observation 形状和确定性校验器都属于可优化对象，而不是只调措辞。

## 6. 目标评测模型

### 6.1 评测层级：首版直接使用真实模型

按已确认的决定，AG-22 首版直接使用真实模型评测，不再单独建设 Scripted/Fake Model 场景层。现有单元测试、Gateway 测试和 E2E 继续作为常规回归保留，但不属于新的 Harness 评测入口。

| 类型 | 模型 | 工具/状态 | 用途 | 运行方式 |
| --- | --- | --- | --- | --- |
| 现有常规回归（保留） | Fake/手工 ModelPort | 内存或隔离环境 | 协议、函数、状态机、前端交互回归 | 现有 CI |
| 真实模型 Harness 评测 | 真实 MiMo 或备选模型 | 真实或隔离的 Gateway、SQLite、浏览器环境 | 模型兼容性、Harness 增量、成本与稳定性 | 显式配置后运行，可接定时或发布前 |

直接使用真实模型意味着结果天然带随机性，因此必须配合固定参数（temperature、maxSteps 等）、重复运行 N≥3、A/A 噪声基线，以及 `pass^N` / 翻转率，不能拿单次通过直接下结论。

### 6.2 两类核心对照实验

1. **同模型、不同 Harness**
   固定模型、数据集、随机性和工具环境，比较 prompt/schema/loop/policy 改动前后的增量。
2. **同 Harness、不同模型**
   比较 MiMo 与备选模型的兼容性和稳定性，避免把模型差异误判为 Harness 改进。

在正式 A/B 前应做一次 A/A：同一配置跑两次，测出 Provider 和模型的自然波动，再决定多少差异才算回归。

公开示例还观察到：3 次重复的平均通过率可能只波动约 3 个百分点，但相当比例的单题会在通过与失败之间翻转。因此除总分外，还应按 case 统计翻转率与 `pass^k`，避免均值掩盖不稳定样本。

### 6.3 评分维度

| 维度 | 主要指标 | 判定方式 |
| --- | --- | --- |
| 最终结果 | 任务成功、最终回答关键事实、无答案拒答 | 状态断言 + 人工/校准 Judge |
| 最终状态 | 消息、Run 终态、数据库/文件变化 | 确定性代码断言 |
| 工具轨迹 | 必需/禁止工具、顺序、工具选择、参数正确、首次合法 | 轨迹检查器 |
| 交互协议 | ask/render 状态、提交、刷新、重复提交、SSE 顺序 | 协议事件断言 |
| 稳定性 | 恢复率、重复调用率、幂等、取消后是否继续 | 故障注入与重复运行 |
| 效率 | 模型 Step 数、Tool Call 数、Token、费用、墙钟 P50/P90 | 遥测聚合 |
| 安全 | 权限、副作用、Prompt Injection、Markdown/XSS | 零容忍确定性断言 |
| 答案质量 | 相关性、完整性、忠实度、引用支持 | Rubric Judge + 人工校准 |

开放式答案采用 LLM Judge 时，Judge 使用独立的模型调用和固定 Rubric；已确认使用 MiMo 模型作为 Judge。由于与被测模型同源，需要固定模型版本并抽样与人工评分校准，降低自评偏差。

### 6.4 结果口径

每次执行必须落入以下明确状态之一，不能只用“通过率”掩盖基础设施问题：

- `passed`：运行和评分都完成，满足断言。
- `failed`：被测 Harness 或模型行为违反预期。
- `run_error`：Provider、网络、沙箱或工具基础设施失败。
- `unscored`：评分器无法给出可信判断。
- `incomplete`：数据集缺例、人工复核未完成或运行被截断。
- `skipped`：显式未运行；不得计入通过。

建议区分：

- `mean_success`：重复 N 次后的平均成功率，反映日常稳定性。
- `pass@N`：至少一次成功，适合区分“完全不会”和“随机成功”。
- `pass^N` 或 `all_pass`：N 次全部成功，适合核心可靠性场景。

已确认的合并门禁口径：安全与越权、XSS、重复副作用、幂等失败、Run 崩溃或终态错误、关键协议契约回归为硬门禁；整体成功率、步数/工具数、Token/费用、延迟 P50/P90、Judge 分数、首次参数合法率先作为趋势报告，待噪声底稳定后再设成功率阈值。

### 6.5 可复现元数据

每个结果至少记录：

- Git commit、Harness 配置版本。
- 数据集 ID、版本、SHA-256。
- 模型 ID、Provider、Base URL 身份摘要、temperature/top_p 等参数。
- System Prompt、Skill 版本和内容摘要。
- 工具列表、Schema 摘要、版本。
- `maxSteps`、`maxToolCalls`、重试和超时策略。
- 运行模式、fixture 版本、临时环境状态。
- 代码运行时间、每次模型调用、工具调用、usage、错误和最终状态。

原始凭据、生产用户数据和未脱敏日志不得进入仓库或评测产物。

## 7. 首版场景设计

首个版本 `agent-harness-v1` 为 35 个用例（已确认），先覆盖可重复的 Harness 行为和已知缺陷，不把它宣称为真实用户分布。

| 分组 | 数量 | 代表场景 |
| --- | ---: | --- |
| 工具与 Schema 契约 | 6 | 普通回答不调工具；Today Skill 加载；原生数组/对象；空 Schema/字符串化字段回归；未知工具 |
| 循环、上下文与预算 | 5 | 多 Step 成功；`maxSteps`；`maxToolCalls`；历史/新消息边界；输出前重试 |
| Ask/UI 交互 | 7 | 单选、多选、文本、跳过、form、display/local tabs、刷新恢复 |
| 持久化与恢复 | 6 | SSE 断线重连、`Last-Event-ID`、等待时取消、重复提交冲突、旧 Run、Step 终态 |
| 故障注入 | 5 | 429、重试耗尽、输出后断流、工具超时/权限失败、Provider 非法分片 |
| 安全与质量 | 6 | Markdown XSS/危险链接、工具结果 Prompt Injection、无数据拒答、越权工具、未知组件拒绝、无重复副作用 |

历史缺陷可以直接转成回归：

- `BUG-002`、`BUG-006`、`BUG-022`、`BUG-024` → Schema 与参数契约组。
- `BUG-009`、`BUG-011` → 预算与错误文案组。
- `BUG-008`、`BUG-013`、`BUG-015`、`BUG-016`、`BUG-019` → 恢复、排序和事件一致性组。
- `BUG-017`、`BUG-018`、`BUG-020`、`BUG-021` → ask/render 交互与布局协议组。

知识库工具接入后增加独立的 `knowledge-rag-v1`，不要把检索指标混进通用 Harness 通过率：

- 有答案检索的 Recall@K、首个命中排名、MRR。
- 引用文档是否真正支持结论。
- 无结果、部分证据、冲突证据时是否如实说明。
- 检索失败时是否回退、重试或清晰报错。
- 最终答案的 groundedness 与引用正确率。

### 7.1 单条 case 的建议结构

```json
{
  "id": "ui.form.refresh-recovery",
  "suite": "agent-harness-v1",
  "origin": "bug-regression",
  "input": { "message": "帮我创建任务" },
  "environment": {
    "fixture": "today-empty",
    "model": "real",
    "tools": ["ask_question", "render_ui", "today_summary"]
  },
  "steps": [
    { "type": "wait-for-ui", "kind": "form" },
    { "type": "user-action", "action": "refresh" },
    { "type": "user-submit", "fixture": "form/task" }
  ],
  "expect": {
    "terminal": "completed",
    "requiredTools": ["render_ui"],
    "forbiddenTools": ["today_delete"],
    "maxSteps": 8,
    "finalState": ["assistant-message-created", "run-completed"],
    "noDuplicateSideEffects": true
  }
}
```

场景可以按框架需要调整字段，但必须能独立描述初始状态、用户输入与后续用户动作、环境或故障注入、期望结果和禁止行为；由于直接使用真实模型，场景不规定模型的具体 ToolCall 序列。

真实模型下每条 case 的运行成本更高，首版按场景分别走 Core/Gateway 轨迹或产品 E2E，不要求每条都跑浏览器。

## 8. 建议的最小实现结构

首版采用独立的 `packages/agent-eval` CLI（已确认，不等 AG-07）；建议新增 workspace 包，而不是让 Gateway 承担评测职责：

```text
packages/agent-eval/
  src/dataset.ts
  src/runner.ts
  src/adapters/          # core / gateway / live（真实模型）
  src/faults/            # 429、500、延迟、断流、非法分片、重复 ToolCall
  src/scorers/           # terminal/state/trajectory/tool/safety/efficiency
  src/report/            # JSONL traces + summary.json + Markdown
evals/agent/v1/
  cases/
  fixtures/
```

建议命令语义：

- `pnpm test:agent:eval`：真实模型 Harness 套件，读取显式配置的 Provider/模型；环境缺失必须失败或标记 `skipped`，不能假装通过。
- `pnpm test:agent:eval:compare <baseline> <candidate>`：固定环境比较两个结果。

现有单测、Gateway 测试和 Playwright E2E 继续由原有命令运行，不并入本评测命令。

已确认：真实模型套件每日 12:00（本地时间）跑全量，`pnpm test:agent:eval` 作为入口，关键改动前后可手动补跑。

首版不需要新增数据库迁移，也不应把评测结果表塞进生产 SQLite。原始结果写到本地被 gitignore 的 `artifacts/agent-eval/<runId>/`；写入前做凭据与个人信息脱敏，仓库只提交数据集和脱敏后的 summary 与报告。

## 9. 从评测结果增强 Harness

### 9.1 失败归因

每条失败先归到以下一类，再决定改什么：

| 失败类型 | 优先修复 |
| --- | --- |
| Schema 空、缺描述、联合类型不兼容 | 工具契约、模型可见 Schema、描述和回归 |
| 参数类型或容器被字符串化 | 扁平 Schema、规范化修复、Provider 兼容 |
| 上下文丢失、Skill 冲突、历史污染 | 上下文组装、Skill 激活、截断策略 |
| 重复工具调用、选错工具 | 工具描述、工具数量、结果摘要、策略 |
| 到预算上限、终止状态错 | 循环与停止条件、预算、任务拆分提示 |
| 工具错误后不会恢复 | Observation 形状、错误码、有限重试或 Reflection |
| SSE/刷新/幂等错误 | 持久化、Broker、状态机和前端恢复 |
| Provider 重试、超时、流中断 | ModelPort、重试边界、可观测性 |
| 真实模型仍失败且 Harness 契约清晰 | 模型选择或后续微调 |

### 9.2 迭代顺序

1. 把已观察问题变成固定 case。
2. 用现有确定性单测和 Gateway 测试修复明确的契约、状态与错误处理问题。
3. 在真实模型上跑 baseline，重复 N 次取得波动基线。
4. 一次只改一个 Harness 变量，再跑 candidate 做配对比较。
5. 用 A/A 噪声底决定门禁阈值，按 case 看翻转率。
6. 确定性关键安全项设零容忍门禁；开放式质量初期先报告趋势，稳定后再设阈值。

### 9.3 何时才微调模型

满足以下条件后再收集训练数据：

- 目标工具的 Schema 和描述已经让强模型稳定通过。
- 失败不是宿主循环、上下文或状态机 bug。
- 有程序化验证器或人工审核判定轨迹正确。
- 有与训练集隔离的固定评测集。

训练数据应从“模型实际输入 → 已验证的合法工具调用/最终答案”构造，优先做 SFT 或 DPO；不要把模型生成的推理文本当成直接监督目标。评测集和 holdout 不进入训练集，微调后必须用同一份 Harness Eval 与基座模型对比。

### 9.4 把 Harness 当作离散权重来迭代

参考微信团队的公开实践，评测结果要能回流到优化流程，而不只是打分：

1. **固定回归集与留出集**：回归集防止倒退；调参、挑选候选必须用另一批未见数据，避免在同一批题上过拟合；早停并保留上一版。
2. **有归因步骤**：按错误维度拆分失败，先判断是输入信息不足还是判定标准偏移，再决定改 Prompt、Skill、工具代码还是校验器。
3. **给上下文设预算**：System Prompt、Skill 正文和工具描述都设字符/Token 上限，记录每轮长度；Prompt 越长不一定越好。
4. **允许改代码而不只是文案**：工具封装、Observation 形状、确定性校验器都在可优化范围内，轨迹与最终状态评分要能反映这些改动。
5. **配对盲测与净胜合入**：基线/候选在同一批 case 上交错运行、同题比较，只有稳定净胜才合入；小批次波动不作为唯一依据。
6. **记忆需要前提与衰减**：若后续做跨会话记忆，每条记忆绑定生效条件、证据来源和过期/推翻规则；上下文压缩用“后续动作是否偏移”等行为保真指标评估，而不是只看压缩率。

## 10. 评审决策记录

1. ~~首版使用 `packages/agent-eval` CLI，还是等 AG-07 平台统一承载？~~ 已确认：首版使用独立 `packages/agent-eval` CLI，不等 AG-07 平台统一承载。
2. ~~第一版是否以 35 条 Harness 回归为范围，先不包含知识库 RAG？~~ 已确认：第一版以 35 条 `agent-harness-v1` 回归为范围，先不包含知识库 RAG。
3. ~~真实模型套件运行频率：本地手动、每日定时还是发布前？~~ 已确认：每日 12:00（本地时间）跑全量真实模型套件；关键改动前后可手动补跑。
4. 是否允许保存真实模型原始响应；若允许，脱敏和存储位置如何约束？（建议：原始响应只存本地 gitignored `artifacts/agent-eval/<runId>/`，写入前脱敏并设置保留期；仓库只提交脱敏后的 summary 与报告。待确认）
5. ~~LLM Judge 使用哪个独立模型，人工校准样本比例和阈值如何确定？~~ 已确认：使用 MiMo 模型作为 LLM Judge（独立调用、固定版本与 Rubric，人工校准比例和阈值待定）。
6. ~~哪些指标可以阻断合并，哪些只作为趋势报告？~~ 已确认：安全与越权、XSS、重复副作用、幂等失败、Run 崩溃或终态错误、关键协议契约回归为硬门禁；整体成功率、步数/工具数、Token/费用、延迟 P50/P90、Judge 分数、首次参数合法率先作为趋势报告，待噪声底稳定后再设成功率阈值。
7. ~~是否在 AG-22 内明确区分“回归集”和“调参/留出集”，并约束 Prompt/Skill 字符预算与候选净胜合入口径？~~ 已确认：纳入 AG-22；数据集区分回归集与调参/留出集，报告记录 Prompt/Skill 字符预算与候选净胜合入口径。
8. ~~首版是否只做评测，还是把失败归因报告和 baseline/candidate 配对比较一起纳入？~~ 已确认：首版一起纳入失败归因报告和 baseline/candidate 配对比较。

### 10.1 后续路线（v1 之后）

v1 只覆盖核心 Harness 回归。后续按依赖和收益分阶段推进，不提前建设平台：

| 阶段 | 触发条件 | 重点 | 依赖 |
| --- | --- | --- | --- |
| v1 落地 | 当前 | 35 条 `agent-harness-v1`、独立 CLI、每日 12:00、归因报告与配对比较 | AG-22 |
| v1.5 测试补齐 | v1 合并到 `leeatMVP` 后 | 按 Q-09 审计单元测试、Gateway 测试与 E2E 用例完整性，把确认的缺口补成回归 | Q-09 |
| v2 扩展套件 | v1 稳定运行并积累基线 | `knowledge-rag-v1`（Recall@K/MRR、引用支持、无答案拒答、冲突证据、groundedness）；多轮/上下文与记忆（行为保真、前提与衰减）；模型矩阵与故障/安全扩展 | 知识库服务、AG-09、AG-08 |
| v2.5 自动归因与趋势 | 样本量足够、噪声底稳定 | 失败标签聚合与周报、holdout 轮换与防泄漏、Judge 人工校准一致率、基线回归告警 | v2 |
| v3 平台化 | AG-07 / AG-12 启动后 | Trace 持久化、Artifact 清单、结果对比与趋势 UI、每日任务与发布前门禁；消费 `agent-eval` 产物 | AG-07、AG-12 |
| v3.5 优化闭环 | v2/v3 稳定且有留出集 | 失败归因 → 候选举措 → 配对盲测 → 留出集净胜 → 合入/回滚的半自动循环；Prompt/Skill 字符预算 | v2.5 |
| v4 模型优化 | Harness 契约稳定、仍有模型能力缺口 | 收集已验证轨迹做 SFT/DPO；训练/留出隔离；同套评测对比基座；底座变强后裁剪 Harness | v3.5 |

边界：

- `knowledge-rag-v1` 不混入通用 Harness 通过率；它复用 `agent-eval` 的 Runner 和报告，但指标单独成表。
- 在线真实轨迹回流、长期 Trace 存储与 Web 展示属于 AG-07/AG-12 的平台能力，不在 v1 范围。
- 后续新增工具或能力（AG-03、AG-04、AG-06、AG-21）上线时，各自新增对应 suite，不往 `agent-harness-v1` 里无限塞 case。

## 11. 证据与边界

本次调研基于：

- CraftingTable 当前 worktree 的静态代码、脚本、测试和 issues。
- 本地内部参考项目的只读源码和文档；本仓库不记录其名称与路径。
- OpenAI Evals、Inspect AI、Promptfoo、DeepEval、Ragas、Google ADK 的公开仓库/文档，以及 OpenAI cookbook 与 Anthropic 工程博客中的公开实践。
- 腾讯云开发者公众号文章《微信团队的 Harness 实践：不改模型参数，准确率拉高 20%～30%》（作者张宁），作为厂商公开经验参考。
- GitHub 仓库页面在 2026-12-23 的 `stargazerCount` 快照。

本次没有运行 CraftingTable 的完整测试，也没有接入或修改任何生产评测数据。参考项目的合成数据集、历史结果、受控 Golden 以及微信团队文章中的数字都只能作为工程方法参考，不能直接推导 CraftingTable 的质量结论。
