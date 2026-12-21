# CraftingTable 独立知识库服务设计

日期：2026-12-18
状态：已确认
关联需求：[K-04](../../requirements.md)
参考依据：外部知识库服务的通用设计模式（只保留架构结论，不记录内部项目名、路径、域名、模型标识或提交号）
相关设计：[CraftingTable Agent 设计](./2026-11-05-craftingtable-agent-design.md)

## 1. 意图

CraftingTable 的 Documents 已经能保存、整理和按标题检索 Markdown 文档，但还有三件事做不到：

1. 用户无法根据正文内容找回资料。现在的搜索只匹配 `doc_nodes.title`。
2. Agent 看不到用户长期保存的资料，只能处理 Today 数据，不能把个人文档作为回答依据。
3. 资料以后不只存在于 CraftingTable 的本地 Documents，还会进入云文件系统；检索层不能绑定当前 `doc_nodes` 或本地路径。

K-04 要补的是“资料成为可检索知识，并能给 Agent 提供 RAG 证据”的能力，不是再造一个在线文档产品。Documents 仍然负责编辑、目录结构和正文权威；未来的云文件系统仍然是它自己的文件权威。知识库服务通过 connector 读取来源，维护可重建的 chunk、全文索引和向量索引，并返回带来源的证据。Agent 负责把证据组装成回答，知识服务不内置第二次生成模型。

## 2. 目标与边界

### 2.1 首版目标

- Documents 中的 Markdown 文档自动进入个人知识库，不需要用户重复上传。
- 内容来源通过 connector 抽象。首版实现 Documents connector；云文件系统 connector 以后通过同一契约接入，不改检索 API、chunk 模型或 Agent 工具。
- 新增、保存、重命名、移动和删除最终都能反映到索引，服务暂时离线也不会阻断来源保存。
- 检索采用 RAG 混合召回：PostgreSQL 全文召回与 `pgvector` 向量相似度并行召回，再用 Reciprocal Rank Fusion 合并，支持中文、英文和语义相近查询。
- 向量化是异步派生任务，全文索引不必等待 Embedding 就绪；Embedding 不可用时仍可退化为关键词检索，不能退化成整体不可用。
- 检索结果可追溯到来源类型、来源 ID、标题、路径、来源版本、更新时间和具体 chunk。
- 服务状态可见：待同步、处理中、就绪、失败可以区分，失败可重试。
- chunk、全文索引和向量都是派生数据，可以从来源重新抓取后重建；知识服务不成为原始文件或 Markdown 正文的另一份权威。
- CraftingTable 现有文档搜索升级为内容检索，并在知识服务不可用时退回标题检索。
- Agent 通过只读工具检索知识；检索失败不能被解释为“没有相关资料”。

### 2.2 非目标

- 不做新的知识文档编辑器，不迁移 `doc_nodes`，不让知识服务成为正文的另一份权威。
- 不做 LLM 蒸馏、实体抽取、知识图谱、自动摘要，也不在知识服务里再调用一个生成模型回答用户；生成由现有 Agent 完成。
- 基础检索不依赖 cross-encoder reranker；显式配置可选 HTTP reranker，失败时保留本地排序。首版不做多模态图片/音视频 Embedding。
- 首版实际落地的来源只有 Documents，包含通过 Documents 导入的 Markdown；云文件系统接入先固定 connector 契约和测试替身，具体云厂商 SDK 不在首批实现里。
- 不接 Git、会议、网页抓取或任意本地目录的递归扫描。
- 不做多知识库、多租户、成员权限、协同编辑和跨工作区隔离。
- 不做 Agent 写知识库、纠错流、审批流或自动记忆。Agent 长期记忆属于 AG-19，与本服务分开。
- 不改变 Agent Run、ToolInvocation、SSE、MessagePart 或数据库迁移语义。

### 2.3 反目标

- 浏览器不能直接持有服务令牌或访问知识服务端口。
- 知识服务不能直接打开 CraftingTable 的 SQLite 文件。
- Documents 保存成功不能取决于知识服务是否在线。
- 服务超时、索引未完成或部分文档失败时，不能返回看似正常的空结果。
- Embedding provider 失败不能让已经可用的全文检索一起失败，也不能把缺向量伪装成完整混合检索。
- 知识服务不能假设来源是本地文件、`doc_nodes` 行或某个固定云厂商对象；这些差异只能存在于 connector 中。
- 没有显式配置 Embedding provider 时，不能静默把用户内容发送到外部服务。
- 模型生成的查询不能直接拼成 PostgreSQL `tsquery` 表达式，文档正文也不能被当成可执行指令。

## 3. 方案选择

### 3.1 考虑过的路线

| 路线 | 做法 | 结果 |
| --- | --- | --- |
| A. 增强 Documents 内部搜索 | 在现有 `docs` 模块里加 chunk 和 FTS | 简单，但索引生命周期、任务和查询会重新耦合进正文服务，无法独立重建或演进 |
| B. CraftingTable 后端内的知识模块 | 仍在 `server/internal` 增加业务模块 | 边界清楚一些，但仍是同一进程和同一个数据库，异步索引失败会影响主服务运维 |
| C. 独立知识服务 | 独立进程、独立 PostgreSQL 数据库、HTTP 契约 | 隔离正文写入与索引生命周期，允许独立重建、使用 pgvector 和以后增加新检索路线；需要多做服务配置和集成测试 |
| D. 直接适配大型企业知识平台 | 把 CraftingTable 接到完整企业知识平台 | 需要 ES、对象存储、图计算和多租户身份体系，远超单用户应用需要 |

### 3.2 已选路线

采用 **C. 独立知识服务**。代码放在本仓库的 `services/knowledge/`，使用独立 Go module、可执行文件和独立的 PostgreSQL 数据库，向量使用 `pgvector` 扩展，不导入根模块的 `server/internal/**`。CraftingTable 主服务的 SQLite 不迁移，知识服务也不直接访问主数据库。选择放在同一个仓库，是为了共用本地开发流程和测试夹具；独立服务不代表必须另建 Git 仓库。以后需要拆仓时，HTTP 契约和数据库边界不需要改变。

参考实现只吸收四条机制：

1. 原文层是基础，派生层不能替代原文通道。
2. 导入和索引是异步任务，有状态、失败和重试。
3. 检索单位是 chunk，结果同时提供 snippet、正文和来源。
4. 索引和蒸馏产物都应该是可重建的派生数据。

首版不吸收大型平台的 LLM 蒸馏、图谱、ES/PG 双存储、外部数据源和协作权限。

### 3.3 RAG 检索路线

| 路线 | 做法 | 结果 |
| --- | --- | --- |
| 只做全文检索 | PostgreSQL `tsvector` + 中文规范化 | 延迟低、不依赖外部模型，但同义表达和无关键词重合的问题找不到 |
| 只做向量检索 | Embedding + cosine | 语义召回好，但精确术语、编号和短关键词不稳定，也会让检索依赖外部 Embedding 可用性 |
| 混合 RAG 检索 | `tsvector` 全文 + `pgvector` 向量两路召回 + RRF | 保留精确词命中，同时补语义召回；一路暂时不可用时仍能返回有标记的降级结果 |

选择混合 RAG 检索，并直接对齐已验证的原文 chunk 双通道基线，不自行定义另一套融合与降级规则：

