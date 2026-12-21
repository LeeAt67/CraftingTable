# CraftingTable

CraftingTable 是一个单用户个人事务工作台。当前仓库使用 React、TypeScript、Vite、ShadcnUI、Zustand、私有 Agent Gateway 和 Go 模块化单体后端；运行数据保存在本地 SQLite。

`leeat` 是当前唯一用户的标识，不作为项目名、产品名或领域模型前缀。

## 当前范围

- 今日时间流和快捷待办。
- 自动、浅色、深色三种模式和六套主题色，主题选择在同一浏览器中持久化。
- Agent 会话工作区：新对话直接进入会话，侧栏展示最近会话、流式消息、可折叠 Reasoning 和像素猫状态图标。
- 文档工作区：`/docs` 在首页正文提供目录树、Markdown 编辑、自动保存、服务端标题搜索和 Markdown 导入导出，正文保存在本地 SQLite。
- 统一工作台布局：264–280px 宽侧栏、48px 顶栏、页面上下文区和小于 768px 时的侧栏抽屉。

今日接口支持按本地日查询：`GET /api/v1/today?date=YYYY-MM-DD&tz=IANA`。`date` 缺省为 `tz` 下的今天，`tz` 缺省为服务端本地时区（deprecated）。日界按该时区的本地零点计算，夏令时切换日按真实长度（23 或 25 小时）。

`items` 的时间列统一为固定宽度 UTC 文本 `YYYY-MM-DDTHH:MM:SS.sssZ`。SQLite 的 TEXT 列使用 BINARY collation，只有固定宽度才能保证字符串排序等价于时间排序；迁移 `004_item_deletion_and_time.sql` 负责把旧数据规范化，并在无法解析时拒绝启动而不是静默丢失。

删除采用软删除：`POST /api/v1/item/delete` 写入 `deleted_at` 墓碑，重复删除返回首次墓碑时间戳，从未存在返回 `NOT_FOUND`。已删除条目不会再出现在列表，也不能被 `update`、`complete`、`uncomplete` 修改；`POST /api/v1/item/restore` 清除墓碑并保留原 `id`、分类与完成状态。墓碑为后续跨端增量同步预留。

Agent 的唯一运行链路是 `React -> Agent Gateway -> CraftingTable Agent Core -> Model Adapter -> Provider HTTP API`，持久化继续经由 Go Store Adapter。模型 API Key 只由 Agent Gateway 读取，Go 服务不调用模型；Session、Message、Part、Run 和生命周期事件仍以 SQLite 为事实源，Gateway 通过内部 API 持久化，不直接访问数据库。

迁移说明（2026-12-04）：早期基于 Vercel AI SDK `ToolLoopAgent`、`useChat` 和 `createAgentUIStreamResponse` 的运行路径已移除，Gateway 不再读取 `AGENT_RUNTIME`。Vercel AI SDK 源码与公开行为仅保留在 `third_party/vercel-ai` 的来源记录、兼容性调研和许可证说明中，不进入最终运行时依赖。

浏览器只访问 `/api/agent/*`。刷新页面时先通过 Session Detail 恢复历史，再通过 Gateway 的活动 Run Journal 重放或等待最终历史；客户端断线不会终止 Run。Gateway 重启时会把无法继续的进行中 Run 标记为 `interrupted`。

创建会话、发送消息和重试都使用持久化 `clientRequestId`。相同请求标识和相同摘要再次提交时，运行中的 Run 返回 `AGENT_SESSION_BUSY`，已终态的 Run 返回 `AGENT_REQUEST_ALREADY_PROCESSED`；相同标识对应不同内容时返回 `AGENT_REQUEST_ID_CONFLICT`。幂等重放不会重新启动或终结原 Run。

自动化测试默认不调用真实模型。Vitest 使用可控 Fake Model；默认 Playwright 同时启动 Go API、Agent Gateway、Web 和 loopback OpenAI-compatible Fake Provider，覆盖新的默认链路。真实模型验收通过 `pnpm test:e2e:real` 显式运行，配置只进入 Gateway。

相关文档：

