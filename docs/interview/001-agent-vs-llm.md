# 001 - 什么是 Agent？与大模型有什么本质不同？

日期：2026-12-22
状态：已回答
关联模块：Agent Core、Agent Model、Agent Gateway、工具系统

## 问题

什么是 Agent？与大模型有什么本质不同？

## 一句话回答

更准确地说，Agent 的核心是围绕目标建立有界的自主闭环：感知当前上下文，决定下一步动作，调用工具执行，观察结果，再根据结果调整，直到完成目标或触发停止边界。大模型是这个闭环里的推理和生成组件；Agent 的工程价值在于把闭环做成可约束、可持久化、可恢复的执行系统。

## 项目事实

- **当前实现**：CraftingTable 的 Agent 是单 Agent，不是多 Agent。核心是一条 ReAct 风格的多 Step 执行链路：组装上下文，调用模型，聚合文本、Reasoning 和 Tool Call，执行工具，把 Tool Result 回填给模型，再进入下一个 Step，直到模型正常结束或触发停止策略。
- **关键证据**：
  - `packages/agent-core/src/engine.ts:636`：`for (let stepIndex = 0; stepIndex < options.policies.maxSteps; stepIndex += 1)` 驱动 Run 的多个 Step。
  - `packages/agent-core/src/engine.ts:704`：每个 Step 通过 `runModelStep` 调用 `ModelPort`，模型只负责产生本 Step 的结果。
  - `packages/agent-core/src/engine.ts:740`：循环处理模型返回的 `toolCalls`。
  - `packages/agent-core/src/engine.ts:908`：工具执行前先持久化 `ToolInvocation`。
  - `packages/agent-core/src/engine.ts:952`：通过 `executeTool` 执行工具；`engine.ts:1048` 把 Tool Result 写入 conversation，供下一轮模型使用。
  - `packages/agent-model/src/types.ts:97`：`ModelPort` 只有 `provider`、`modelId` 和 `stream`，它描述的是模型调用边界，不包含 Agent 的循环和工具执行。
  - `packages/agent-core/src/loop.ts:84`：`evaluateAgentStop` 根据取消、错误、工具调用预算、`maxSteps` 等条件决定是否停止。
  - `packages/agent-core/src/policies.ts:10`：当前默认 `maxSteps=8`、`maxToolCalls=16`、`maxActiveSkills=1`、`toolCallConcurrency=1`。
- **设计取舍**：把模型调用隔离在 `ModelPort`，把循环、工具、Skill 白名单、持久化和停止条件放在 Agent Core。这样换模型不会改变 Agent 的执行语义；反过来，单纯换一个更强的模型也不会自动获得工具调用、幂等、恢复、审计和预算控制。
- **边界与未闭环**：当前是一个单 Agent、单进程、工具调用串行的实现；多 Agent、Handoff、MCP Client 和跨进程恢复仍是提案或后续能力。Agent Run 崩溃恢复目前是标记 `interrupted`，由用户重试创建新 Run，不是从中间 Step 自动续跑。

## 展开回答

1. **大模型解决的是单次推理**：输入一段上下文，输出文本、结构化结果或 Tool Call 意图。它本身没有持续感知、没有行动执行、没有可靠业务状态，也不保证多步任务一定终止。
2. **Agent 解决的是目标驱动的自主闭环**：Agent Core 把用户消息、历史、系统指令、Skill 和工具清单组装成模型请求；模型返回 Tool Call 后，执行器负责校验参数、持久化调用、执行工具、记录结果、把结果回填给模型，再决定是否继续下一个 Step。关键是“执行、观察、回填、再决策”的回路，而不是单次生成。
3. **自主必须是有边界的**：CraftingTable 的模型步骤和工具步骤都有状态、预算、取消、权限、持久化记录和 SSE 事件；模型只是闭环里的可替换推理后端，不能绕过工具白名单和停止策略。
4. **一个简单的公式**：`Agent = Goal + LLM Model + Observe/Act Loop + Context + Tools + Policy + Memory/Persistence + Observability`。其中每一项都不能直接等同于大模型本身。

## 可能追问

1. **追问：Agent 和 Prompt Engineering 有什么区别？**
   回答：Prompt 只是给模型的输入约束；Agent 还要围绕目标执行多步闭环，处理工具观察回填、停止条件、状态持久化和失败恢复。Prompt 写得好可以改善单次输出，但替代不了自主闭环。

2. **追问：为什么 CraftingTable 不直接让大模型写代码执行？**
   回答：当前 Agent 的能力边界是注册工具，不是任意代码执行。工具是部署时定义的能力，执行前有白名单和参数校验，结果会持久化到 `ToolInvocation`。这比把任意命令或脚本交给模型安全、可审计，也便于测试。

3. **追问：为什么要把模型封装成 `ModelPort`？**
   回答：这样 Agent Core 只依赖模型调用协议，不依赖具体供应商。当前是 OpenAI-compatible 适配器，后续更换模型不需要改动 ReAct 循环、工具循环、策略和持久化语义。

4. **追问：模型会不会自己决定停止？**
   回答：模型可以通过不返回 Tool Call 表示本轮想结束，但 Agent 不只相信模型。Run 还有 `maxSteps`、`maxToolCalls`、取消、错误和持久化失败等停止条件；预算耗尽会由 Core 明确终止 Run。

## 证据核对

- [x] 已读取当前代码
- [x] 已核对设计文档和策略常量
- [x] 已区分现状、历史方案和提案
- [x] 已检查公开内容不含内部敏感信息
