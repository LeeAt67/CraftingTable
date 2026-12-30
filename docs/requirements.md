# CraftingTable 需求索引

日期：2026-11-06
状态：持续维护
用途：全仓库唯一的需求清单。任何"要做什么"都先在这里有一行，再链接到详细设计或调研。
术语基线：[术语表](./glossary.md)

## 1. 这份文档解决什么

需求散落在 specs、plans、research、handoffs 里，时间一长没人知道还有多少没做、某个想法有没有被记录过。这份文档只做一件事：**给出全量需求的一句话索引和当前状态**。

它不复制设计和调研内容。详情永远在链接的文档里，这里只保留能够判断"要不要做、做没做"的最少信息。

## 2. 维护规则

### 2.1 什么时候必须新增一行

出现下列任一情况，就先在这里登记，再动手：

- 用户明确提出一个新需求、改进点或缺陷修复。
- 用户在对话或文档里留下 TODO、以后要做、先记一下之类的意图。
- 设计或调研文档里产出了新的待办项。
- 代码里发现必须处理但本次不做的技术债。

反过来，纯提问、代码走读、排查结论不需要登记。

### 2.2 新增步骤

1. 选一个未被占用的编号（见 3.1 前缀表），追加到对应分组。
2. 填四项：需求一句话、优先级、状态、调研与设计文档链接。
3. 调研或设计文档还没写时，链接列写 `待补`，不要为了填满而临时编一份文档。
4. 这个需求来自哪份调研或设计，就把该文档路径和章节名写进链接列；同时在 §4 的反向索引里登记一行，让"一份文档支撑了哪些需求"也能查到。
5. 需求实现后，只改状态列，不要删除行。历史记录本身有价值。

### 2.3 状态取值

| 状态 | 含义 |
| --- | --- |
| `已实现` | 功能可用，有对应测试 |
| `部分实现` | 后端或某一端已就绪，另一端或边界情况未完成，必须在备注里写清缺什么 |
| `待实现` | 设计与计划已确认，可以直接开工 |
| `提案` | 已记录但未评审，动手前需要先补设计 |
| `已取代` | 被其他需求或文档替代，保留行并注明替代者 |

### 2.4 优先级

沿用 [非 Agent 工作台需求调研 §3.1](./research/2026-11-05-non-agent-workbench-requirement-research.md) 的定义：`P0` 阻塞日常闭环、`P1` 影响可靠性或数据安全、`P2` 体验增强。

## 3. 需求列表

### 3.1 编号前缀

| 前缀 | 领域 |
| --- | --- |
| `T` | 今日工作台 |
| `S` | 设置 |
| `N` | 导航与布局 |
| `A` | 今日 API 与数据 |
| `Q` | 质量与非功能 |
| `AG` | Agent 能力 |
| `D` | 数据与存储 |
| `K` | 文档与知识库 |
| `I` | 面试题与项目表达 |

编号一经使用不复用。删除需求时保留编号，状态改 `已取代`。

### 3.2 今日工作台（T）