- [领域词汇表](GLOSSARY.md)
- [技术术语表](docs/glossary.md)
- [问题索引](issues/README.md)：当前已确认的缺陷；修复前先看这里
- [需求索引](docs/requirements.md)：全仓库唯一的需求清单，新需求先登记在这里
- [工作台布局与主题统一](docs/superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)
- [主导航品牌图标](docs/superpowers/specs/2026-12-03-craftingtable-navigation-brand-mark.md)
- [通用 Agent 调研与当前实现对比](docs/research/2026-11-06-general-agent-comparison.md)
- [AG-01 工具运行时深度调研](docs/research/2026-11-06-ag-01-tool-runtime-deep-dive.md)
- [工程化设计规范](docs/superpowers/specs/2026-11-05-craftingtable-engineering-design.md)
- [Agent 设计](docs/superpowers/specs/2026-11-05-craftingtable-agent-design.md)
- [Agent 持久化与恢复设计](docs/superpowers/specs/2026-11-05-craftingtable-agent-persistence-recovery-design.md)
- [Agent 流协议状态机设计](docs/superpowers/specs/2026-11-05-craftingtable-agent-stream-state-machine-design.md)
- [文档工作区设计](docs/superpowers/specs/2026-11-05-craftingtable-documents-design.md)
- [Agent Reasoning 展示设计](docs/superpowers/specs/2026-11-05-craftingtable-agent-reasoning-display-design.md)
- [Agent Reasoning 交接文档](docs/handoffs/2026-11-05-craftingtable-agent-reasoning-handoff.md)
- [Agent 架构图](docs/architecture/README.md)
- [Agent SDK 与 npm 拆包设计](docs/superpowers/specs/2026-12-04-craftingtable-agent-sdk-design.md)
- [Agent SDK 实施计划](docs/superpowers/plans/2026-12-04-craftingtable-agent-sdk.md)
- [源码衍生 Runtime 与 Studio 设计](docs/superpowers/specs/2026-12-04-craftingtable-agent-source-runtime-design.md)
- [源码衍生 Runtime 实施计划](docs/superpowers/plans/2026-12-04-craftingtable-agent-source-runtime.md)
- [非 Agent 工作台需求调研](docs/research/2026-11-05-non-agent-workbench-requirement-research.md)
- [今日服务端设计（非 Agent）](docs/superpowers/specs/2026-11-05-craftingtable-today-server-design.md)
- [早期个人工作台设计（已取代）](docs/superpowers/specs/2026-11-04-leeat-personal-workbench-design.md)
- [旧 Agent 工作区设计（已取代）](docs/superpowers/specs/20261104LeeatAgentWorkspaceDesign.md)

## 设计基线

两份核心设计状态为“已确认”，实施状态为“分阶段落地”。规范始终保留最高目标；阶段划分只决定交付顺序，不降低契约、安全、恢复和验收标准。

- 平台顺序：Desktop -> Web -> 手机。
- 前端：React、TypeScript、Vite、ShadcnUI、Zustand、MVC。
- 后端：Go 1.26 模块化单体，标准库 `net/http`，Desktop 使用 SQLite，Web 存储和横向扩展方案在进入 Web 实施前通过架构决策记录确定。
- Agent：CraftingTable 的 `agent-core` 提供 ReAct 多 Step 循环，`agent-model` 提供 Provider 归一化，`agent-react` 消费项目自有 `AgentEvent` SSE；Skill、工具治理、审计、持久化端口和 Gateway 仍由项目维护。
- 架构采用策略：目标架构完整采用，系统能力渐进落地；规范不因 MVP 缩水，也不提前复制外部项目的全部技术栈和进程拓扑。
- 前端 Model 边界返回 `Result<T>`，Zustand 是业务状态唯一事实源。
- Vercel AI SDK 不是 Agent 生产运行时依赖；其源码、许可证和公开行为只作为来源记录、测试对照与设计参考。
- 可发布包按职责拆分：`agent-protocol`、`agent-sse`、`agent-model`、`agent-core`、`agent-tools`、`agent-skills`、`agent-observability` 和 `agent-react`；`agent` 保留持久化、审计与策略类型，Gateway 保持私有。
- React 页面通过 `@craftingtable/agent-react` 消费项目自有 `AgentEvent` SSE，业务状态仍由 Zustand 管理。
- UI 基线使用统一宽侧栏、48px 顶栏、语义 Token 和 `src/components/icons` 下的 React SVG 组件；具体规则以工程化设计规范 §11 为准。
- 主题模式固定为 `auto | light | dark`，强调色固定为蛋黄、虾仁、抹茶、天青、藕荷和石墨六套；顶栏与设置页必须复用同一套外观控件。
- 开源项目采用原则：Vercel AI SDK、内部参考项目和 `aisdk-go` 只作为设计与测试参考，不进入生产依赖。吸收后的实现必须用 CraftingTable 自己的类型、错误模型、Adapter 和测试重新表达，不直接移植其对话层、业务层或完整 Agent 架构。
- 只有职责单一且不拥有业务语义的通用工具包可以直接依赖，例如 `eventsource-parser` 用于 SSE 清理、`lodash` 用于通用数据操作。项目自己维护 HTTP Transport、协议子集映射和领域消息 Adapter。
- Agent 前端由 `agentTransport.ts`、`agentStreamProtocol.ts` 和 `apiAgentModel.ts` 分层处理流；`eventsource-parser` 只负责 SSE 分帧，不承担消息状态或领域语义。
- 开发流程遵循 SDD：先更新设计与实施计划，再写失败测试和最小实现；未完成文档评审的变更不进入生产代码。
- 产品行为、API、契约和桌面验收测试统一位于 `tests/e2e`。
- Web 身份、多端同步、多实例租约、可恢复流和 Redis 职责必须在对应架构决策门完成后才能进入生产实现。

## 后续计划：Agent Run 恢复与 Redis