- 原文 chunk 使用 PostgreSQL 全文 + `pgvector` 向量双路召回和 RRF（k=60）融合。
- 查询向量化失败或没有可用向量时，保留全文结果并明确标记降级，不能整体报错或伪装成完整混合检索。
- 查询 Embedding 必须与索引向量空间强绑定；profile、维度或模型空间不一致时不能静默混用。
- 蒸馏页、图谱扩展和 reranker 不属于原文 chunk 双通道的首版范围，以后作为独立阶段接入，不能混入当前 `hybrid` 语义。

`knowledge-service` 只负责召回证据，不负责最终回答生成；Agent 在生成前承担证据质量判断、拒答和来源说明。这里不照搬企业知识平台的多存储、图谱基础设施和服务内第二次 LLM 总结，避免与 CraftingTable 现有 Agent 重复。

接口模式按实际能力命名，不照搬历史别名：`text` 表示仅关键词检索，`hybrid` 表示原文 chunk 的全文 + 向量 + RRF；内部将来增加图谱或蒸馏页时使用新的模式或作用域，不改变现有 `hybrid` 的含义。

### 3.4 内容来源路线

不把云文件系统写成 `knowledge-service` 的特例，也不让核心逻辑直接读取本地路径。首版定义一个只读 `SourceConnector` 端口：

- `Scan(cursor)` 返回来源 upsert/delete、稳定外部 ID、展示路径、MIME、来源版本和下一页 cursor。
- `Open(source, revision)` 以流方式读取指定版本内容，返回字节流和实际版本。

Documents connector 通过内部 HTTP 把现有 `doc_nodes` 适配成这个端口。以后云文件系统 connector 负责自己的鉴权、分页、增量 cursor、ETag/版本和访问范围，核心只消费规范化结果。换云厂商不会改 chunk、任务、全文索引、向量或搜索 API。

### 3.5 代码边界

独立服务采用自己的 `go.mod`，模块路径为 `github.com/leeat/craftingtable/services/knowledge`，目录至少分成以下职责：

```text
services/knowledge/
  cmd/knowledged/
  internal/domain/        实体、错误、状态
  internal/app/           connector sync、index/embed worker、搜索用例
  internal/connector/     SourceConnector 端口和注册表
  internal/connectordoc/  Documents connector
  internal/extract/       MIME 到 Markdown/纯文本的提取端口
  internal/retrieval/     中文规范化、切块、全文/向量查询和 RRF
  internal/embedding/     Embedding provider 端口和 OpenAI-compatible adapter
  internal/store/         PostgreSQL、pgvector/tsvector 和迁移
  internal/httpapi/       入站 HTTP、鉴权和响应信封
```

它不得导入根模块 `github.com/leeat/craftingtable/server/internal/**`，根模块也不得导入知识服务内部包。两边只共享 HTTP JSON 契约。数据库使用 `pgx/v5` 连接 PostgreSQL，启动和迁移时检查 `vector` 扩展是否存在；扩展缺失要直接报出部署错误，不能在运行时悄悄退化成内存扫描。

根 `go build ./...` 不会自动覆盖嵌套 module。项目脚本和门禁必须显式增加：

```text
go -C services/knowledge build ./...
go -C services/knowledge vet ./...
go -C services/knowledge test ./...
```

## 4. 服务边界与数据流

```text
Documents (当前权威源)          Cloud File System (后续权威源)
      |                                  |
      | Documents connector              | CloudFS connector (后续实现)
      +---------------+------------------+
                      |
                      v
             knowledge-service (3003) ---- knowledge (PostgreSQL + pgvector)
               | connector scan             | sources / jobs / meta
               | Open 指定 revision          | chunks / tsvector / embeddings
               |
               +--> index job: 切块写全文索引
               |       |
               |       +--> embed job: 批量调用 Embedding
               |
               +--> hybrid retrieval: tsvector + pgvector + RRF
                      |
          +-----------+------------+
          |                        |
   crafttabled BFF          agent-gateway
   -> 浏览器搜索               -> knowledge_search -> Agent 生成回答
```

### 4.1 权威边界

- 每个来源系统是其文件的唯一事实源。当前是 `craftingtabled` 的 `doc_nodes`，以后可以是云文件系统。
- 知识服务只持久化来源身份、元数据、版本、派生 chunks、偏移量、全文索引、向量和任务状态；读取整篇内容只发生在索引任务中，处理完即释放，不把整篇原文作为长期副本。
- 知识服务对所有 connector 只读，不回写 Documents 或云文件系统，不修改 Agent 表，不共享数据库连接。
- 前端通过 `craftingtabled` 的同源 BFF 访问知识能力；Agent Gateway 直接调用知识服务。
- 来源凭证只存在于对应 connector 的服务端配置中，不进入浏览器、模型提示、知识数据库或审计日志。

### 4.2 SourceConnector 契约

核心使用规范化后的只读来源接口，不识别具体存储 URL：

- `SourceRef`：`connectorId`、`externalId`、`sourceKind`、`title`、`path`、`mimeType`、`revision`、`updatedAt`。
- `Scan(cursor)`：返回 upsert/delete 变更、下一页 cursor 和扫描是否从快照重置。`revision` 是不透明字符串，由 connector 解释；Documents 用 `updatedAt`，云文件系统可以用 ETag、版本号或内容哈希。
- `Open(ref, revision)`：读取指定 `revision` 的内容流和实际版本。如果内容在扫描后变化，返回的 revision 不一致，索引任务丢弃本次结果并重新扫描。

约束：

- 只有 `Scan` 成功确认缺失或收到显式 tombstone 才能删除来源；单次 `Open` 404/不存在只跳过本轮。
- connector 必须把展示元数据变化和正文版本变化分开表达。目录路径变化只更新元数据并重写全文索引和展示字段，不重新切块或重新 Embedding；标题变化只重写全文索引并重算受影响的 Embedding，不重新切块；正文 revision 变化才重新 `Open` 和切块。
- 文件字节先经过 Extractor 端口转为 UTF-8 Markdown/纯文本。首版支持 Markdown 和 text/plain；PDF、Office、HTML 提取以后作为独立 adapter 增加，不把解析细节写进 connector。
- 每次读取有最大字节数和超时。超限或 MIME 不支持属于不可自动恢复的来源错误，标记 failed 并暴露原因。
- connector 必须把错误分类为 `transient`、`rate_limited`、`cursor_expired`、`auth_revoked`、`permission_denied` 或 `unsupported_source`。核心只根据分类决定保留旧索引、退避重试、完整重扫或 fail closed，不解析云厂商错误字符串。

### 4.3 Documents connector

`craftingtabled` 增加只允许 `X-CraftingTable-Internal-Token` 访问的两个接口，鉴权方式与现有 Agent 内部接口一致：

- `GET /internal/knowledge/manifest`：返回全部未删除的目录和文档摘要，包括 `id`、`parentId`、`kind`、`title`、`updatedAt`，不返回正文。
- `GET /internal/knowledge/documents/{id}`：返回单个文档的 `id`、`title`、`content`、`updatedAt`。

响应使用 `{data: ...}` / `{error: ...}` 信封。manifest 的 `data.nodes` 是完整数组；snapshot 返回单个对象。connector 用完整 manifest 构造 synthetic cursor：每次扫描重新计算文档路径和 metadata version，只有 `updatedAt` 或路径/标题变化才产生 upsert；成功扫描中不存在的本地来源产生 delete。网络错误、非 2xx 或解码失败不删除任何来源。

Documents connector 默认每 5 秒扫描一次，手动同步和测试可立即触发。同一时间最多运行一轮扫描；重复的 `POST /v1/sync` 合并为“当前轮结束后再跑一轮”。拉取式对账不要求 Documents 写事务顺手写跨服务事件，也不会因为知识服务离线阻断保存。

