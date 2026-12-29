# CraftingTable Personal Agent 市场对齐调研

日期：2026-12-29
分支：`leeatMvp`
基线：`f1abf50`
状态：调研完成，P0 设计已确认，实施计划已产出
关联需求：AG-29、AG-30、AG-31、AG-32、AG-33、AG-34、AG-35
相关需求：AG-03、AG-04、AG-05、AG-06、AG-19、AG-21、AG-28
P0 设计：[CraftingTable Personal Agent P0 设计](../superpowers/specs/2026-12-29-craftingtable-personal-agent-p0-design.md)
P0 实施计划：[CraftingTable Personal Agent P0 实施计划](../superpowers/plans/2026-12-29-craftingtable-personal-agent-p0.md)

## 1. 结论

### 1.1 市场已经越过“问答助手”

截至 2026 年底，代表性 Personal Agent 产品的竞争点已经从“回答得多好”转向五个方面：

1. **持续存在**：Agent 在用户不主动提问时也能继续工作，拥有自己的执行环境或后台任务。
2. **连续记忆**：跨会话、跨任务、跨入口保留偏好、决策和进行中的工作。
3. **主动推进**：生成简报、监控变化、发现逾期、跟进停滞事项，只在值得时打扰用户。
4. **真实行动**：读写应用、操作文件或浏览器、调用连接器，并交付可审阅的产物。
5. **信任与接管**：明确授权、动作前确认、执行日志、人工接管和可撤销边界。

这五点不是每个产品的相同实现，但已经成为 Personal Agent 的产品基线。只提供独立聊天页、等待用户逐轮输入、只能读取数据的产品，会被用户理解成“带记忆的聊天机器人”，而不是 Personal Agent。

### 1.2 CraftingTable 的现状

CraftingTable 已有较强的 Agent 底座：

- 自研 Agent Core、多 Step 工具循环和 ModelPort；
- Session、Run、Step、ToolInvocation 与 SSE 恢复；
- 工具、Skill、知识库只读检索、显式规划和上下文预算；
- `ask_question`、Generative UI 与受控本地视图切换；
- Today、Docs、知识库和设置四个本地工作台域；
- 本地 SQLite、本地优先和相对清楚的执行边界。

但从产品形态看，它仍然是一个**用户发起任务的 Agent 工作台**：

- Agent 是独立 `/agent` 页面，Today 条目和文档没有“交给 Agent”的自然入口；
- 工具主要读取 Today 和知识库，Agent 不能安全地写回 Today 或 Docs；
- 记忆是会话级 SQLite 记忆，不能形成跨会话的用户偏好和长期上下文；
- 显式计划只在一次 Run 的消息中生效，还没有承载持续工作的 Task 对象；
- 没有业务级定时、触发器、站内提醒或外部连接器；
- 工具审批、隔离执行和跨进程恢复仍处于提案或设计阶段。

### 1.3 推荐路线

不建议把 CraftingTable 做成“云端万能助理 + 大量连接器”的缩小版。更合适的定位是：

> **本地优先、用户拥有数据、过程可解释、动作可批准和撤销的个人事务代理。**

推荐按三个阶段推进：

| 阶段 | 目标 | 需求 |
| --- | --- | --- |
| P0 | 统一 Agent 身份与任务账本、上下文入口、受控写操作、跨会话记忆 | AG-29 至 AG-32 |
| P1 | 本地主动调度与站内提醒、只读外部连接器 | AG-33、AG-34；复用 AG-05、AG-21 |
| P2 | 隔离执行、MCP、跨设备连续性与可选加密同步 | AG-35；复用 AG-04、AG-06 |

首版最重要的不是增加更多工具，而是形成一条完整可信的闭环：

```text
从 Today 或 Docs 发起
  -> 建立持续 Task
  -> Agent 读取与规划
  -> 提出具体动作
  -> 用户批准
  -> 写入本地数据
  -> 展示结果并允许撤销
  -> 保存必要记忆和任务进度
```

