# 面试题目录

这里归档围绕 CraftingTable 的面试问题、回答和项目证据。回答以当前仓库为准，不把设计目标、历史方案或外部项目的能力写成 CraftingTable 已经实现的事实。

## 使用方式

直接在对话里提问即可，例如：

- “为什么 Agent Run 和消息要分开建模？”
- “Generative UI 为什么不做 iframe？”
- “知识库 RAG 目前做到什么程度，和通用 RAG 有什么区别？”
- “如果面试官追问幂等和刷新恢复，怎么回答？”

收到问题后，我会先核对当前工作树的源码、测试、设计文档和提交历史，再回答并归档到本目录。每个问题对应一个 Markdown 文件，命名格式为 `NNN-short-slug.md`，例如 `001-agent-run-model.md`。

## 回答原则

1. 先确认当前分支和工作树，再读取相关实现、测试、设计和提交历史。
2. 区分“已实现”“部分实现”“提案”“历史已取代”，不能把计划当成现状。
3. 给出可核对的代码或文档路径；必要时补测试结果或提交哈希。
4. 先给面试场景下的一句话回答，再给项目事实、取舍、边界和可能追问。
5. 证据不足时明确写“当前无法确认”，并列出还需要查什么。
6. 归档内容必须适合进入当前公开仓库，不写内部项目、内部域名或敏感配置。

## 题目索引

| 编号 | 问题 | 关联模块 | 日期 | 文件 |
| --- | --- | --- | --- | --- |
| 001 | 什么是 Agent？与大模型有什么本质不同？ | Agent Core、Agent Model、Agent Gateway | 2026-12-22 | [001-agent-vs-llm.md](./001-agent-vs-llm.md) |
| 002 | ReAct、Plan-and-Execute、Reflection 三种范式有什么核心区别？实际项目如何选型？何时引入另外两种？ | Agent Core、Run 策略、Tool Loop | 2026-12-22 | [002-react-plan-reflection.md](./002-react-plan-reflection.md) |
| 003 | 用 STAR 记录一次工具 Schema 不清导致模型重复无效调用的经历 | Agent Core、Agent Model、Agent Gateway、工具系统 | 2026-12-22 | [003-tool-schema-star.md](./003-tool-schema-star.md) |

## 文件模板

复制 [TEMPLATE.md](./TEMPLATE.md) 开始记录，或直接提问，由我创建对应文件并更新索引。