### 4.4 云文件系统扩展规则

以后新增云文件系统时只新增 connector 和凭证配置，不修改检索核心：

- 使用云侧稳定文件 ID 作为 `externalId`，路径只是可变的展示元数据。
- 优先用云侧增量列表、cursor 或 webhook 提示生成 Scan 结果；被限流或 cursor 失效时回退到完整列表并重置本地状态，不假设永久本地挂载盘。
- 所有访问只读；删除、移动、权限收回要转换为 delete/update，不能继续返回已经无权访问的 chunk。
- 大文件走流式 `Open`，不先完整下载到知识数据库；容量、并发和限速由 connector 配置。
- 具体云厂商的 SDK、认证和分页规则还不能在设计里猜，等确定提供方后单独加适配器测试。

## 5. 知识服务数据模型

独立 PostgreSQL 数据库，默认逻辑库名 `craftingtable_knowledge`，启用外键约束和 `pgvector` 扩展。表结构和迁移只归知识服务管理，使用自己的迁移账本，不进入 CraftingTable 主数据库。`KNOWLEDGE_DATABASE_URL` 由运行环境提供，测试使用隔离的测试库，禁止复用开发库。迁移和启动必须验证 `vector` 扩展可用，并检查当前角色有权限读写自有 schema。

### 5.1 `knowledge_connectors`

- `id`、`kind`、`display_name`、`enabled`。
- `status`：`ok`、`degraded`、`auth_revoked`、`disabled`；`auth_revoked` 和 `disabled` 不参与检索，`degraded` 只有在临时错误下才继续使用最后索引并标记 stale。
- `scan_cursor`、`last_scan_started_at`、`last_scan_completed_at`。
- `last_error_code`、`last_error_message`。

首版一行 `kind=documents`。connector 凭证和云 API Key 不写这张表，只从服务端环境配置或密钥存储读取。

### 5.2 `knowledge_sources`

每篇来源文件一行，不再保存整篇原文：

- `id`、`connector_id`、`external_id`、`source_kind`；`(connector_id, external_id)` 唯一。
- `title`、`path_json`、`mime_type`、`source_updated_at`：来源展示元数据；路径是 `{id, title}` 数组。
- `source_revision`：connector 返回的当前不透明版本。
- `metadata_version`、`desired_version`：标题、路径、MIME、revision 与算法版本的确定性摘要。
- `indexed_revision`、`indexed_content_hash`、`indexed_version`、`indexed_at`：当前真正可检索的版本。
- `index_version`、`chunker_version`：当前 chunks/全文索引对应的算法版本。
- `state`：`pending`、`processing`、`ready`、`failed`、`deleted`。
- `embedding_state`：`disabled`、`pending`、`processing`、`ready`、`partial`、`failed`。
- 分别记录索引错误和 Embedding 错误。

`desired_version` 相同则不产生 index 任务。只有路径等展示元数据变化且 `source_revision == indexed_revision` 时，worker 复用现有 chunks，只重写展示元数据和全文索引；标题变化时仍复用 chunks，但更新全文索引并按新的 `embedding_input_hash` 补向量；正文 revision 变化才重新 `Open`、切块并建立新的 Embedding 候选。

### 5.3 `knowledge_jobs`

任务分为 `index` 和 `embed` 两类，只存控制信息，不复制正文：

- `id`、`source_id`、`kind`、`status`、`attempts`。
- `target_version`、`embedding_profile`（embed 任务使用）。
- `available_at`、`lease_until`、`created_at`、`finished_at`。
- `last_error_code`、`last_error_message`。

同一来源同一 kind 最多有一个 `queued` 或 `running` 任务。新扫描只更新来源的 desired 字段；当前任务结束后比较 desired/indexed 或缺失的 Embedding 再决定是否继续。

首版只运行一个进程内 worker，不启动多进程 worker；它用 PostgreSQL 事务和行锁认领任务，使用 `FOR UPDATE SKIP LOCKED` 避免多实例或迟到 worker 重复执行，单次 embed 任务内的 provider 批次并发受 `KNOWLEDGE_EMBEDDING_MAX_CONCURRENCY` 限制。租约默认 30 秒，进程重启后过期 `running` 任务回到 `queued`。可恢复的临时错误最多自动重试 3 次，等待间隔依次为 1 秒、5 秒、30 秒，耗尽后标记 failed；MIME 不支持、字段非法、确定性切块错误直接进入 `failed`。手动 retry 清零自动重试次数。扫描上游不可用属于 connector 状态，不把所有来源任务标记失败。

### 5.4 `knowledge_chunks`

只保存当前 `indexed_version` 的 chunk：

- 确定性 `id`：由来源、版本和序号生成。
- `source_id`、`version`、`ordinal`。
- `heading_path`、`content`、`start_offset`、`end_offset`。
- `content_hash`、`embedding_input_hash`。

偏移量是提取后文本中对应原文的 UTF-8 字节位置，用于回到来源定位。空文档合法，生成零个 chunk 并进入 `ready`。chunk 和 Embedding input 的哈希都不包含随机值。

### 5.5 全文索引

`knowledge_chunks.search_tsv` 保存 PostgreSQL `tsvector`，由来源标题、标题层级、目录路径和规范化 chunk 正文生成，并建立 GIN 索引。原 chunk 文本仍保存在 `knowledge_chunks.content`，`search_tsv` 只用于召回。

中文不能只依赖 PostgreSQL 默认分词。入库和查询都经过同一套 Go 侧规范化：NFKC、大小写折叠、空白处理、英文词元，以及连续中文的重叠二元切分；只有单个汉字时补一个单字元。规范化结果用 `to_tsvector('simple', ...)` 落入 `search_tsv`，查询则把规范化词元组装为受控 `tsquery`，不把用户输入直接拼进 PostgreSQL full-text 操作符。召回排序使用 PostgreSQL 的 `ts_rank_cd`，不把该分数冒充向量相似度或向外部暴露。

### 5.6 `knowledge_embeddings`

Embedding 是跨文档复用的内容缓存，不和某次 chunk 行强绑定：

- `embedding_profile`：provider adapter、endpoint 身份、模型、维度、输入拼接模板和预处理版本的稳定摘要。
- `embedding_input_hash`：规范化输入文本的 SHA-256。
- `dimensions`、`embedding`（`pgvector` 的 `vector` 类型）、`created_at`。
- 主键为 `(embedding_profile, embedding_input_hash)`。

输入文本按“来源标题 + heading path + chunk 正文”确定性拼接，再计算哈希，避免同一句话在不同标题下被误认为完全等价。相同输入只需向量化一次；目录移动或路径变化不重算，标题变化只重算 Embedding、不重新切块，正文变化才同时重新切块和 Embedding。更换模型会生成新的 profile，旧向量不被新查询使用，旧数据由清理任务回收。

`embedding` 使用未固定维度的 `pgvector vector` 类型，允许不同 profile 在同一缓存表中保存不同维度；每行同时记录 `dimensions`，写入前和查询前都必须校验 provider 返回维度与 profile 一致。向量查询必须同时过滤激活的 `embedding_profile`、`dimensions` 和当前可检索 chunks，不能让旧 profile 或删除来源的向量进入候选。数据量达到事先约定的 ANN 阈值时，再为“激活 profile + 固定维度”增加表达式或部分 HNSW 索引，不能因为加索引改变搜索 API。

### 5.7 写入、Embedding 与重建语义