这条链路成立后，CraftingTable 才具备继续做主动性和开放生态的产品基础。

## 2. 调研口径

本报告使用 2026-12-29 可访问的官方产品页、帮助中心和开发者文档，不依赖媒体转述。产品可用地区、套餐和预览状态会变化，本报告只把它们作为产品设计参考，不把它们当作 CraftingTable 已具备的能力。

调研采用目的抽样，覆盖六种代表性路线，不追求品牌穷尽：

- 平台型个人代理：OpenAI dots、Google Gemini agent、Anthropic Claude Duet；
- 工作任务型常驻代理：Microsoft Autopilot，原 Microsoft Scout；
- 执行与自动化型代理：Manus；
- 本地自托管开源代理：OpenClaw。

## 3. 市场共同结构

### 3.1 五种产品能力

| 能力 | 用户可感知的结果 | 关键设计问题 |
| --- | --- | --- |
| 持续存在 | 离开后仍继续，回来能看到进展 | Agent 在哪里运行，关闭设备后怎么办 |
| 连续记忆 | 不用反复解释，能接着之前的任务做事 | 记住什么、记多久、如何纠正和删除 |
| 主动推进 | 重要变化和下一步主动出现 | 何时提醒，如何避免打扰和误判 |
| 真实行动 | 不只给建议，而是完成可审阅的结果 | 能改什么，何时需要确认，失败如何恢复 |
| 信任与接管 | 知道 Agent 做了什么，随时能停下或接手 | 权限、身份、审批、审计、撤销和接管 |

### 3.2 关键产品转变

市场样本共同表明 Personal Agent 不只是把会话变长，而是增加了四个产品对象：

- **Agent 身份**：用户面对的是同一个助手，而不是每次新建一段无关联回答。
- **任务或项目**：工作跨越多轮对话、多次执行和多个产物。
- **连接与上下文**：偏好、文件、邮件、日历、聊天渠道和当前所在页面共同形成上下文。
- **动作与决定**：Agent 提出的写操作需要被预览、批准、拒绝、执行、审计或撤销。

因此，CraftingTable 对齐市场的重点不应是“再加一个记忆表”或“让模型多调用几个工具”，而是补齐这些产品对象及其闭环。

## 4. 市场样本

### 4.1 OpenAI dots

官方文档把 dot 定义为一个 always-on agent：它在用户的不同工具和项目之间持续推动工作，用户可在它工作时继续对话，它会在有结果或需要决定时主动联系用户。

关键事实：

- dot 运行在云端，有自己的电脑和浏览器，设备关闭后仍可继续；
- 可从 ChatGPT 移动端、桌面端、浏览器或 Slack 联系同一个 dot，切换入口不会重置记忆；
- 会使用当前对话、相关 ChatGPT memory 和自己保存的偏好、决定与进行中工作笔记；
- 可在后台并行处理多个事项，并根据进展决定暂停或唤醒，不必每次依靠固定日程；
- 用户可以打开 dot 的电脑并“Take over”，再交还控制；
- 读取已连接信息的研究动作默认只读，后续行动需要相应权限。

对 CraftingTable 的启示：

- “同一个助手”应比 Session 更稳定，任务和记忆需要独立于单次对话；
- 需要明确展示 Agent 正在做什么、等待什么、在哪里请求人工接管；
- 主动权要与可撤回的权限绑定，不能用“自主”作为跳过确认的理由。

### 4.2 Google Gemini agent 与 Personal Intelligence

Google 在 2026-12-14 发布的新 Gemini agent 把提问、持续计划和后台任务放进一个连续的 Agent 会话；Personal Intelligence 则连接用户选择的 Google 应用，让模型理解日程、偏好和持续计划。

关键事实：

