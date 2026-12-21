# CraftingTable

CraftingTable 是面向单一用户的个人事务工作台，把今日事务、文档和 Agent 对话放在同一个工作区里。本文件规定各模块共享的领域语言；协议、架构和历史技术词由 [docs/glossary.md](./docs/glossary.md) 补充。

## Workbench

**Agent**:
CraftingTable 内理解用户意图、调用工具并生成回复的助手。当前产品只有一个 **Agent**。
_Avoid_: Bot, Assistant, 模型

**Agent Session**:
一次连续的 **Agent** 对话，拥有消息历史，并且同一时刻最多只有一个 **Active Run**。
_Avoid_: Session, Thread, Chat

**Message**:
**Agent Session** 中面向用户的一条完整记录，由按顺序排列的 **Message Part** 组成。
_Avoid_: Bubble, Turn

**User Message**:
由用户发出的 **Message**，为后续 **Agent Run** 提供用户输入。
_Avoid_: Prompt Message

**Assistant Message**:
由 **Agent** 生成的 **Message**，是 **Agent Run** 展示执行结果的目标。
_Avoid_: Reply, Bot Message

**Message Part**:
**Message** 中承载文本、推理或错误的持久片段；界面会把关联的 **Tool Invocation** 映射为工具内容片段一起展示。
_Avoid_: Chunk, Delta, Block

**Agent Run**:
针对一条 **Assistant Message** 的一次完整执行尝试。重试会创建新的 **Agent Run**，旧执行仍保留。
_Avoid_: Request, Job, Task, Attempt

**Active Run**:
一个 **Agent Session** 中尚未进入终态的 **Agent Run**，用于并发约束和刷新后的状态恢复。
_Avoid_: Current Run

**Agent Step**:
**Agent Run** 内有边界的执行单元，目前分为模型步骤和工具步骤。
_Avoid_: Turn, Iteration

## Agent Capabilities

**Tool Call**:
模型提出的一次工具调用意图，尚未等同于持久化执行记录。
_Avoid_: Tool Invocation

**Tool Invocation**:
一个 **Tool Call** 在 **Agent Run** 内的持久化执行记录，包含状态、结果或结构化错误。
_Avoid_: Tool Call, Tool Log

**Skill**:
一组可被 **Agent** 在 **Agent Run** 中激活的指令和允许工具集合。**Skill** 指导执行，但不等同于工具。
_Avoid_: Plugin, Tool

**Skill Activation**:
在某个 **Agent Run** 内加载一个 **Skill** 的过程及其成功或失败状态。
_Avoid_: Installed Skill

**Ask Question**:
**Agent** 为取得用户选择或文本输入而创建的阻塞式交互。用户回答或跳过后，**Agent Run** 继续执行。
_Avoid_: Poll, Form, Prompt

**Generative UI**:
**Agent** 在消息内生成的受控声明式界面，用于展示信息或收集输入。它只能使用宿主白名单能力，不能执行模型生成的 HTML、JavaScript 或任意组件。
_Avoid_: Widget, Artifact, Mini App, Dynamic HTML

**UI Submission**:
用户通过 **Generative UI** 表单提交并进入后续 **Agent** 上下文的一组字段值。它与 **Ask Question** 的回答是两种独立交互结果。
_Avoid_: Answer, Form Result

## Today

**Today**:
CraftingTable 中管理个人事务、日程和分类的工作区。
_Avoid_: Planner, Calendar

**Item**:
**Today** 工作区中的一条个人事务，只有任务和日程事件两种类型。
_Avoid_: Entry, Record, Todo

**Task**:
一种 **Item**，表示需要完成的工作；它的状态可以是未安排、已安排或已完成。
_Avoid_: Todo

**Event**:
一种 **Item**，表示占用一段时间的个人日程。
_Avoid_: Appointment, Calendar Entry

**Category**:
用于归组 **Item** 的用户自定义分类。一个 **Item** 至多属于一个 **Category**。
_Avoid_: Tag, Project

## Documents

**DocNode**:
文档工作区目录树中的一个节点，类型为 **Folder** 或 **Document**。
_Avoid_: Note, Entry, File

**Folder**:
不能保存正文的 **DocNode**，只能作为其他 **DocNode** 的父节点。
_Avoid_: Directory, Collection

**Document**:
正文以 Markdown 保存的 **DocNode**。
_Avoid_: Note, Page, File

**Deleted DocNode**:
已写入删除时间但未从存储中物理移除的 **DocNode**。默认查询不会返回它。
_Avoid_: Removed Node