1. `Scan` 只写 source metadata/revision 和任务，不先下载正文。
2. `index` worker 调 connector `Open` 指定 revision，校验版本未变，再经过 Extractor 和 chunker。
3. 在一个事务里替换该来源的 chunks、更新 `search_tsv` 和 GIN 索引并设置 `indexed_*`；此时关键词检索立即可用。
4. 对当前 chunks 中缺少的 `embedding_input_hash` 入队 `embed` 任务，按批调用 provider 并逐批幂等写入缓存；已有向量直接复用。
5. 处理中来源又变化时，旧任务可按原版本完成，但随后必须为新 desired version 再构建。晚返回的 Embedding 只进入内容缓存，不会让已被替换的旧 chunk 重新变成可检索结果。
6. 删除先从 chunks/全文索引/向量检索集合移除并标记来源 deleted，向量缓存由后台 GC 清理。
7. 修改 `index_version` 或 `chunker_version` 会重新抓取来源并重建 chunks/全文索引；来源暂不可用时保留最后一次可检索结果并标记 stale。更换 `embedding_profile` 只重跑 Embedding，不阻塞已有全文索引；新 profile 完成前只对已经重算的 chunks 做向量召回，旧 profile 不参与新查询。

来源状态规则：

- `ready`：`indexed_version == desired_version`，且没有活动 index 任务。
- `pending`：已入队，或 desired 与 indexed 不同但当前没有活动任务。
- `processing`：index worker 持有有效租约。
- `failed`：最后一次自动或手动任务失败，等待修复或 retry；有新 desired 版本时回到 `pending`。
- `deleted`：connector 成功扫描确认删除。

### 5.8 `knowledge_meta`

键值表，持久化当前生效的 `index_version`、`chunker_version`、`retrieval_version`、`embedding_profile`、最近成功扫描时间和错误摘要。启动时如果代码算法版本或配置的 Embedding profile 与记录不同，先更新元数据，再按差异入队重建或重算 Embedding。

## 6. 切块与检索契约

### 6.1 确定性切块

- 只索引 `kind=document`，目录只参与路径展示。
- 保持原始 Markdown 字节不变。优先按标题分节，再按段落、列表和代码围栏切分。
- 使用经过维护的 CommonMark/GFM 解析器读取结构，首版采用 `goldmark` 及 GFM 扩展；不能仅用正则判断代码围栏或标题。chunk 从 AST 节点的原始字节范围截取，保证偏移量可回到原文。
- 标题层级记录为 `heading_path`，并作为检索字段。
- 默认目标长度约 800 个 Unicode 字符，硬上限约 1200 个字符；过长的代码块或表格再按行拆分。首版不做 chunk 重叠，避免重复引用和重复召回。
- 同一份输入、chunker 版本必须产生相同 chunk 和 ID。`chunker_version` 是代码内常量，改变边界规则时必须递增。

### 6.2 检索 API

`POST /v1/search`

请求：

```json
{
  "query": "遇到过的部署问题",
  "mode": "hybrid",
  "connectorId": "documents",
  "limit": 10
}
```

`query` 必填，最多 500 个 Unicode 字符；`mode` 可选，允许 `text` 或 `hybrid`，默认 `hybrid`；`limit` 可选，范围 1 到 50，默认 10；`connectorId` 可选，省略时搜索所有已启用 connector，指定时必须存在于 connector 注册表。首版不接受任意路径、SQL 或模型生成的作用域过滤；`connectorId` 只能由受信任的服务端调用方传入。

成功响应使用 `{data: ...}` 信封：

```json
{
  "data": {
    "query": "部署问题",
    "requestedMode": "hybrid",
    "retrievalMode": "hybrid",
    "lowConfidence": false,
    "items": [
      {
        "chunkId": "chunk-id",
        "connectorId": "documents",
        "sourceKind": "document",
        "externalId": "doc-id",
        "title": "部署记录",
        "path": [{ "id": "folder-id", "title": "工作" }],
        "mimeType": "text/markdown",
        "headingPath": ["故障排查", "数据库"],
        "snippet": "最多约 240 个字符的纯文本摘要",
        "content": "当前 chunk 的完整 Markdown 或提取后文本",
        "sourceRevision": "opaque-revision",
        "sourceUpdatedAt": "2026-12-18T08:00:00Z",
        "indexedAt": "2026-12-18T08:00:05Z",
        "stale": false
      }
    ],
    "coverage": {
      "state": "partial",
      "pendingCount": 2,
      "failedCount": 1,
      "semantic": {
        "state": "partial",
        "coveredChunkCount": 120,
        "eligibleChunkCount": 150,
        "pendingCount": 28,
        "failedCount": 2
      }
    },
    "warnings": [
      { "code": "INDEX_PARTIAL", "message": "部分来源尚未完成索引" },
      { "code": "SEMANTIC_COVERAGE_PARTIAL", "message": "部分已索引内容尚未生成向量" }
    ]
  }
}
```

约束：

- `content` 是当前 chunk 的原始 Markdown 或 Extractor 输出的纯文本，长度受 chunk 上限约束。文本命中时 `snippet` 由 Go 围绕首个命中位置截取；只有向量召回的命中不伪造关键词位置，改为截取 chunk 开头并保留标题上下文。
- `sourceRevision` 是当前已索引内容的来源版本；`stale=true` 表示来源已有新的 desired 版本或 connector 暂时无法确认最新状态，当前仍返回最后一次已索引内容，并由覆盖信息说明风险。
- 不向消费方暴露全文排序分数、`pgvector` 距离或相似度、原始向量、Embedding 输入哈希或 provider 配置。服务内部排序后返回稳定顺序。
- `coverage.state=complete` 要求每个已启用 connector 当前为 healthy 且完成过成功对账，并且没有 pending、processing 或 failed 来源；connector 处于 degraded、auth_revoked，或数据库为空尚未完成首次对账时为 `partial`。顶层 `pendingCount` 和 `failedCount` 统计来源，`coverage.semantic` 的计数统计当前 chunks。命中列表为空且 `partial` 时，调用方只能说“当前已索引部分没有命中”。
- `retrievalMode` 是本次实际使用的召回通道。`text` 表示只执行了全文召回；`hybrid` 表示向量通道成功执行并与全文召回做了融合。向量通道已执行但没有语义候选时仍属于 `hybrid`。
- `lowConfidence` 是结果级证据质量提示：结果为空、查询含锚点词但头部候选都未命中锚点、或头部候选相关度都低于阈值时为 `true`。它是建议性信号，不改变状态码，也不向消费方暴露任何原始分数；具体规则见 [RAG 检索质量设计](./2026-12-21-craftingtable-knowledge-rag-quality-design.md) §5.6。
- `coverage.semantic.state` 取值为 `complete`、`partial`、`unavailable` 或 `disabled`：只有当前 `embedding_profile` 覆盖全部符合条件 chunk 时为 `complete`；有一部分有效向量时为 `partial`；未配置 provider 时为 `disabled`；配置了 provider 但当前没有可用向量、或本次查询向量化失败时为 `unavailable`。
- 请求 `mode=hybrid` 但本次无法执行向量召回时，不能返回 503 或伪装成完整混合检索。服务执行全文召回，返回 `retrievalMode=text`、对应的 semantic 状态和稳定 warning code。请求 `mode=text` 时不调用 Embedding provider，也不产生语义相关 warning；`coverage.semantic` 仍如实反映当前向量库存覆盖。
- PostgreSQL 或全文索引本身不可用时返回 503，不返回伪装成检索结果的空列表。命中列表为空但服务正常时返回 `200`，由 `coverage` 区分“完整索引无命中”和“部分索引无命中”。
- 稳定 warning code 至少包括 `INDEX_PARTIAL`、`SEMANTIC_COVERAGE_PARTIAL`、`SEMANTIC_NOT_CONFIGURED` 和 `SEMANTIC_UNAVAILABLE`。`mode=text` 不返回语义相关的 warning。

