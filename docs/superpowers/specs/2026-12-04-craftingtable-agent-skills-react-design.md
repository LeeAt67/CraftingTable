# CraftingTable Agent Skills 与 ReAct 工具循环设计

日期：2026-12-04
状态：历史方案，已被 `2026-12-04-craftingtable-agent-sdk-design.md` 取代
关联需求：AG-02、AG-10

> 本方案在 Go 服务内扩展自研 Agent Runtime。后续已确认改为直接对齐 Vercel AI SDK 职责，并通过 npm 包拆分 Agent SDK，因此本文件仅保留为设计演进记录，不作为最终实现依据。

## 1. 问题

CraftingTable 已有 Tool Registry、参数校验、超时、工具 Step 持久化和模型续轮，但模型首轮会看到全部工具，Skill 没有独立语义，用户也看不到执行过哪些工具。

本设计补齐一个最小闭环：

```text
模型判断需要能力
  -> skill_load(name)
  -> Observation 返回 Skill 指令与工具白名单
  -> 下一轮只暴露已加载 Skill 的工具
  -> 模型调用工具
  -> Observation 返回工具结果
  -> 模型给出最终回答
```

## 2. Mico 参考边界

参考 `repos/mico` 后只吸收四个设计结论：

1. Skill 是有版本、来源和说明的能力单元，不等同于一段临时 Prompt。
2. Agent 与 Skill 的绑定需要在执行前解析成稳定快照。
3. 工具调用必须有可审计记录，失败和超时也要保留。
4. 已加载能力必须在 Run 内生效，不能泄漏到其他 Run 或 Session。

本期不引入 Mico 的 Market Skill、Workspace Skill、TaskQueue、包文件、脚本执行、远程安装、依赖图和自动升级。CraftingTable 继续使用启动时静态注册、运行期不可变的 Skill 集合。

## 3. 领域模型

新增 `server/internal/agent/skills`：

```go
type Definition struct {
    Name         string
    Title        string
    Description  string
    Version      string
    Instructions string
    Tools        []string
}
```

约束：

- `Name` 匹配 `^[A-Za-z0-9_-]{1,64}$`，全局唯一。
- `Version`、`Instructions` 必填。
- `Tools` 必须引用已注册工具，不能重复，不能引用保留工具 `skill_load`。
- Skill 在启动时一次性校验，运行期不可修改。

首版内置 `today` Skill：

- 工具：`today_search`、`today_get_item`、`today_summary`
- 指令：限定为今日任务的只读查询；回答前确认日期和时区；不编造任务。

## 4. ReAct 执行契约

`skill_load` 是普通 Tool，但结果包含受控的 `ToolActivation` 元数据：

```json
{
  "skill": {
    "name": "today",
    "version": "1.0.0",
    "instructions": "...",
    "tools": ["today_get_item", "today_search", "today_summary"]
  }
}
```

Coordinator 维护 Run 级 `loadedSkills`：

- 初始只向 Provider 暴露 `skill_load`。
- `skill_load` 成功后，把结果中的工具名加入当前 Run 白名单。
- 下一轮 Provider 请求暴露 `skill_load` 与所有已加载 Skill 的工具。
- 模型若调用未暴露的工具，Coordinator 不执行 Handler，只回填稳定 `not_found` Observation。
- 新 Run 从空集合开始；Session 历史不自动恢复 Skill 激活状态。

这样既保留 ReAct 的可观察推理链，也避免“只要注册过就能调用”的越权面。

## 5. 工具调用展示与恢复

不能只做临时 SSE 卡片。工具调用事实继续保存在：

- `agent_steps`
- `agent_tool_invocations`

会话详情新增只读 `toolInvocations`：

```ts
type AgentToolInvocation = {
  id: string
  stepId: string
  runId: string
  messageId: string
  providerCallId: string
  toolName: string
  toolVersion: string
  status: "running" | "completed" | "failed" | "interrupted"
  arguments: unknown
  result?: unknown
  isError: boolean
  truncated: boolean
  createdAt: string
  updatedAt: string
}
```

实时流新增：

- `tool-call-start`
- `tool-call-result`

前端 Zustand 使用 `toolInvocationsByMessageId` 保存事实，按 `id` 合并。刷新后从 Session Detail 恢复；实时事件只负责推进状态，不成为第二份持久化事实。

工具卡片默认折叠，展示：

- Skill 或工具名称
- 运行、完成、失败状态
- 参数摘要
- 错误码或截断标记

完整参数和结果默认不展开，避免正文噪声，也避免把工具输出误当作用户可见回答。

## 6. 失败语义

- 未知 Skill：返回 `SKILL_NOT_FOUND` 风格 ToolError，不触发任何工具 Handler。
- 非法 Skill 参数：由通用 Tool Registry Schema 校验拦截。
- 工具未暴露：返回 `TOOL_NOT_FOUND` Observation，不执行 Handler。
- 工具超时或执行失败：沿用现有稳定 ToolResult，模型可以继续修正。
- Run 取消：正在执行的工具 Step 由现有终结与恢复逻辑标记为 interrupted。
- Skill 激活状态只存在于内存；进程重启后旧 Run 不恢复，从下一个新 Run 重新加载。

## 7. 测试

必须覆盖：

1. 首轮只有 `skill_load`，加载 `today` 后下一轮才出现三个 Today 工具。
2. 未知 Skill 返回稳定 ToolError，且不执行任何业务 Handler。
3. Skill 状态不跨 Run 泄漏。
4. 未加载时直接调用隐藏工具不会执行 Handler。
5. 工具调用在 Session Detail 中可恢复，包含参数、结果、错误和 Step 状态。
6. 前端按调用 ID 合并工具状态，刷新后仍展示历史。

## 8. 非目标

- MCP Client。
- Subagent、Handoff、Multi-Agent。
- Skill Market、安装、升级、脚本和二进制资源。
- 向量检索、自动摘要和上下文压缩。
- 工具审批和写操作权限；这些继续由 AG-03 负责。