- Agent 以连续线程记住上次停在哪里，后台任务可从 Agent 页面继续；
- 每天早上生成包含优先事项、日程冲突和收件箱更新的简报，白天只在值得提醒时提示；
- 可跨 Gmail、Calendar、Drive、Photos 等应用工作，后台网页任务运行在隔离虚拟机中；
- 用户可以在 Activity 中查看实时进展、接管屏幕，并以一键或语音确认发消息、购买等关键动作；
- 支持 Web、Android、iOS、macOS、Windows 以及 Gemini Live 语音入口。

对 CraftingTable 的启示：

- 主动服务应围绕“今天的优先事项”而不是随机推送；
- 任务日志、Activity 和人工接管应成为主界面的一部分；
- 连接器是上下文来源，不能替代清晰的权限和确认机制。

### 4.3 Anthropic Claude Duet 与 Cowork

Claude Duet 直接以“像给人发消息一样使用”的个人代理为产品形态；Cowork 则把多步骤知识工作、文件、浏览器、连接器和产物带入同一 Claude 体验。两者共享 Claude 账号下的记忆、Skills 和连接器。

关键事实：

- Duet 有主线程和不同主题频道，它们共享同一记忆；
- 拥有云端电脑，关闭应用后仍可继续；每个早晨发送当天摘要和前几个可开始步骤；
- Tasks 页集中展示用户与 Claude 共享的任务、待输入事项和历史；
- 支持连接器、插件、云端浏览器、提醒和重复例程；
- 发送邮件、付款等重要动作需要批准；Electron 支付流程按次授权并限制金额；
- 用户可查看、重置记忆，连接器也必须由用户主动建立，持续保留过去读取的信息。

对 CraftingTable 的启示：

- 需要用户可见的 Tasks，而不是把任务状态藏在会话标题里；
- 记忆管理必须是一等能力，不能只有模型内部读写工具；
- “提出动作 → 等待批准 → 完成结果”的交互卡比普通文本确认更明确。

### 4.4 Microsoft Autopilot，原 Microsoft Scout

Microsoft 把 Scout 归入 Autopilot 类别：始终在线、拥有独立身份、在用户和组织的权限政策下代表用户行动。官方页面现已提示 Microsoft Scout 更名为 Autopilot。

关键事实：

- 跨 Microsoft 365、桌面、Web、Teams、Outlook、OneDrive、SharePoint 的数据工作；
- 桌面应用把能力扩展到浏览器、本地资源和 MCP server；
- 主动协调会议时间、准备材料、识别交付风险，并根据 Work IQ 逐步理解用户工作方式；
- 每个 Agent 使用受治理的 Entra 身份，访问范围受批准，敏感动作可要求人工签核；
- Purview 敏感度标签和防泄漏策略在执行前生效；
- 该产品仍处于 Frontier/私有预览和实验性发布范围，且其技术路线包含 OpenClaw 开源基础。

对 CraftingTable 的启示：

- 即使是企业级产品，也把“Agent 自己的身份、可归因、最小权限、人工签核”放在自主行动之前；
- CraftingTable 是单用户本地产品，不需要先做企业身份系统，但不能跳过动作归因和审计。

### 4.5 Manus

Manus 侧重把任务执行、定时、事件触发和连接器组合成可检查的自动化工作流。

关键事实：

- 定时任务可在同一任务上下文中继续运行，也可每次创建独立任务；
- 可继承项目里的文件、连接器、技能、指令和输出标准；
- 自动化支持时间、应用事件、自定义条件和 Webhook 触发；
- 支持 Gmail、Outlook、Calendar、GitHub、Slack、Notion、Google Workspace 等连接器；
- 提供测试运行、执行日志、暂停编辑、失败后询问原因；
- 发送或发布前可要求批准，也可由用户对信任流程选择跳过确认。

对 CraftingTable 的启示：

- “在哪里运行、沿用哪份上下文、更新哪个产物”比单纯的定时表达式更重要；
- 自动化必须有执行记录、测试入口、暂停和失败恢复；
- P0 应先让一次任务可靠完成，P1 再做可重复的触发和调度。

### 4.6 OpenClaw