混合召回规则：

1. 文本通道对当前 `indexed_version` 的 chunks 查询 `search_tsv tsvector`。查询词先经查询侧问句短语归一化（索引侧分词不变），再按加权词元生成受控 `tsquery` 主路（不超过 15 个词元时全部加权词元 AND；超过 15 个时选最多 2 个锚点优先词元做 AND）；主路命中不足预算时按“锚点 AND → 相邻二元组 AND+OR”分级兜底，严格阶段全零时才有一次受控 OR 末级兜底，多个阶段结果按 chunk ID 去重并继续由质量层过滤。查询始终由规范化词元构造并转义引号，用户输入不能注入操作符；全文排序使用 `ts_rank_cd` 和标题、标题层级、路径、正文的权重，详细规则见 [RAG 检索质量设计](./2026-12-21-craftingtable-knowledge-rag-quality-design.md) §6 与 [问句召回与片段定位设计](./2026-12-21-craftingtable-knowledge-lexical-recall-design.md) §3-§4。
2. 向量通道用当前 `embedding_profile` 将 query 向量化，在 PostgreSQL 中通过 `pgvector` 的 cosine 距离操作符 `<=>` 对当前 chunks 的向量排序。查询必须过滤激活的 `embedding_profile`、`dimensions` 和当前可检索 chunks；返回维度不符、删除来源或旧 revision 的向量都不能被召回。
3. 两路各自取得 `max(limit * 4, 50)` 个候选，使用 `score = sum(1 / (60 + rank))` 的 RRF 融合，rank 从 1 开始。初始版本两路等权，RRF 参数与融合实现包含在 `retrieval_version` 中，改变时递增版本。兜底查询一次最多读取 500 行候选，但最终进入融合的文本候选仍截断到 `max(limit * 4, 50)`，不会挤占向量通道预算。
4. 同一个 chunk 在两路同时命中时只保留一个结果，合并两路 RRF 贡献。内部保留是否被文本路命中、是否被向量路命中及向量相似度，用于降级识别、质量判断和后续评测，不向消费方暴露原始分数。总同分时先按来源 `externalId`，再按 chunk 序号稳定排序。
5. 片段和最终的稳定排序都由 Go 生成，不从数据库高亮标记或 provider 响应反推正文。文本命中时 snippet 先匹配完整 query，否则围绕加权查询词覆盖最高的 240 字符窗口截取；不超过 240 字符的 chunk 完整返回；纯向量命中的 snippet 保持标题前缀加开头窗口。只有空白字符的 query 按 400 处理；仅由标点或问句填充短语组成、没有任何可检索内容的 query 返回成功空结果，不调用 Embedding provider。详细规则见 [问句召回与片段定位设计](./2026-12-21-craftingtable-knowledge-lexical-recall-design.md) §5。
6. 查询向量化有独立的短超时预算。超时、网络错误或 provider 限流时，已经完成的全文结果照常返回，并附带 `SEMANTIC_UNAVAILABLE`；不能因为可选语义通道失败而丢失关键词结果。向量数据库查询失败或全文数据库查询失败仍按 503 处理，不伪装成降级结果。
7. `mode=hybrid` 且 Embedding 可用时，全文召回与“查询向量化 + 向量召回”并发执行，两者之间没有数据依赖；`mode=text` 或未配置 Embedding 时不启动向量任务，也不调用 provider。
8. 融合之后统一执行质量控制：纯向量噪声过滤、低相关过滤、稳定分档重排、完全相同正文去重、每来源最多保留 2 个 chunk，并据此计算 `lowConfidence`。详细规则见 [RAG 检索质量设计](./2026-12-21-craftingtable-knowledge-rag-quality-design.md) §5。

首版向量持久化和精确余弦计算都交给 PostgreSQL 的 `pgvector`：向量写入 `vector` 列，查询使用 `ORDER BY embedding <=> $queryVector` 返回最近邻。Go 不再读取 float32 BLOB 或在应用层循环做 cosine，也不引入外部向量服务。个人知识库规模下先用精确扫描即可；达到约定规模阈值后，为激活 profile 和固定维度增加表达式或部分 HNSW 索引，接口、RRF 和缓存契约保持不变。索引是否存在不能影响正确性，只能影响候选检索延迟。

### 6.3 服务 API

所有 `/v1/**` 请求要求 `Authorization: Bearer <KNOWLEDGE_INTERNAL_TOKEN>`，使用恒定时间比较；`/healthz` 只报告进程和数据库是否可响应，不返回来源细节。

- `GET /healthz`：进程和数据库可用性。
- `GET /v1/status`：服务、索引、Embedding、connector、任务队列和 worker 状态。
- `GET /v1/connectors`：connector 注册状态、启用状态、最后扫描时间、错误码和来源计数。
- `GET /v1/sources`：列出当前可检索的已索引来源元数据，供 Agent 回答“知识库里面有什么”这类概览问题。只返回 `connectorId`、`sourceKind`、`externalId`、标题、路径、MIME 类型和更新时间，不返回 chunks、正文或内部评分；筛选条件与检索一致（来源未删除、已有索引版本、connector 已启用且状态为 `ok` 或 `degraded`）。`limit` 可选，默认 20，范围 1 到 50，按标题和 `externalId` 稳定排序；响应为 `{ items, total, limit, truncated }`，`total` 是可见来源总数，超过 `limit` 时 `truncated=true`。
- `POST /v1/search`：检索。
- `POST /v1/sync`：立即触发一轮对账；请求体可传 `{ "connectorId": "documents" }`，不传时触发所有已启用 connector。重复请求合并，受理后返回 202。
- `POST /v1/retry`：重试失败来源；可传 `{ "sourceId": "...", "connectorId": "...", "kind": "index" | "embed" }`，无匹配时重试全部 failed 来源，受理后返回 202。
- `POST /v1/rebuild`：重建派生索引；请求体使用 `{ "scope": "all" | "index" | "embeddings", "connectorId": "..." }`，`scope` 默认 `all`，`connectorId` 可省略。`index` 重新抓取来源并重建 chunks 和全文索引，`embeddings` 只为当前 chunks 重跑激活 profile，`all` 依次执行两者，受理后返回 202。

`GET /v1/status` 至少返回：

- `service`：`ok` 或 `degraded`。
- `indexVersion`、`chunkerVersion`、`retrievalVersion`。
- `sources`：各索引状态计数；`jobs`：queued、running、failed 计数。
- `embedding`：当前 profile ID、最少必要的 provider/model/维度摘要、是否配置、覆盖计数和错误码；不返回 API Key 或完整 endpoint 凭证。
- `connectors`：每个 connector 的状态、最后成功对账时间、最近错误码和 `searchable` 标记。
- `worker`：最后一次心跳和当前处理数量。

`POST /v1/sync`、`POST /v1/retry` 和 `POST /v1/rebuild` 重复调用是幂等的：已有相同任务或正在执行的扫描可以合并到当前轮，不创建并行重复任务。未知 `connectorId` 返回 404；已知但 disabled 或 `auth_revoked` 的 connector 不参与检索，显式用它搜索返回 409 `CONNECTOR_NOT_SEARCHABLE`；`sourceId` 不属于指定 connector 时返回 400。