状态：单进程浏览器刷新恢复已实现；跨进程恢复和 Redis 职责必须完成方案对比后再进入生产实现。

当前实施阶段的执行边界：

- 浏览器断开不会自动终止服务端正在执行的 Run。
- 页面刷新或短暂断线时，前端使用 `runId + lastSequence` 恢复同一 Run 的 SSE 订阅。
- 实时 Event Journal 超过 8 MiB 后关闭；客户端重新读取 Session 详情并以数据库终态对账。
- 服务端进程重启后，遗留的 `running` Run 标记为 `interrupted`。
- 不自动恢复原 Run；用户重试时创建新的 Run，并保留原助手消息和历史 Run。
- 已保存的 Message、MessagePart、Step 和 RunEvent 保留，不删除执行历史。

后续需要重新比较以下四种恢复层级，再决定是否升级：

1. 标记为 `interrupted`，由用户手动重试并创建新 Run。
2. 使用队列检测 stalled Run，从头重新执行任务。
3. 按 Step 保存检查点，从最后一个可靠边界继续原 Run。
4. 接入 Temporal、Inngest 等持久化执行引擎，通过事件历史或检查点恢复。

Redis 是后续确定要接入的基础设施，但不在此刻预设职责和方案。流式事件缓存、可恢复流、任务队列、租约、限流和缓存等候选用途，需要在接入前单独调研、对比并决策。

## 后续计划：独立 Agent Evaluation Platform

状态：已规划，暂不实施。

Agent 能力评测将作为独立项目推进，项目名暂定为 `craftingtable-agent-eval`。评测平台需要支持 SWE-bench、个人 Agent 场景、Skills、MCP、安全评测和多 Agent 编排评测。

评测平台独立立项的原因：

- SWE-bench 依赖 Python、Docker、镜像缓存和大体积日志。
- 评测会执行不可信仓库代码，需要独立的资源限制和沙箱。
- 评测任务运行时间长，不应与工作台 API 共用进程和数据库。
- 评测平台的发布节奏、依赖和运行环境与工作台不同。

### 平台边界

评测平台采用独立代码库和独立部署，内部仍是模块化单体。核心边界如下：

- `BenchmarkAdapter`：把 SWE-bench、个人事务、Skills 和 MCP 场景转换为统一评测任务。
- `CandidateAdapter`：通过 HTTP、CLI 或容器启动被测 Agent。
- `Grader`：执行官方测试、状态断言、轨迹检查、安全断言、LLM Judge 或人工评分。
- `Trace` 和 `Artifact`：作为平台长期保存的核心资产。
- `Experiment` 和 `Baseline`：用于版本比较和回归门禁。

平台上不复制工作台业务状态，也不共用工作台数据库。

### 工作台后续预留

开始建设评测平台前，工作台只需要逐步补齐：

- 无头 Agent Run 入口，可启动、查询、取消并获取结果。
- 统一 `runId`、`traceId` 和 Attempt 关联关系。
- `AgentRun`、`AgentStep`、工具调用、MCP 调用和子 Agent 调用记录。
- Patch、文件、测试日志和最终输出等 Artifact 清单。
- 模型、Prompt、Skill、Tool Schema 和 MCP Server 版本信息。
- Trace 数据脱敏和密钥隔离。

评测数据不进入前端 Zustand。Zustand 只保存工作台会话和 UI 状态。

### 实施顺序

1. 完成并稳定当前工作台和单 Agent 会话能力。
2. 工作台增加无头 Agent Run、Trace 和 Artifact 契约。
3. 新建 `craftingtable-agent-eval`。
4. 首先接入 SWE-bench 官方 Harness。
5. 接入 CraftingTable 个人事务 Agent 和内部回归数据集。
6. 增加 Skills、MCP、安全和多 Agent 编排评测。
7. 最后建设评测 Web UI、实验比较和排行榜。

本阶段不创建评测平台代码、数据库、页面或路由。

## 开发命令

```text
1. pnpm install
2. Copy-Item .env.example .env.local
3. 在 .env.local 中填写 Gateway 的模型配置和内部令牌
4. pnpm dev
5. Go API: http://127.0.0.1:3001
6. Agent Gateway: http://127.0.0.1:3002
7. Web: http://127.0.0.1:5173

pnpm typecheck
pnpm test
pnpm test:go
pnpm test:e2e
pnpm test:e2e:real
pnpm build
```

`.env.local` 已被 Git 忽略，`.env.example` 只保留非敏感默认值。开发模式通过 `go run ./server/cmd/craftingtabled -env-file=.env.local` 启动后端；需要无网络调试时，可在本地环境显式设置 `VITE_AGENT_SOURCE=fake`。

Agent 会话、消息、片段和 Run 保存在本地 SQLite。浏览器刷新和短暂断线恢复已支持；如果 Gateway 重启，无法继续的 Agent Run 会变为 `interrupted`，不会伪造或重放已经丢失的 token。Electron IPC、身份系统、多实例租约和生产级跨进程恢复仍属于后续实施阶段。