OpenClaw 代表本地自托管路线：一个运行在用户硬件上的 Gateway，把 WhatsApp、Telegram、Slack 等聊天入口连接到本地 Agent。

关键事实：

- 支持把多个聊天渠道接入本地 Gateway；
- 工作区文件承载 Agent 指令和记忆，如 `AGENTS.md`、`SOUL.md`、`USER.md` 与可选 `MEMORY.md`；
- 默认 Heartbeat 每 30 分钟运行一次，定期任务通过 Cron 或工具管理；
- Agent 可在本机运行命令、读写工作区并通过已连接渠道发送消息；
- 文档反复强调 allowlist、专用账号、工作区限制和信任建立前关闭 Heartbeat。

对 CraftingTable 的启示：

- 本地优先路线有真实市场空间，不需要先把自己变成云 SaaS；
- 本地运行不等于安全，主动模式和主机写权限需要更保守的默认值；
- CraftingTable 的优势可以是更结构化的 Today/Docs/知识库和更清晰的 UI，而不只是复制一个通用本地终端 Agent。

### 4.7 样本对照

| 样本 | 持续存在 | 连续记忆 | 主动推进 | 真实行动 | 信任与接管 | 最值得借鉴 |
| --- | --- | --- | --- | --- | --- | --- |
| OpenAI dots | 云端常驻 | 是 | 是 | 云电脑、浏览器、连接器 | Take over、权限 | 同一助手跨入口与主动回来 |
| Gemini agent | 连续 Agent 线程 | 是 | 晨报与提醒 | 跨 Google 应用和网页 | Activity、确认、隔离 VM | 以当天事务为中心 |
| Claude Duet | 云电脑、离线继续 | 是 | 晨报、例程、跟进 | 连接器、浏览器、产物 | Tasks、审批、记忆管理 | 任务页与动作前批准 |
| Microsoft Autopilot | 常驻后台 | Work IQ | 协调、风险识别 | M365、本地、浏览器、MCP | 独立身份、签核、策略 | 自主行动前先治理 |
| Manus | 调度与后台执行 | 同任务/项目上下文 | 定时、事件、Webhook | 连接器、云电脑、产物 | 日志、批准、测试运行 | 自动化上下文与可检查运行 |
| OpenClaw | 自托管 Gateway | 本地工作区文件 | Heartbeat、Cron | 命令、文件、聊天渠道 | allowlist、workspace-only | 本地优先与保守默认值 |

## 5. CraftingTable 当前基线

本节是 2026-12-29 对 `leeatMvp` 基线 `f1abf50` 的静态代码与文档审计。本轮未执行运行时测试，因此不报告未重新运行的通过数量，也不把没有代码证据的能力视为已存在。

### 5.1 已具备的基础

| 能力 | 当前实现 |
| --- | --- |
| Agent 运行时 | 自研 Agent Core、工具循环、ModelPort、Skills、显式计划、上下文预算 |
| 持久化 | Session、Message、Part、Run、Step、ToolInvocation、Event 和会话记忆写入本地 SQLite |
| 恢复 | 浏览器刷新和短时断线可恢复同一 Run；Gateway 重启会收敛未完成 Run 为 `interrupted` |
| 交互 | 流式 Markdown、Reasoning、`ask_question`、Generative UI、受控本地 tabs |
| 业务工具 | `today_search`、`today_get_item`、`today_summary`、`knowledge_search`、`knowledge_list` |
| 记忆工具 | 当前会话内 `memory_write`、`memory_search`、`memory_delete` |
| 知识库 | 独立服务、PostgreSQL 全文与 pgvector 混合召回、rerank、文档来源同步 |
| 工作台 | Today 今日事务、Docs 文档编辑、Agent 独立工作区、设置和主题系统 |

### 5.2 关键缺口