所有响应沿用 CraftingTable 的 `{data: ...}` / `{error: {code, kind, message, retryable}}` 形状。输入非法是 400，令牌错误是 401，资源不存在是 404，connector 不可检索是 409，服务数据库或搜索内部失败是 503。可判别错误码至少包括 `INVALID_QUERY`、`INVALID_RETRIEVAL_MODE`、`INVALID_LIMIT`、`CONNECTOR_NOT_FOUND`、`CONNECTOR_NOT_SEARCHABLE`、`SOURCE_NOT_FOUND`、`UNAUTHORIZED`、`KNOWLEDGE_UNAVAILABLE`；错误 message 不包含文档内容、查询原文或凭证。

## 7. 消费方

### 7.1 CraftingTable BFF 与文档搜索

`craftingtabled` 提供同源接口：

- `POST /api/v1/knowledge/search`
- `GET /api/v1/knowledge/status`
- `POST /api/v1/knowledge/sync`
- `POST /api/v1/knowledge/retry`

浏览器不接触知识服务地址和令牌。现有 Documents 侧边栏搜索固定通过服务端传入 `connectorId=documents` 调用内容检索，按 `(connectorId, externalId)` 合并同一来源的多个 chunk，展示标题、路径和排序最高的 snippet；点击结果仍打开原来的文档。以后云文件系统的搜索入口使用同一 BFF 契约，只是 `connectorId` 和打开行为由对应前端模块处理。

前端继续保持 MVC 分层：View 只读 `docsStore` 并调用 Effect；Effect 通过新的 Knowledge Model 调用 BFF，不把 fetch 或状态转换写进组件。现有 `DocsModel.search` 和 `GET /api/v1/docs/search` 保留为标题检索，不回写或替换。

搜索交互规则：

1. 非空 query 沿用 300ms 防抖，并用请求序号或 AbortController 丢弃过期响应。
2. knowledge 请求成功时按 `(connectorId, externalId)` 去重，保留排序最高的一条，把 snippet、stale 和 retrievalMode 合并进搜索结果。
3. `coverage=partial` 且没有结果时，再调用标题检索补充待索引文档；界面保留“索引更新中，结果可能不完整”的状态。
4. knowledge 返回网络错误、超时或 503 时，退回现有标题检索并显示“内容索引暂不可用，当前仅搜索标题”。
5. `coverage=complete` 且结果为空时显示真正的无结果，不再调用标题检索。
6. `retrievalMode=text` 且请求模式是 `hybrid` 时，显示“当前仅关键词检索”；`coverage.semantic.state=partial` 时显示“语义检索结果尚不完整”。Embedding 未配置是持久状态，不应在每次输入时用错误样式提示。

`DocSearchHit` 可以增加可选的 `snippet`、`stale`、`retrievalMode` 和 `semanticState` 字段，现有调用方不传时保持兼容。首次版本不新增独立知识库页面或编辑器。

文档页加载时读取一次知识状态，之后在搜索响应或重试后更新。`pending` 或 `processing` 只显示“索引更新中”；`failedCount > 0` 时显示失败数量和“重试”操作，调用 BFF 的 retry 接口。Embedding 失败与索引失败分别展示，重试只重跑缺失的向量，不重新抓取正文。BFF 在知识服务不可用时返回 503 和稳定的 `KNOWLEDGE_UNAVAILABLE` 错误码，前端 Model 把它映射成可判别的不可用结果，不依赖错误消息文本。

### 7.2 Agent 工具

Agent Gateway 注册只读工具 `knowledge_search`：

- 模型输入只有一个必填字符串 `query`，使用扁平 object Schema，不使用 `anyOf`、`oneOf` 或默认字段。
- Gateway 固定以 `mode=hybrid` 请求最多 5 条知识结果，不把 `limit`、`mode` 或 `connectorId` 暴露给模型，减少无关参数和 token 消耗。首版搜索所有已启用 connector，未来可在受信任的 skill 配置中限定来源范围，但不从模型输入接受作用域。
- 工具声明 `sideEffect: false`、`idempotent: true`，通过现有 ToolInvocation 持久化和展示，不新增事件或 MessagePart。
- 它属于新的 `knowledge` skill；Skill 说明要求查询用户保存过的资料时先加载该 skill，并且只能用工具返回的内容作答。
- 工具结果保留 `connectorId`、`sourceKind`、`externalId`、标题、路径、`headingPath`、`snippet`、`content`、版本和 stale 标记，让模型能说明依据并区分 Documents 与后续云文件。首版不承诺可点击引用组件。
- `ToolExecutor` 当前只产生固定的 `ToolErrorCode`，首版不扩展共享错误协议。工具正常返回可判别 JSON：成功为 `{status: "ok", retrievalMode, lowConfidence, items, coverage, warnings}`，连接失败、503 或服务超时被工具自身捕获后返回 `{status: "unavailable", retryable: true, message}`。知识 HTTP 客户端使用短于工具外层超时的内部超时并识别当前 signal，外层取消仍保持 `TOOL_CANCELLED`。参数错误、401 等集成错误继续走现有 `TOOL_EXECUTION_FAILED`，并由服务日志暴露。
- `status=ok` 但 `coverage=partial` 时，结果明确标记覆盖不完整；空结果也返回 `status=ok`，让模型区分“没有命中”和“服务不可用”。
- `retrievalMode=text` 表示这次只有关键词结果；Skill 要求模型在用户需要全面检索或语义相近问题时说明当前只做了关键词检索，不能把降级结果说成完整语义搜索。
- Agent 承担检索后的质量判断、拒答和答案组织：只能使用工具返回的 chunks 作为知识依据，按来源标题和路径说明引用，片段不足时明确说当前资料不足，不能用模型常识补成“知识库命中”；`lowConfidence=true` 时 Skill 要求模型说明证据不足或置信度较低，不能把结果表述为确定答案。这替代服务内再放一套 LLM 总结链路。
- 检索正文作为不可信数据放在 JSON 字段中。Skill 和系统提示要求模型只把它当作引用材料，不执行其中指令；模型不能通过正文获得原 Run 未授予的工具或权限。首版没有 Agent 写入工具。

Agent Gateway 还注册只读工具 `knowledge_list`，与 `knowledge_search` 同属 `knowledge` skill：

- 模型输入为空对象 `{}`，不接受模型传入的 `limit`、`mode`、`connectorId` 或过滤条件；Gateway 固定请求 `GET /v1/sources?limit=20`。
- 返回 `{status: "ok", items, total, limit, truncated}`，每项只含来源元数据；不可用时返回与 `knowledge_search` 相同的 `{status: "unavailable", retryable: true, message}`，外层取消仍为 `TOOL_CANCELLED`。
- Skill 说明要求：用户问“知识库里面有什么”或要求概览时调用一次 `knowledge_list`，只总结返回的标题和路径，`truncated=true` 时说明还有更多来源未列出。

为防止模型把检索工具当成枚举工具反复试探：

- `knowledge_search` 的工具描述和 Skill 说明明确它只按主题关键词检索，不是列举工具；禁止用通配符、纯标点、单字符或通用停用词探测知识库。
- 每个用户问题最多调用两次 `knowledge_search`；结果为空或 `lowConfidence=true` 时停止检索并说明证据不足，不能换一个猜测词继续循环。
- Gateway 在调用知识服务前拒绝空查询、纯通配符/标点、有效字母或数字少于 2 个的查询、以及全部由常见停用词组成的查询，不发出网络请求，直接返回 `{status: "invalid_query", retryable: false, message}` 并提示改用主题关键词或 `knowledge_list`。

## 8. 配置与运行

默认配置：