来源：[非 Agent 需求调研 § EPIC T](./research/2026-11-05-non-agent-workbench-requirement-research.md)

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| T-01 | 日期导航：昨天 / 今天 / 明天，日期写入 URL | P0 | 部分实现 | [验收标准 T-01](./research/2026-11-05-non-agent-workbench-requirement-research.md)；后端 `?date=&tz=` 已就绪，见 [今日服务端设计 §3.1](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)；前端未接 |
| T-02 | 侧栏筛选真实生效，条件写入 URL | P0 | 待实现 | [验收标准 T-02](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| T-03 | 条目编辑：标题、描述、分类、起止时间 | P0 | 部分实现 | [验收标准 T-03](./research/2026-11-05-non-agent-workbench-requirement-research.md)；后端 `update` 支持清空时间与校验，见 [今日服务端设计 §3.3](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)；前端无入口 |
| T-04 | 删除条目与撤销 | P1 | 部分实现 | [验收标准 T-04](./research/2026-11-05-non-agent-workbench-requirement-research.md)；后端 `delete` / `restore` 已实现（软删墓碑），见 [今日服务端设计 §3.5 §3.6](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)；前端未接 |
| T-05 | 安排与调整时间 | P0 | 部分实现 | [验收标准 T-05](./research/2026-11-05-non-agent-workbench-requirement-research.md)；后端按 `startAt` 重算状态且不覆盖 `done`；前端未接 |
| T-06 | 时间流排序与分区 | P1 | 待实现 | [验收标准 T-06](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| T-07 | 专注时长口径 | P1 | 待实现 | [验收标准 T-07](./research/2026-11-05-non-agent-workbench-requirement-research.md)；当前按 event 区间求和，未处理跨天与脏数据 |
| T-08 | 完成度口径统一 | P1 | 待实现 | [验收标准 T-08](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| T-09 | Quick Capture 增强：分类、时间、连续录入 | P2 | 待实现 | [验收标准 T-09](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| T-10 | 加载、空与错误状态 | P0 | 部分实现 | [验收标准 T-10](./research/2026-11-05-non-agent-workbench-requirement-research.md)；已有骨架屏、错误重试、Toast；缺行内错误与防重复提交 |
| T-11 | 键盘与快捷操作 | P2 | 待实现 | [验收标准 T-11](./research/2026-11-05-non-agent-workbench-requirement-research.md) |

### 3.3 设置（S）

来源：[非 Agent 需求调研 § EPIC S](./research/2026-11-05-non-agent-workbench-requirement-research.md)

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| S-01 | 设置页信息架构：外观、数据、关于 | P0 | 部分实现 | [验收标准 S-01](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[工作台设计](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)；外观设置已落地，数据与关于未实现 |
| S-02 | 外观设置：浅色 / 深色 / 跟随系统 | P0 | 已实现 | [验收标准 S-02](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[工作台设计](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)；支持 `auto | light | dark`、六套主题色和旧数据迁移，持久化键兼容 `leeat-theme` |
| S-03 | 偏好设置：每周起始日、12/24 小时制、默认分类 | P2 | 部分实现 | [验收标准 S-03](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[设置持久化与偏好设计](./superpowers/specs/2026-12-22-craftingtable-settings-persistence-design.md)；三项偏好均已持久化并接入设置页，时间格式与默认分类已消费，周视图或日期选择器尚未实现 |
| S-04 | 数据管理：导出、导入、备份 | P1 | 待实现 | [验收标准 S-04](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| S-05 | 关于与诊断 | P2 | 待实现 | [验收标准 S-05](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| S-06 | 设置持久化方案决策 | P0 | 已实现 | [验收标准 S-06](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[设置持久化 ADR](./architecture/ADR-003-settings-persistence-boundary.md)、[设置持久化与偏好设计](./superpowers/specs/2026-12-22-craftingtable-settings-persistence-design.md) |

### 3.4 导航与布局（N）

来源：[非 Agent 需求调研 § EPIC N](./research/2026-11-05-non-agent-workbench-requirement-research.md)

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| N-01 | 导航激活状态与页面标题一致 | P1 | 已实现 | [验收标准 N-01](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[工作台设计](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)；顶栏标题映射完成，Agent 路由按设计隐藏重复标题 |
| N-02 | 深链与浏览器历史 | P1 | 待实现 | [验收标准 N-02](./research/2026-11-05-non-agent-workbench-requirement-research.md)；依赖 T-01、T-02 |
| N-03 | 窄屏侧栏可展开 | P2 | 已实现 | [验收标准 N-03](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[工作台设计](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)；小于 768px 使用带遮罩抽屉，导航后自动关闭 |
| N-04 | 跳过导航与焦点管理 | P1 | 待实现 | [验收标准 N-04](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| N-05 | 主导航品牌位使用像素猫首页图标 | P2 | 已实现 | [设计](./superpowers/specs/2026-12-03-craftingtable-navigation-brand-mark.md) |
| N-06 | 按参考工作台统一全站布局、明暗模式和六套主题色 | P1 | 已实现 | [设计](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md) |

### 3.5 今日 API 与数据（A）

来源：[非 Agent 需求调研 § EPIC A](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[今日服务端设计](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| A-01 | 按日期与时区查询今日条目 | P0 | 已实现 | [设计 §3.1](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)、[计划 T5](./superpowers/plans/2026-11-05-craftingtable-today-server.md)；`GET /api/v1/today?date=&tz=` |
| A-02 | 删除条目 | P1 | 已实现 | [设计 §3.5 §3.6](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)；软删墓碑 + 幂等 + `restore`，迁移 `004_item_deletion_and_time.sql` |
| A-03 | 时间语义与时区契约 | P0 | 已实现 | [设计 §2 DD-3](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)；固定 3 位小数 UTC，`endAt` 必须晚于 `startAt` |
| A-04 | 更新并发控制 | P2 | 提案 | [验收标准 A-04](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| A-05 | 分类管理：增删改 | P2 | 提案 | [验收标准 A-05](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| A-06 | 错误码表统一 | P1 | 部分实现 | [验收标准 A-06](./research/2026-11-05-non-agent-workbench-requirement-research.md)；后端已有 `VALIDATION_ERROR`、`NOT_FOUND`、`INTERNAL_ERROR`，前端按 `code` 映射未做 |
| A-07 | 写请求幂等 | P2 | 提案 | [验收标准 A-07](./research/2026-11-05-non-agent-workbench-requirement-research.md) |

### 3.6 质量与非功能（Q）

来源：[非 Agent 需求调研 § EPIC Q](./research/2026-11-05-non-agent-workbench-requirement-research.md)

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| Q-01 | 可访问性基线 WCAG AA | P0 | 部分实现 | [验收标准 Q-01](./research/2026-11-05-non-agent-workbench-requirement-research.md)；图标按钮有 `aria-label`，缺 `aria-live` 与跳过导航 |
| Q-02 | 响应式与触摸目标 | P1 | 部分实现 | [验收标准 Q-02](./research/2026-11-05-non-agent-workbench-requirement-research.md)；390/768/1024/1440 无横向滚动已有 E2E，触摸目标尺寸未校验 |
| Q-03 | 性能预算 | P2 | 待实现 | [验收标准 Q-03](./research/2026-11-05-non-agent-workbench-requirement-research.md) |
| Q-04 | 观测与隐私日志 | P1 | 部分实现 | [验收标准 Q-04](./research/2026-11-05-non-agent-workbench-requirement-research.md)；已有 `requestId` 与请求日志，前端错误上报与脱敏检查未做 |
| Q-05 | 测试基线 | P0 | 部分实现 | [验收标准 Q-05](./research/2026-11-05-non-agent-workbench-requirement-research.md)、[测试策略调研 §8 阶段 1](./research/2026-11-06-testing-strategy.md)；后端 122 个 Go 测试、前端 154 个 Vitest 用例已通过，但边界覆盖按分支点核算仍缺口较大：`scheduledSeconds` 负值保护、`today_tools.go` 四条错误路径、`todayStore` 不变量、`apiModel` 五条分支均无用例 |
| Q-06 | 测试基础设施与质量门禁：覆盖率采集、CI、竞态与随机顺序、不稳定用例检测 | P0 | 待实现 | [测试策略调研 §2.3、§5.4、§8 阶段 0/3](./research/2026-11-06-testing-strategy.md)；实测缺口：无 CI、无 `golangci-lint`、无 ESLint、未装 `@vitest/coverage-v8`、集成测试因独立进程贡献 0% 覆盖率、Playwright `trace` 因未配 `retries` 永不生效 |
| Q-07 | 测试体系按调研路线落地：边界分类法、书写规范、用例正确性验证 | P0 | 待实现 | [测试策略调研 §4、§6、§7、§8](./research/2026-11-06-testing-strategy.md)；交付物为八类边界分类法、分支清单表、命名与断言规范、变异测试与不稳定用例检测，按 §8 阶段 1/2/4 执行 |
| Q-08 | 实测问题登记纪律：页面、真实模型或 Provider 联调、集成测试和人工验收中发现的问题必须先登记 issue；暂不能稳定复现的先记为 `待复现` | P1 | 已实现 | [问题跟踪规范](../issues/AGENTS.md)、[根目录 AGENTS](../AGENTS.md) |
| Q-09 | 单元测试、Gateway 测试与 E2E 测试用例完整性审计：按软件工程测试用例设计方法（等价类、边界值、状态迁移、判定表、场景法等）确认三类测试是否覆盖完全、用例是否完整，并生成补齐缺口的用例清单 | P1 | 提案 | 待补；前置条件：AG-22 Harness 评测落地并合并到 `leeatMVP` 后再确认启动 |

**Q-05、Q-06、Q-07 的边界**：三条需求是有意分开的，避免"测试"变成一个无法验收的巨型条目。

| 编号 | 管什么 | 验收依据 |
| --- | --- | --- |
| Q-05 | **补哪些测试**：具体被测单元与缺口清单 | 分支清单表中缺失项归零 |
| Q-06 | **用什么测**：覆盖率采集、CI、竞态、工具链 | CI 产出覆盖率报告并稳定运行 |
| Q-07 | **怎么写、怎么确认写对了**：分类法、规范、变异测试 | 规范成文并被 CI 或评审检查；关键函数变异测试通过 |

三者都不包含"覆盖率必须达到某个百分比"——该阈值属于 Q-06 的待决策项（调研文档 §10 Q-01）。

Q-09 是对单元测试、Gateway 测试与 E2E 测试的跨层用例完整性审计，不替代 Q-05/Q-06/Q-07；它依赖 AG-22 合并到 `leeatMVP` 后启动。

### 3.7 Agent 能力（AG）

来源：[通用 Agent 调研与当前实现对比](./research/2026-11-06-general-agent-comparison.md) §5.3 与 §6。该文档是调研结论，不是已批准的设计；下列需求进入实现前必须先出设计与计划。

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| AG-01 | Tool Registry、工具 Schema、ToolCall / ToolResult 契约与工具执行器 | P0 | 已实现 | [通用调研 §5.3、§6 P0](./research/2026-11-06-general-agent-comparison.md)；[深度调研 §1、§5、§10、§13、§16](./research/2026-11-06-ag-01-tool-runtime-deep-dive.md)；[设计](./superpowers/specs/2026-11-06-craftingtable-agent-tool-runtime-design.md)、[计划](./superpowers/plans/2026-11-06-craftingtable-agent-tool-runtime.md) |
| AG-02 | 模型与工具之间的多 Step 循环 | P0 | 已实现 | [调研 §5.3、§6 P0](./research/2026-11-06-general-agent-comparison.md)；最终由 [CraftingTable Agent Core](./superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md) 承担，早期 `ToolLoopAgent` 迁移路径已移除 |
| AG-03 | 工具审批、权限策略、用户确认与暂停后恢复 | P0 | 提案 | [调研 §5.3、§6 P0](./research/2026-11-06-general-agent-comparison.md) |
| AG-04 | 文件系统、Shell、Workspace、Docker 与远程沙箱 | P0 | 提案 | [调研 §5.3、§6 P0、§6 P1 Workspace](./research/2026-11-06-general-agent-comparison.md) |
| AG-05 | Step Checkpoint、跨进程接管与持久化执行引擎 | P1 | 提案 | [调研 §5.3、§6 P1](./research/2026-11-06-general-agent-comparison.md)、[Run 恢复 ADR](./architecture/ADR-001-agent-run-recovery.md) |
| AG-06 | MCP Client、Subagent、Handoff 与 Multi-Agent | P2 | 提案 | [调研 §5.3、§6 P2](./research/2026-11-06-general-agent-comparison.md)；Skills 已拆到 AG-10 |
| AG-07 | Trace 平台、Artifact 清单与正式 Eval | P1 | 提案 | [调研 §5.3、§6 P1](./research/2026-11-06-general-agent-comparison.md) |
| AG-08 | 服务端多供应商归一化 | P2 | 提案 | [调研 §5.3、§7、§10](./research/2026-11-06-general-agent-comparison.md)；按既定计划后置，前端只消费统一契约 |
| AG-09 | 上下文工程：token 预算、上下文裁剪与摘要、检索压缩及 Step 级上下文快照 | P1 | 已实现 | [调研 §5.2、§6 P1](./research/2026-11-06-general-agent-comparison.md)、[规划、记忆与上下文设计 §4](./superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md)、[实施计划 Task 3](./superpowers/plans/2026-12-29-craftingtable-agent-planning-memory-context.md) |
| AG-10 | Agent SDK、npm 拆包、Skills 与 Run 级工具白名单 | P0 | 已实现 | [Agent SDK 与 npm 拆包设计](./superpowers/specs/2026-12-04-craftingtable-agent-sdk-design.md)保留早期决策；最终运行时继续使用 CraftingTable 自包含实现，不依赖 Vercel AI SDK |
| AG-11 | 参考 Vercel 开源源码构建 CraftingTable 自包含 Agent Runtime，按 protocol / SSE / model / core / tools / skills / observability / react 拆包 | P0 | 已实现 | [源码衍生 Runtime 与 Studio 设计 §1-§12、§15-§16](./superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md)、[实施计划](./superpowers/plans/2026-12-04-craftingtable-agent-source-runtime.md)；本架构继续作为 AG-16 的实现基线 |
| AG-12 | 提供 Agent Studio，统一管理 Skill 版本并查看 Session、Run、Step、Tool 与 Trace 时间线 | P1 | 提案 | [源码衍生 Runtime 与 Studio 设计 §13](./superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md) |
| AG-13 | Coordinator 职责拆分与可测试执行边界 | P1 | 提案 | [参考项目 Coordinator 借鉴调研 §5 至 §8](./research/2026-11-07-reference-project-coordinator-decomposition.md#5-建议的目标边界)；只记录拆分方向和验收标准，当前不改执行逻辑 |
| AG-14 | Agent 回复正文与 Reasoning 支持安全 Markdown 渲染，覆盖标题、列表、代码块和数学公式 | P2 | 已实现 | [渲染调研](./research/2026-12-04-agent-content-rendering-research.md)；[Reasoning 展示交付说明 §7](./handoffs/2026-11-05-craftingtable-agent-reasoning-handoff.md)；[设计](./superpowers/specs/2026-12-05-craftingtable-agent-content-rendering-design.md)；[实施计划](./superpowers/plans/2026-12-05-craftingtable-agent-content-rendering.md)；采用 `react-markdown + remend` |
| AG-15 | 增加阻塞式 `ask_question` 工具，支持单选、多选、文本、自定义答案、跳过、刷新恢复与停止 | P1 | 已实现 | [Ask Question 设计](./superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md)、[实施计划](./superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md) |
| AG-16 | 保留自研 Agent Core 与 `ModelPort`，参考 Vercel AI SDK 源码改造显式停止条件、步骤级动态工具暴露、Skill catalog、标准 `loadSkill` 与确定性工具输入修复 | P0 | 已实现 | [源码对齐与工具调用硬化设计 §4-§10](./superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md#4-目标机制)、[实施计划](./superpowers/plans/2026-12-11-craftingtable-agent-source-runtime-hardening.md) |
| AG-17 | 为 Agent Chat 增加对话内 Generative UI：受控卡片、指标、比较、图表、测验和阻塞式表单 | P1 | 已实现 | [参考调研](./research/2026-12-16-agent-generative-ui-reference-research.md)、[交互测绘](./research/2026-12-17-chatgpt-generative-ui-interactions-report.md)、[设计](./superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md)、[实施计划](./superpowers/plans/2026-12-16-craftingtable-agent-generative-ui.md) |
| AG-18 | 为 Generative UI display 增加受控本地视图切换，不创建用户消息或新 Agent Run | P1 | 已实现 | [ChatGPT 交互测绘 §3、§11](./research/2026-12-17-chatgpt-generative-ui-interactions-report.md#3-七类交互语义)、[设计](./superpowers/specs/2026-12-17-craftingtable-agent-generative-ui-local-state-design.md)、[实施计划](./superpowers/plans/2026-12-17-craftingtable-agent-generative-ui-local-state.md) |
| AG-19 | 设计 Agent 长期记忆架构：以原始事件和事实为事实源，支持画像、行为、偏好与经验的分层蒸馏、图谱索引、可追溯检索、纠正和失效；首版至少提供 SQLite 记忆表的写入、检索、删除与会话隔离 | P1 | 已实现 | [规划、记忆与上下文设计 §3](./superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md)、[实施计划 Task 4](./superpowers/plans/2026-12-29-craftingtable-agent-planning-memory-context.md)；首版仅做会话级 SQLite 记忆，图谱与蒸馏后续独立设计 |
| AG-20 | 将同一助手消息中的 Reasoning 与普通工具调用收束为统一的回合活动摘要，工具组使用确定性动作摘要并保留二级工具明细，`ask_question` 保持独立交互卡 | P2 | 已实现 | [工具调用收束设计](./superpowers/specs/2026-12-21-craftingtable-agent-tool-call-grouping-design.md)、[实施计划](./superpowers/plans/2026-12-21-craftingtable-agent-tool-call-grouping.md) |
| AG-21 | 为 Agent 增加 Web 搜索能力，允许模型检索公开网页并将结果用于当前对话 | P1 | 提案 | 待补 |
| AG-22 | 构建可重复的 Agent Harness 评测体系：场景数据集、轨迹与状态评分、故障注入、成本/延迟指标、基线对比和 CI 回归 | P1 | 已实现 | [Agent Harness 评测调研 §1、§6-§10](./research/2026-12-23-craftingtable-agent-harness-evaluation-research.md)、[设计](./superpowers/specs/2026-12-23-craftingtable-agent-harness-eval-design.md)、[实施计划](./superpowers/plans/2026-12-23-craftingtable-agent-harness-eval.md)；与 AG-07 平台化边界见调研 §1.2 |
| AG-23 | 将 Agent Harness 真实模型评测 SOP 封装为可复用 skill，统一 baseline/candidate 比较、产物读取、失败归因与合入判断 | P2 | 已实现 | [运营 Skill 设计](./superpowers/specs/2026-12-24-agent-harness-eval-operations-skill-design.md)；唯一事实源为 `skills/agent-harness-eval/SKILL.md` |
| AG-24 | 接入 Bot 集群任务工作流：统一接入 Meegle 缺陷、MR AICR 与 E2E 失败，支持协调员、修复 Worker、质量审查、提交风控、交付员与独立确认台的三阶段协同及审批/风控双令牌、幂等交付 | P1 | 提案 | 待补；现状为独立 Bot 集群确认台（8776）与协调器已运行，尚未接入 CraftingTable |
| AG-28 | 为 Agent 增加显式规划阶段：执行前生成可追踪计划，按步骤调度工具调用，并在 UI 中展示每一步的待执行、进行中、完成、失败或跳过状态 | P1 | 已实现 | [规划、记忆与上下文设计 §2](./superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md)、[实施计划 Task 5-7](./superpowers/plans/2026-12-29-craftingtable-agent-planning-memory-context.md)；长期记忆见 AG-19，token 预算见 AG-09 |
| AG-29 | 统一 Agent 身份与持续任务账本：在 Session / Run 之上提供用户可见的 Task，承载目标、来源、当前计划、关联对象、产物、状态与跨 Run 进度 | P0 | 已实现 | [Personal Agent 市场对齐调研 §7](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)、[P0 设计 §2](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md#2-产品模型)、[§3](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md#3-持久化与迁移)、[实施计划 Task 2-4](./superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md)；设计已确认；跨 Run 任务对象增量，Run 内计划见 AG-28 |
| AG-30 | Today / Docs 对象级 Agent 上下文入口：从事项或文档发起任务，自动携带选中对象、文本、日期和来源版本 | P0 | 已实现 | [Personal Agent 市场对齐调研 §7](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)、[P0 设计 §5](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md#5-上下文入口与对象绑定)、[实施计划 Task 5-6](./superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md)；设计已确认 |
| AG-31 | P0 受控本地写操作与审批闭环：Today / Docs 变更预览、批准 / 拒绝、幂等执行、版本冲突保护和撤销 | P0 | 已实现 | [Personal Agent 市场对齐调研 §7](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)、[P0 设计 §6](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md#6-p0-动作范围与审批闭环)、[§7](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md#7-ui-信息架构与交互)、[实施计划 Task 7-9](./superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md)；设计已确认；P0 本地写动作子集，通用审批与沙箱见 AG-03、AG-04 |
| AG-32 | 跨会话个人记忆：在现有会话记忆上增加全局、任务、会话作用域，以及用户可管理的纠正、删除和失效 | P0 | 待实现 | [Personal Agent 市场对齐调研 §7](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)、[P0 设计 §8](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md#8-跨会话个人记忆)、[实施计划 Task 10-12](./superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md)；设计已确认；会话级基线见 AG-19 |
| AG-33 | 本地主动运行与站内提醒：应用启动补跑、显式定时规则、逾期 / 变更触发和待处理收件箱；关闭应用不承诺后台运行 | P1 | 提案 | [Personal Agent 市场对齐调研 §7、§8](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)；P0 不做主动推送，复用 AG-05、AG-29 |
| AG-34 | 外部只读连接器：以最小权限接入外部日历、邮件或本地目录作为任务上下文，不开放外部写操作 | P1 | 提案 | [Personal Agent 市场对齐调研 §7](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)；复用 AG-32、AG-33；Web 搜索仍归 AG-21 |
| AG-35 | 跨设备连续性与可选加密同步：本地仍为权威，其他设备可查看和接管任务 | P2 | 提案 | [Personal Agent 市场对齐调研 §7](./research/2026-12-29-personal-agent-market-alignment.md#7-路线与需求映射)；复用 AG-05、AG-29 |

**编号冲突调整（2026-12-04）**：Coordinator 调研最初引用 `AG-10`，该编号已由已交付的 Agent SDK 使用，因此顺延为 `AG-13`。

**编号冲突调整（2026-12-21）**：知识库分支曾把 Agent 长期记忆登记为 `AG-17`、把工具调用收束登记为 `AG-18`；合并 `leeatMvp` 时 `AG-17`、`AG-18` 已由已交付的 Generative UI 与本地视图切换占用，因此两条新需求分别顺延为 `AG-19`、`AG-20`。

**编号冲突调整（2026-12-24）**：评测分支原把 Web 搜索、Harness 评测、评测 Skill 和 Bot 集群工作流登记为 `AG-19` 至 `AG-22`；合入 `leeatMvp` 时 `AG-19`、`AG-20` 已由长期记忆与工具调用收束占用，因此四条需求分别顺延为 `AG-21` 至 `AG-24`。

**编号调整记录（2026-11-06）**：本节原先按调研文档的粗粒度分组编写 AG-01 至 AG-06，与 §5.3 的 8 条待实现清单不是一一对应。现按清单逐条拆分为 AG-01 至 AG-08，并补 AG-09 承接原 AG-04 中「上下文工程」一项，避免拆分时丢失。原编号与新编号的对应关系：

| 原编号 | 原需求 | 拆分去向 |
| --- | --- | --- |
| AG-01 | Agent Loop 与类型化工具协议 | AG-01（工具契约与执行器）、AG-02（多 Step 循环） |
| AG-02 | 执行边界与副作用治理：权限、审批、沙箱 | AG-03（审批与暂停恢复）、AG-04（沙箱） |
| AG-03 | Workspace 与 Artifact | AG-04（Workspace）、AG-07（Artifact 清单） |
| AG-04 | Step 检查点、审批恢复与上下文工程 | AG-03（审批恢复）、AG-05（检查点与接管）、AG-09（上下文工程） |
| AG-05 | Trace、Artifact 与 Eval | AG-07 |
| AG-06 | Skills、MCP 与 Multi-Agent | AG-06（编号不变，范围扩展为含 Subagent 与 Handoff） |

这些需求全部处于 `提案` 状态、无代码引用，因此拆分不产生歧义；若后续有任何文档或提交引用过旧编号，以本表为准。

### 3.8 数据与存储（D）

来源：[SQLite 全面迁移到 PostgreSQL 的条件调研](./research/2026-11-06-sqlite-to-postgresql-migration-conditions.md)。该文档只定义触发条件与前置条件，不包含迁移实现方案；在任一触发线成立前不进入设计。

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| D-01 | 数据存储从 SQLite 迁移到 PostgreSQL：明确触发条件、量化门槛与前置条件 | P2 | 提案 | [调研 §4 触发条件、§6 前置条件](./research/2026-11-06-sqlite-to-postgresql-migration-conditions.md)；结论为当前不迁移，任一触发线成立才启动评估 |

**触发线与前置条件摘要**（完整定义见调研文档，需求状态以本节表格为准）：

| 触发线 | 判定条件 |
| --- | --- |
| T1 访问形态 | 多进程/多实例同写一个库、库文件放共享存储、部署环境无持久本地盘 |
| T2 并发与延迟 | 持续并行写、写 p95 > 200 ms、`SQLITE_BUSY` 频繁出现（须在开 WAL 并放宽连接池后重测） |
| T3 规模与运维 | 库 > 2 GB、单表 > 500 万行、备份窗口 > 5 分钟、RPO < 5 分钟或 RTO < 1 分钟 |
| T4 能力缺口 | 需要 RLS/多租户、在线 DDL、只读副本、`SERIALIZABLE` 调参、`JSONB`/GIN、跨进程 advisory lock |
| T5 组织形态 | 需要独立 DBA、多环境实例或托管数据库服务 |

前置条件 P-01 至 P-06（方言收敛、时间规范化下沉、迁移账本解耦、事务语义显式化、双后端测试矩阵）见调研文档 §6，其中 P-01 至 P-04 可独立于迁移先行完成。

**已确认的现状事实**：当前连接池限制为 1 且未启用 WAL，数据库访问全局串行。任何"SQLite 性能不足"的判断在开启 WAL 并放宽连接池之前都不构成迁移理由。

### 3.9 文档与知识库（K）

来源：[应用内知识库调研](./research/2026-11-06-knowledge-base-research.md)。该调研以参考项目 wiki 的真实实现为对照基线，结论是当前不做知识库，但先把触发条件定死。

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| K-01 | 文档检索从 `LIKE` 子串升级为可扩展检索 | P1 | 提案 | [调研 §5 K-T1、§6.4](./research/2026-11-06-knowledge-base-research.md)；触发条件为文档数 > 500 或检索 p95 > 300 ms 或出现"同义不同词"的真实检索失败；第一步用 PostgreSQL `tsvector` + `pg_trgm`，不引入向量 |
| K-02 | Agent 知识操作的作用域锚定与审批分层 | P0 | 提案 | [调研 §3.1、§6.1](./research/2026-11-06-knowledge-base-research.md)；参考项目 ADR-0012 记录了「选中一句 → 删掉整篇」的真实事故，五条铁律可作为 AG-03 的硬约束 |
| K-03 | 文档失效内部链接检测 | P2 | 提案 | [调研 §6.5](./research/2026-11-06-knowledge-base-research.md)；扫描 `doc_nodes.content` 的内部链接，比对目标存在性，成本约一人天 |
| K-04 | 构建个人知识库：支持资料采集、结构化整理、检索，并可作为 Agent 上下文使用 | P1 | 已实现 | [独立知识库服务设计](./superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md)；[旧调研 §7](./research/2026-11-06-knowledge-base-research.md) 记录了此前暂缓结论，已被本条新需求取代 |
| K-05 | 知识检索增加质量控制、结果限流去重和低置信判定 | P1 | 已实现 | [RAG 检索质量设计 §5](./superpowers/specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md) |
| K-06 | 全文检索改为受控 AND 主路与分级兜底召回 | P1 | 已实现 | [RAG 检索质量设计 §6](./superpowers/specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md) |
| K-07 | 混合检索并行执行全文召回与查询向量化向量召回 | P1 | 已实现 | [RAG 检索质量设计 §7](./superpowers/specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md) |
| K-08 | 自然语言问句检索稳健性：清理问句填充短语、AND 主路只使用加权词元、严格阶段全零时才有受控 OR 末级兜底 | P1 | 已实现 | [问句召回与片段定位设计 §3-§4](./superpowers/specs/2026-12-21-craftingtable-knowledge-lexical-recall-design.md) |
| K-09 | 文本命中片段围绕加权词法覆盖最高的窗口截取，短 chunk 完整返回 | P2 | 已实现 | [问句召回与片段定位设计 §5](./superpowers/specs/2026-12-21-craftingtable-knowledge-lexical-recall-design.md) |
| K-10 | 可选 HTTP reranker：仅重排通过质量层的融合候选，失败保留本地排序并给出降级告警 | P1 | 已实现 | [Rerank 设计 §3-§6](./superpowers/specs/2026-12-22-craftingtable-knowledge-rerank-design.md) |

**K-01 的边界说明**：这条需求不是"做知识库"，只是"检索不被文档规模卡死"。

**K-04 的范围变更**：2026-12-13 用户明确提出"构建知识库"，取代旧调研 §7 的暂缓结论。K-04 目前只登记产品意图，知识库的边界（蒸馏页、图谱、外部数据源同步等）、数据模型、检索方案和 Agent 接入方式都要在实施前用新的调研与设计确认。

**与 AG-03 的关系**：K-02 是 AG-03 的前置约束，不是并列项。AG-03 设计工具审批时必须先确定作用域判定规则，否则写工具一上线就会重复参考项目的事故。

### 3.10 面试题与项目表达（I）

| 编号 | 需求 | 优先级 | 状态 | 调研 / 设计文档 |
| --- | --- | --- | --- | --- |
| I-01 | 建立面试题目录，围绕当前项目实际实现归档问题、回答与代码证据 | P2 | 已实现 | [面试题目录说明](./interview/README.md) |

## 4. 调研与设计文档绑定

正向索引在 §3 的表格里：每条需求指向支撑它的文档。这一节是反向索引：每份文档支撑了哪些需求。新增或更换调研文档时，两处都要改。

| 文档 | 类型 | 覆盖需求 | 状态 |
| --- | --- | --- | --- |
| [非 Agent 工作台需求调研](./research/2026-11-05-non-agent-workbench-requirement-research.md) | 调研 | T-01 至 T-11、S-01 至 S-06、N-01 至 N-04、A-01 至 A-07、Q-01 至 Q-05 | 已产出，需求待实现 |
| [今日服务端设计](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md) | 设计 | A-01、A-02、A-03 | 已实现 |
| [今日服务端实施计划](./superpowers/plans/2026-11-05-craftingtable-today-server.md) | 计划 | A-01、A-02、A-03 | 已交付 |
| [通用 Agent 调研与当前实现对比](./research/2026-11-06-general-agent-comparison.md) | 调研 | AG-01 至 AG-09 | 调研结论，未进入设计 |
| [AG-01 工具运行时深度调研](./research/2026-11-06-ag-01-tool-runtime-deep-dive.md) | 调研 | AG-01 | 已实现 |
| [参考项目 Coordinator 架构借鉴笔记](./research/2026-11-07-reference-project-coordinator-decomposition.md) | 调研 | AG-13 | 调研结论，后续再设计 |
| [Reasoning 展示交付说明](./handoffs/2026-11-05-craftingtable-agent-reasoning-handoff.md) | 交付说明 | AG-14 | Reasoning Markdown 已实现 |
| [Agent 内容回复渲染调研](./research/2026-12-04-agent-content-rendering-research.md) | 调研 | AG-14 | 已实现；采用 `react-markdown + remend` |
| [Agent 内容渲染设计](./superpowers/specs/2026-12-05-craftingtable-agent-content-rendering-design.md) | 设计 | AG-14 | 已实现；安全、流式、布局和验收边界均已交付 |
| [Agent 内容渲染实施计划](./superpowers/plans/2026-12-05-craftingtable-agent-content-rendering.md) | 计划 | AG-14 | 已交付；策略、rAF、渲染器、集成、性能与 E2E 全部完成 |
| [SQLite 迁移 PostgreSQL 条件调研](./research/2026-11-06-sqlite-to-postgresql-migration-conditions.md) | 调研 | D-01 | 调研结论，当前不迁移 |
| [测试策略调研](./research/2026-11-06-testing-strategy.md) | 调研 | Q-05、Q-06 | 调研结论，未进入设计 |
| [应用内知识库调研](./research/2026-11-06-knowledge-base-research.md) | 调研 | K-01、K-02、K-03 | 调研结论，当前不做知识库 |
| [独立知识库服务设计](./superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md) | 设计 | K-04 | 已实现 |
| [独立知识库服务实施计划](./superpowers/plans/2026-12-18-craftingtable-knowledge-base-service.md) | 计划 | K-04 | 已交付 |
| [RAG 检索质量设计](./superpowers/specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md) | 设计 | K-05、K-06、K-07 | 已实现 |
| [RAG 检索质量实施计划](./superpowers/plans/2026-12-21-craftingtable-knowledge-rag-quality.md) | 计划 | K-05、K-06、K-07 | 已交付 |
| [问句召回与片段定位设计](./superpowers/specs/2026-12-21-craftingtable-knowledge-lexical-recall-design.md) | 设计 | K-08、K-09 | 已实现 |
| [问句召回与片段定位实施计划](./superpowers/plans/2026-12-21-craftingtable-knowledge-lexical-recall.md) | 计划 | K-08、K-09 | 已交付 |
| [知识检索 Rerank 设计](./superpowers/specs/2026-12-22-craftingtable-knowledge-rerank-design.md) | 设计 | K-10 | 已实现 |
| [知识检索 Rerank 实施计划](./superpowers/plans/2026-12-22-craftingtable-knowledge-rerank.md) | 计划 | K-10 | 已交付 |
| [工作台布局与主题统一](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md) | 设计 | N-01、N-03、N-06、S-01、S-02 | 已实施 |
| [主导航品牌图标](./superpowers/specs/2026-12-03-craftingtable-navigation-brand-mark.md) | 设计 | N-05 | 已实施 |
| [Agent 设计](./superpowers/specs/2026-11-05-craftingtable-agent-design.md) | 设计 | AG 系列的现有基线 | 已确认 |
| [Agent SDK 与 npm 拆包设计](./superpowers/specs/2026-12-04-craftingtable-agent-sdk-design.md) | 设计 | AG-02、AG-10 | 设计基线已确认 |
| [Agent SDK 实施计划](./superpowers/plans/2026-12-04-craftingtable-agent-sdk.md) | 计划 | AG-02、AG-10 | 已交付 |
| [源码衍生 Runtime 与 Studio 设计](./superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md) | 设计 | AG-11、AG-12、AG-07 | AG-11 已实现；AG-16 在该架构内吸收 Vercel 源码机制；AG-12 Studio 与 AG-07 Eval 后续独立实施 |
| [源码衍生 Runtime 实施计划](./superpowers/plans/2026-12-04-craftingtable-agent-source-runtime.md) | 计划 | AG-11 | 已交付 |
| [Ask Question 设计](./superpowers/specs/2026-12-10-craftingtable-agent-ask-question-design.md) | 设计 | AG-15 | 已确认 |
| [Ask Question 实施计划](./superpowers/plans/2026-12-10-craftingtable-agent-ask-question.md) | 计划 | AG-15 | 已交付 |
| [源码对齐与工具调用硬化设计](./superpowers/specs/2026-12-11-craftingtable-agent-source-runtime-hardening.md) | 设计 | AG-16 | 已实现 |
| [源码对齐与工具调用硬化计划](./superpowers/plans/2026-12-11-craftingtable-agent-source-runtime-hardening.md) | 计划 | AG-16 | 已交付 |
| [Agent Generative UI 参考调研](./research/2026-12-16-agent-generative-ui-reference-research.md) | 调研 | AG-17 | 调研完成，已用于实现 |
| [ChatGPT Generative UI 交互测绘](./research/2026-12-17-chatgpt-generative-ui-interactions-report.md) | 调研 | AG-17 | 补充交互分层、宿主动作和未闭环边界 |
| [Agent Generative UI 设计](./superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md) | 设计 | AG-17 | 已实现 |
| [Agent Generative UI 实施计划](./superpowers/plans/2026-12-16-craftingtable-agent-generative-ui.md) | 计划 | AG-17 | 已交付 |
| [Generative UI 本地视图切换设计](./superpowers/specs/2026-12-17-craftingtable-agent-generative-ui-local-state-design.md) | 设计 | AG-18 | 已实现；白名单 `tabs` block |
| [Generative UI 本地视图切换计划](./superpowers/plans/2026-12-17-craftingtable-agent-generative-ui-local-state.md) | 计划 | AG-18 | 已交付 |
| [Agent 规划、会话记忆与上下文工程设计](./superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md) | 设计 | AG-09、AG-19、AG-28 | 已实现 |
| [Agent 规划、会话记忆与上下文工程计划](./superpowers/plans/2026-12-29-craftingtable-agent-planning-memory-context.md) | 计划 | AG-09、AG-19、AG-28 | 已交付 |
| [CraftingTable Personal Agent 市场对齐调研](./research/2026-12-29-personal-agent-market-alignment.md) | 调研 | AG-29 至 AG-35；相关 AG-03、AG-04、AG-05、AG-06、AG-19、AG-21、AG-28 | 调研完成，P0 设计已确认并出计划待实施；P1/P2 后续再设计 |
| [CraftingTable Personal Agent P0 设计](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md) | 设计 | AG-29、AG-30、AG-31、AG-32 | 已确认（2026-12-29）；AG-29、AG-30、AG-31 已实现，AG-32 按 worktree 实施 |
| [CraftingTable Personal Agent P0 实施计划](./superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md) | 计划 | AG-29、AG-30、AG-31、AG-32 | 执行中：AG-29、AG-30、AG-31 已实现，AG-32 待实施 |
| [工具调用收束设计](./superpowers/specs/2026-12-21-craftingtable-agent-tool-call-grouping-design.md) | 设计 | AG-20 | 已实现 |
| [工具调用收束计划](./superpowers/plans/2026-12-21-craftingtable-agent-tool-call-grouping.md) | 计划 | AG-20 | 已交付 |
| [Agent Harness 评测调研](./research/2026-12-23-craftingtable-agent-harness-evaluation-research.md) | 调研 | AG-22 | 调研完成，已形成设计与实现 |
| [Agent Harness 评测设计](./superpowers/specs/2026-12-23-craftingtable-agent-harness-eval-design.md) | 设计 | AG-22 | 已实现 |
| [Agent Harness 评测实施计划](./superpowers/plans/2026-12-23-craftingtable-agent-harness-eval.md) | 计划 | AG-22 | 已交付 |
| [Agent Harness 评测运营 Skill 设计](./superpowers/specs/2026-12-24-agent-harness-eval-operations-skill-design.md) | 设计 | AG-23 | 已实现；封装 `skills/agent-harness-eval/SKILL.md` |
| [Skills 与 ReAct 工具循环设计](./superpowers/specs/2026-12-04-craftingtable-agent-skills-react-design.md) | 历史设计 | AG-02、AG-10 | 已被 Agent SDK 设计取代 |
| [Skills 与 ReAct 工具循环计划](./superpowers/plans/2026-12-04-craftingtable-agent-skills-react.md) | 历史计划 | AG-02、AG-10 | 已冻结 |
| [Run 恢复 ADR](./architecture/ADR-001-agent-run-recovery.md) | 决策记录 | AG-05 | 已确认 |
| [设置持久化 ADR](./architecture/ADR-003-settings-persistence-boundary.md) | 决策记录 | S-06 | 已确认 |
| [设置持久化与偏好设计](./superpowers/specs/2026-12-22-craftingtable-settings-persistence-design.md) | 设计 | S-03、S-06 | 已实现 |
| [设置持久化实施计划](./superpowers/plans/2026-12-22-craftingtable-settings-persistence.md) | 计划 | S-03、S-06 | 已交付 |
| [工程化设计规范](./superpowers/specs/2026-11-05-craftingtable-engineering-design.md) | 规范 | Q-01、Q-05 及全部需求的流程约束 | 已确认 |
| [面试题目录说明](./interview/README.md) | 说明 | I-01 | 已实现 |

一份文档覆盖多个需求时，在单元格里用编号区间表示。需求被拆到新文档时，旧文档保留在表里并标注"已部分迁移"，方便追溯来源。

## 5. 已交付的里程碑

| 日期 | 里程碑 | 涉及需求 | 文档 |
| --- | --- | --- | --- |
| 2026-11-05 | 今日服务端契约：日期查询、固定宽度时间、软删与恢复 | A-01、A-02、A-03 | [设计](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)、[计划](./superpowers/plans/2026-11-05-craftingtable-today-server.md) |
| 2026-12-04 | Agent 迁移到 Vercel AI SDK，旧 Go 内嵌 Runtime 退出主路径 | AG-02、AG-10 | [设计](./superpowers/specs/2026-12-04-craftingtable-agent-sdk-design.md)、[计划](./superpowers/plans/2026-12-04-craftingtable-agent-sdk.md) |
| 2026-12-04 | Agent Runtime 迁移到 CraftingTable 自包含包，Vercel AI SDK 退出生产依赖 | AG-02、AG-10、AG-11 | [设计](./superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md)、[计划](./superpowers/plans/2026-12-04-craftingtable-agent-source-runtime.md) |
| 2026-12-04 | 工作台布局、主题系统与像素猫品牌组件落地 | N-01、N-03、N-05、N-06、S-01、S-02 | [工作台设计](./superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)、[品牌图标设计](./superpowers/specs/2026-12-03-craftingtable-navigation-brand-mark.md) |

## 6. 相关文档

- [非 Agent 工作台需求调研](./research/2026-11-05-non-agent-workbench-requirement-research.md)：T / S / N / A / Q 五个域的现状盘点与完整验收标准
- [今日服务端设计](./superpowers/specs/2026-11-05-craftingtable-today-server-design.md)：A-01 至 A-03 的契约与取舍
- [通用 Agent 调研](./research/2026-11-06-general-agent-comparison.md)：AG 需求的来源与差距分析
- [AG-01 工具运行时深度调研](./research/2026-11-06-ag-01-tool-runtime-deep-dive.md)：工具契约、执行、持久化、Provider 映射与首版范围
- [参考项目 Coordinator 架构借鉴笔记](./research/2026-11-07-reference-project-coordinator-decomposition.md)：中心调度与执行面的职责边界、可借鉴机制和本地拆分顺序
- [SQLite 迁移 PostgreSQL 条件调研](./research/2026-11-06-sqlite-to-postgresql-migration-conditions.md)：D-01 的触发条件、量化门槛与前置条件
- [测试策略调研](./research/2026-11-06-testing-strategy.md)：Q-05、Q-06 的边界覆盖方法、框架组织、书写规范与正确性验证
- [应用内知识库调研](./research/2026-11-06-knowledge-base-research.md)：K-01 至 K-03 的触发条件，以及参考项目 wiki 的可借鉴与不借鉴项；"当前不做知识库"属于历史结论，K-04 已作为新提案登记
- [独立知识库服务设计](./superpowers/specs/2026-12-18-craftingtable-knowledge-base-service-design.md)：K-04；定义来源权威边界、可扩展 SourceConnector、PostgreSQL tsvector + pgvector + RRF 混合 RAG、异步索引与降级、Agent 只读工具和云文件系统接入边界
- [Agent 设计](./superpowers/specs/2026-11-05-craftingtable-agent-design.md)：Agent 现有契约
- [Personal Agent 市场对齐调研](./research/2026-12-29-personal-agent-market-alignment.md)：六条市场路线、当前缺口、P0/P1/P2 路线与需求映射
- [Personal Agent P0 设计](./superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md)：AG-29 至 AG-32 的任务账本、对象入口、受控写操作与跨会话记忆设计
- [Personal Agent P0 实施计划](./superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md)：按 worktree 分需求实施的任务拆解、测试与合并门禁
- [工程化设计规范](./superpowers/specs/2026-11-05-craftingtable-engineering-design.md)：SDD 流程与边界规则
- [Agent 架构图](./architecture/README.md)
- [术语表](./glossary.md)