| 缺口 | 当前事实 | 产品后果 |
| --- | --- | --- |
| 独立 Agent 页面 | `/agent` 是独立入口；Today 和 Docs 只有最近会话入口，没有对象级上下文入口 | 用户必须离开当前事务并重新解释背景 |
| 主要只读工具 | Agent 可读 Today 和知识库，可写会话记忆，但没有 Today/Docs 业务写工具 | Agent 能建议，不能安全完成工作 |
| 无任务对象 | Session、Run 和消息内 Plan 已存在，但没有跨 Run 的 Task/Project | 计划结束后进度难以持续，用户看不到“正在推进什么” |
| 会话级记忆 | `agent_memories.session_id` 非空，召回按当前 Session | 新对话不会自然继承跨任务偏好，用户也不能集中管理 |
| 缺少审批闭环 | `ask_question` 适合澄清，不是动作批准；AG-03 仍为提案 | 引入写操作后无法做到预览、拒绝、恢复和撤销 |
| 缺少主动运行 | 当前没有业务级调度器、触发器或站内提醒 | 用户不在对话中时，Agent 不会发现或推进事项 |
| 缺少外部上下文 | AG-21 Web 搜索、AG-06 MCP 和外部连接器均未实现 | 无法比对市场价格、处理邮件或读取外部日历 |
| 执行边界未落地 | AG-04 沙箱、AG-05 检查点仍为提案 | 不宜直接开放 Shell、文件系统或浏览器执行 |

### 5.3 不应误判为“已经对齐”的部分

- **AG-19 已实现**只表示会话级记忆基线完成，不等于跨会话 Personal Memory 完成。
- **AG-28 已实现**只表示单次 Run 有显式计划和状态展示，不等于持续 Task 账本完成。
- **知识库已实现**只表示文档检索能力强，不等于个人偏好、行为和长期任务记忆完成。
- **AG-22 评测已实现**能提高 Harness 质量，但不能替代产品层的任务、审批和记忆能力。
- **AG-24 Bot 集群**是专业任务协同能力，不是普通用户 Personal Agent 的主线。

## 6. 对齐原则

### 6.1 做本地可信代理，不做云端助理复刻

CraftingTable 的差异化不是连接器数量或云电脑规模，而是：

- 本地数据权威和用户拥有；
- Today、Docs、知识库之间更深的领域耦合；
- 每个引用、计划和动作都能回到来源；
- 用户明确批准后才修改业务数据；
- 不把用户数据静默发送到外部服务。

### 6.2 自主行动前先补齐治理

市场样本普遍在开放行动前具备权限、身份、审计或人工接管。CraftingTable 不能先开放写工具再补安全。P0 的安全顺序必须是：

```text
明确动作类型
  -> 预览具体变化
  -> 用户批准
  -> 幂等执行
  -> 展示结果
  -> 可撤销并保留审计
```

### 6.3 不把 P1、P2 塞进 P0

P0 不做外部连接器、Web 搜索、MCP、Shell、浏览器、云调度和多 Agent。P0 先把本地工作闭环做对：

- 用户能从一个真实事务或文档开始；
- Agent 能持续承载这个目标；
- Agent 能提出并执行有限的本地写操作；
- 用户能批准、拒绝、查看、撤销；
- 必要信息能跨会话以正确作用域延续。

## 7. 路线与需求映射

| 优先级 | 工作流 | 用户结果 | 需求 | 依赖 |
| --- | --- | --- | --- | --- |
| P0 | 统一 Agent 与持续任务账本 | 用户看到“我的 Agent”和正在推进的任务，任务跨 Run 保留上下文和进度 | AG-29 | AG-28 |
| P0 | Today / Docs 上下文入口 | 从具体事项或文档发起任务，自动带上下文，不重复解释 | AG-30 | AG-29 |
| P0 | 受控本地写操作 | 提出、预览、批准、执行、撤销 Today/Docs 变更 | AG-31 | AG-03、AG-29 |
| P0 | 跨会话个人记忆 | 偏好和事实按全局、任务、会话作用域召回，可由用户管理 | AG-32 | AG-19 |
| P1 | 本地主动运行与站内提醒 | 启动补跑、定时规则、触发器和待处理收件箱 | AG-33 | AG-05、AG-29 |
| P1 | 只读外部连接器 | 在最小权限下读取日历、邮件或本地目录作为任务上下文 | AG-34 | AG-32、AG-33 |
| P2 | 跨设备连续性与可选同步 | 本地仍为权威，其他设备可查看和接管任务 | AG-35 | AG-05、AG-29 |