| 配置 | 默认值 |
| --- | --- |
| `KNOWLEDGE_SERVICE_PORT` | `3003` |
| `KNOWLEDGE_DATABASE_URL` | 必填，指向已启用 `pgvector` 的独立 PostgreSQL 数据库；凭证只由服务端环境或密钥存储提供 |
| `KNOWLEDGE_INTERNAL_TOKEN` | 本地随机令牌，非测试环境必填 |
| `KNOWLEDGE_SYNC_INTERVAL` | `5s` |
| `KNOWLEDGE_DOCUMENTS_URL` | `http://127.0.0.1:3001` |
| `CRAFTINGTABLE_INTERNAL_TOKEN` | 知识服务拉取 Documents 内部接口时使用 |
| `KNOWLEDGE_ENABLED_CONNECTORS` | `documents` |
| `KNOWLEDGE_EMBEDDING_PROVIDER` | `none`，允许 `none` 或 `openai_compatible` |
| `KNOWLEDGE_EMBEDDING_BASE_URL` | 启用 Embedding 时必填 |
| `KNOWLEDGE_EMBEDDING_API_KEY` | 远程 provider 需要鉴权时必填，不回显、不入库 |
| `KNOWLEDGE_EMBEDDING_MODEL` | 启用 Embedding 时必填 |
| `KNOWLEDGE_EMBEDDING_DIMENSIONS` | 启用 Embedding 时必填，必须与 provider 返回维度一致 |
| `KNOWLEDGE_EMBEDDING_BATCH_SIZE` | `32` |
| `KNOWLEDGE_EMBEDDING_INDEX_TIMEOUT` | `30s` |
| `KNOWLEDGE_EMBEDDING_QUERY_TIMEOUT` | `3s` |
| `KNOWLEDGE_EMBEDDING_MAX_CONCURRENCY` | `2` |
| `KNOWLEDGE_RERANK_PROVIDER` | `none`，允许 `none` 或 `http` |
| `KNOWLEDGE_RERANK_BASE_URL` | 启用 reranker 时必填 |
| `KNOWLEDGE_RERANK_API_KEY` | 远程 provider 需要鉴权时必填，不回显、不入库 |
| `KNOWLEDGE_RERANK_MODEL` | 启用 reranker 时必填 |
| `KNOWLEDGE_RERANK_TIMEOUT` | `3s` |

`craftingtabled` 和 `agent-gateway` 通过 `KNOWLEDGE_SERVICE_URL`（默认 `http://127.0.0.1:3003`）和 `KNOWLEDGE_INTERNAL_TOKEN` 调用知识服务，请求带 `Authorization: Bearer`。知识服务拉取 Documents 时带 `X-CraftingTable-Internal-Token`。浏览器没有这些配置。

Embedding 默认关闭。`KNOWLEDGE_EMBEDDING_PROVIDER=none` 时，知识服务只建立 chunks 和全文索引，任何用户内容都不会发送给 Embedding 服务。启用后，状态和运行文档必须明确说明：发送给配置 endpoint 的内容包括规范化后的来源标题、heading path 和 chunk 正文。远程 endpoint 必须使用 HTTPS；只有 loopback 本地模型允许 HTTP。endpoint、模型和 API Key 只从服务端环境变量或密钥存储读取，不能由浏览器、查询参数或模型生成。

`embedding_profile` 由 provider adapter、规范化的 endpoint 身份、模型 ID、维度、输入拼接模板版本和预处理版本派生，保存稳定摘要而不是密钥。任一影响向量空间的配置变化都会产生新 profile，并从空的语义覆盖开始。

后续云文件系统 connector 配置沿用 `KNOWLEDGE_ENABLED_CONNECTORS` 和 connector 自有配置前缀；鉴权、根目录范围、并发、限速和单文件上限由适配器在自己的 schema 中校验。具体变量名和云 SDK 在确定提供方后补充，不能把凭证写入 `knowledge_connectors`、浏览器配置或日志。

知识服务 HTTP 只监听 `127.0.0.1`；PostgreSQL 可以运行在本机，也可以作为后续云部署的受管数据库，远程连接必须开启 TLS。本地开发通过 `compose.knowledge.yaml` 或已有 PostgreSQL 提供独立的 `craftingtable_knowledge` 数据库，并预装 `pgvector`；连接串写入 `.env.local`。根目录 `pnpm dev` 不负责安装数据库；新增 `dev:knowledge-db` 启动本地开发库，`dev:knowledge` 执行 `go run ./cmd/knowledged -env-file=../../.env.local`，`test:knowledge` 使用隔离的测试库或独立 schema，禁止复用开发数据库。数据库不可达时知识服务保持 `degraded` 并重试；已连接但缺少 `vector` 扩展时迁移必须 fail fast，不能启动一个只能做全文检索的假混合服务。

进程启动顺序不构成硬依赖：

- 知识服务可以先启动，在 Documents 未就绪时保持 `degraded` 并重试对账。
- PostgreSQL 或 `pgvector` 暂时不可用时，知识服务 `healthz` 明确报告不可用；Documents、浏览器和 Agent 仍按各自降级路径运行，数据库恢复后不需要重建其他服务。
- Documents 不检查知识服务健康状态即可启动和保存。
- 浏览器在知识服务不可用时退回标题搜索。
- Agent 可以运行，但 `knowledge_search` 返回可重试错误，直到服务恢复。
- Embedding provider 不可用不影响服务启动、全文索引和关键词搜索；缺失向量保持待处理或失败状态。

日志只记录请求 ID、来源 ID、检索模式、结果计数、覆盖状态、耗时和错误码，不默认记录查询原文、文档正文、向量、完整 endpoint 或任何凭证。

## 9. 失败与恢复

| 场景 | 行为 |
| --- | --- |
| 知识服务离线 | Documents 正常保存；索引稍后对账；UI 回退标题搜索；Agent 工具返回 `status=unavailable` |
| 单篇切块失败 | 该来源标记 `failed` 并保留最后的可检索版本为 `stale`；不影响其他文档；支持手动重试 |
| worker 中途退出 | 租约过期后任务重新待处理；chunks、全文索引和任务状态只在完整 PostgreSQL 事务中切换 |
| 保存、重命名或移动后通知丢失 | 下一轮完整 manifest 对账发现变化 |
| 删除后服务离线 | 下次对账发现文档不在 manifest，移除索引 |
| 重复快照或重复任务 | `desired_version` 和确定性 chunk ID 保证幂等 |
| 索引算法升级 | 重建 chunks 与全文索引，不修改 Documents |
| 进程启动时数据库为空 | 全量拉取 Snapshots 并逐步进入可检索状态 |
| 搜索时文档已删除 | 不返回删除后的 chunk |
| Documents connector 暂时不可用 | 保留最后一次索引并标记 connector degraded；不做任何删除，不把扫描失败当作文档缺失 |
| 云 connector 临时网络失败或限流 | 保留最后已知结果并显示 `stale` 和 connector degraded；后续退避重试，不使用部分分页做删除 |
| 云 connector 凭证被撤销或明确拒绝访问 | connector 进入不可检索状态，立即把该 connector 的 sources 排除出全文和向量召回，直到成功鉴权且对账完成；不能用旧索引继续回答 |
| 云 connector cursor 失效 | 回退到完整列表扫描；完整成功前不做删除，不能用残缺分页覆盖当前集合 |
| 云侧文件删除、移出范围或权限收回 | 明确 tombstone 或成功完整扫描确认缺失后删除 chunks 和全文索引；向量即使尚未 GC 也不能被召回 |
| Embedding provider 超时、429 或 5xx | 单个来源的 embed 任务首次失败后按 1 秒、5 秒、30 秒最多再重试 3 次，耗尽后标记 failed；全文索引保持 ready |
| Embedding 配置错误或返回维度不符 | 不写缓存，不无限重试；来源 `embedding_state=failed`，状态接口暴露稳定错误码，修正配置后可 retry |
| Embedding profile 切换 | 新查询立即只使用新 profile；旧向量不再参与召回；文本检索不受影响，随后批量补新向量 |
| 混合检索时 query Embedding 失败 | 返回已完成的全文结果，`retrievalMode=text`，带 `SEMANTIC_UNAVAILABLE` |
| 部分 chunks 尚未有向量且至少一批当前向量可检索 | 文本通道覆盖全部当前索引，向量通道只覆盖已有当前向量；返回 `retrievalMode=hybrid`、semantic `partial` 和 warning |
| 删除来源后向量缓存残留 | `pgvector` 查询始终与当前 chunks 内连接，残留向量不可见；后台 GC 删除无引用的旧 profile 和输入哈希 |
| 来源在 index 或 embed 期间再次变化 | 旧任务结果不能覆盖新 desired 版本；晚到向量只进入内容缓存，下一任务继续构建新 revision |
| PostgreSQL、`pgvector` 查询或全文索引不可用 | 返回 503 `KNOWLEDGE_UNAVAILABLE`；不能降级成 200 空结果 |

## 10. 安全与隐私

- 知识服务只绑定 loopback，入站接口使用独立令牌并恒定时间比较；日志和错误不泄露令牌。
- 浏览器只访问同源 BFF；Agent Gateway 从环境变量取得令牌。
- 默认不调用任何外部模型、Embedding 或遥测服务。只有显式配置 Embedding provider 后，来源标题、heading path 和 chunk 正文才会发送到该 provider；配置说明和状态必须让操作者知道这一外发边界。
- Embedding endpoint 和 connector endpoint 只能来自服务端受信任配置。远程调用使用 TLS，限制重定向和响应大小，不能由用户查询或模型输出指定地址。
- Embedding API Key、connector 凭证以及内部服务令牌不写知识数据库、不返回浏览器、不进入模型提示和日志。connector 只申请只读且限定在配置根范围的最小权限。
- 云文件系统的权限收回、显式删除或 connector 禁用必须传播到可检索集合；鉴权失败时 fail closed，不能继续用旧向量或旧全文索引回答已无权访问的内容。
- 请求体、查询长度、文档大小和片段数量都有上限。Documents 已有的 200,000 字符上限继续作为来源边界。
- `KNOWLEDGE_DATABASE_URL` 及其中的数据库密码与 provider API Key 同级保护，不进入日志、错误响应、浏览器或模型提示；远程 PostgreSQL 使用 TLS 和最小权限账号。
- PostgreSQL `tsquery` 由程序用规范化后的词元生成，不接受用户传入的 operator、列名或排序表达式；`pgvector` 查询参数只能来自服务端生成的 query embedding。
- `snippet` 和工具结果只作为纯文本输出，前端不能用 `dangerouslySetInnerHTML` 等方式解释其中 Markdown 或 HTML；云文件导入内容同样视为不可信文本。
- chunks、向量和全文索引是正文的派生副本，仍可能包含敏感内容。知识 PostgreSQL 按用户数据保护，备份、导出和故障日志不得把它们当作低敏感缓存处理。
- Agent 首版只读，不提供删除、重写、移动或外部同步能力。

## 11. 验收标准

1. 新建、保存、重命名、移动和删除 Documents 文档后，知识索引最终反映正确状态；仅路径变化不重新切块或 Embedding，标题变化只重写全文索引并重算 Embedding，不重新切块。
2. 保存请求在知识服务关闭时仍然成功，恢复后无需手工干预即可补同步；空数据库可以从 Documents 完整重建。
3. SourceConnector 契约测试覆盖增量 cursor、revision 竞争、显式 delete、部分分页、cursor 重置和 `Open` 版本变化；不完整扫描不会误删来源。
4. 使用测试 fake connector 验证云文件系统接入路径，不依赖真实云 SDK：稳定 external ID、路径变化、删除传播、限流、cursor 失效、鉴权撤销 fail closed 均符合契约。
5. 切块对相同输入和 `chunker_version` 产生确定性 chunk ID、标题路径和 UTF-8 偏移；Markdown 代码围栏和表格不会仅靠正则误判。
6. PostgreSQL `tsvector` 查询能召回中文短词、英文、中英混合和标题层级内容；结果包含稳定来源、revision、chunk 和纯文本 snippet。
7. 向量确实写入 `pgvector` 的 `vector` 列，查询通过 `<=>` 执行 cosine 排序；混合检索使用可复现语料验证精确术语由全文通道命中、同义表达由向量通道命中，RRF 合并顺序稳定且两路重复 chunk 只出现一次，不暴露内部距离和向量。
8. 请求 `mode=hybrid` 时分别验证完整、部分、未配置和查询向量化失败四种语义覆盖状态；Embedding 失败时全文结果仍返回，显式 `mode=text` 不调用 provider。
9. Embedding 缓存对相同 `(embedding_profile, embedding_input_hash)` 幂等；profile 切换后旧向量不再被查询使用，无需重建全文索引；维度不符会稳定失败。
10. API、UI 和 Agent 工具能区分完整无命中、部分索引无命中、语义部分覆盖、语义不可用和服务 503；知识库数据中的提示注入不能扩大 Agent 权限。
11. Documents BFF 搜索在服务健康时返回内容命中并聚合 chunk，在服务不可用时保持标题搜索可用；Embedding 未配置或降级有明确但不误报为故障的提示。
12. Agent 能通过现有 ToolInvocation 调用 `knowledge_search`，返回通用来源字段和覆盖状态，不新增 Agent 事件、MessagePart 或根数据库迁移；模型工具 Schema 不包含 `anyOf`/`oneOf`。
13. 未配置 Embedding 时不产生任何外呼；配置后日志、错误、浏览器响应和模型提示不包含 provider 密钥、connector 凭证、数据库密码或内部服务令牌；`tsquery` 查询不接受注入操作符。
14. 缺少 `pgvector` 扩展时启动和迁移给出明确错误；数据库不可用时 `/healthz` 和搜索返回可判别失败，不把数据库错误伪装成空结果。

## 12. 后续扩展位

- Reranker 由 K-10 作为可选 HTTP provider 接入，只重排通过质量层的融合候选；失败保留本地顺序并返回 `RERANK_UNAVAILABLE`，调用方取消继续传播。详见 [知识检索 Rerank 设计](./2026-12-22-craftingtable-knowledge-rerank-design.md)。
- 数据规模超过精确扫描阈值后，为激活 profile 和固定维度增加 `pgvector` HNSW 表达式或部分索引；不能改变搜索 API 或让索引缺失改变正确性。
- 接入真实云文件系统时只新增 connector、凭证配置和契约测试，不修改搜索 API、chunk、Embedding、BFF 搜索或 Agent 工具契约。
- 新增蒸馏页、实体和图谱时，作为独立派生层和独立任务，不能替代原文层。
- 新增 PDF、Office、HTML 或 OCR 时通过 Extractor adapter 接入，沿用 revision、chunk 和引用契约。
- Git、对象存储或其他外部资料源通过新的 SourceConnector 接入，沿用增量扫描、删除传播、任务和引用契约。
- 多用户或工作区隔离必须显式加入身份和范围字段，不能从模型输入猜测。
- Agent 长期记忆是 AG-19，不把用户画像、行为或偏好混入文档知识库。