已存在需求不重复登记：

- AG-03 继续承接通用工具审批、权限策略和暂停恢复；AG-31 只定义 P0 本地写动作子集。
- AG-04 继续承接隔离 Workspace、Shell、浏览器和沙箱；P0 不开放这些执行面。
- AG-05 继续承接 Step Checkpoint 和跨进程恢复；P0 不承诺 Gateway 重启后自动继续动作。
- AG-06 继续承接 MCP、Subagent 与 Multi-Agent；P0 不做生态扩展。
- AG-19 已有会话级基线；AG-32 只登记跨会话、分域和用户可管理的增量。
- AG-21 继续承接 Web 搜索；AG-34 只登记外部只读连接器。
- AG-28 已有 Run 内计划；AG-29 只登记跨 Run 的持续任务对象。

## 8. 风险与反证

| 风险 | 可能表现 | 控制方式 |
| --- | --- | --- |
| 把聊天都变成任务 | 任务列表迅速堆积，用户更焦虑 | 只有显式委托或从 Today/Docs 发起才创建 Task；普通问答保持聊天 |
| 记忆越权 | 某任务的敏感事实进入全局画像 | 默认只写会话级；任务级和全局级必须用户批准或手动添加 |
| 主动变打扰 | 提醒过多，用户关闭整个能力 | P0 不做主动推送；P1 先从明确规则、站内收件箱和可调频率开始 |
| 虚假自主 | 页面关闭或进程重启后仍声称会执行 | UI 明示本地运行边界；Gateway 重启后未批准动作不执行 |
| 动作误写 | 模型基于旧版本覆盖文档或改错 Today 条目 | 执行前预览、版本前置条件、冲突不覆盖、幂等和撤销 |
| 范围失控 | P0 同时引入调度、连接器、浏览器和 MCP | 严格使用非目标清单，先证明本地任务闭环 |

## 9. 评估指标

P0 不以“回复更像人”为唯一指标，建议同时观察：

- **任务完成**：由 Today/Docs 发起的 Task 中，最终被用户接受并完成的比例；
- **闭环率**：提出动作后成功完成“批准 → 执行 → 结果确认”的比例；
- **信任质量**：未授权写入次数、拒绝后误重试次数、冲突覆盖次数、撤销成功率；
- **连续性**：新会话正确召回全局或任务记忆的比例，用户纠正和删除记忆的比例；
- **上下文效率**：从对象发起任务后，用户额外补充背景的轮次和字符数；
- **打扰成本**：P1 引入主动能力后，提醒打开率、采纳率和关闭率。

## 10. 官方来源

- [OpenAI: Meet dots](https://learn.chatgpt.com/docs/dots)
- [Google: Meet the new Gemini agent](https://blog.google/innovation-and-ai/products/gemini-app/new-gemini-agent/)
- [Google: Gemini introduces Personal Intelligence](https://blog.google/innovation-and-ai/products/gemini-app/personal-intelligence/)
- [Anthropic: Get started with Claude Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)
- [Anthropic: Claude Cowork](https://claude.com/product/cowork)
- [Microsoft: Introducing Microsoft Scout](https://www.microsoft.com/en-us/copilot/blog/2026/06/02/introducing-microsoft-scout-your-always-on-personal-agent/)
- [Manus: Scheduled Tasks 2.0](https://manus.im/zh-cn/blog/manus-schedules)
- [Manus: Workflow automations](https://manus.im/zh-cn/features/automations)
- [OpenClaw: Personal assistant setup](https://docs.openclaw.ai/zh-CN/start/openclaw)
