# Agent Generative UI 参考调研

日期：2026-12-16
状态：调研完成，待方案评审
关联需求：AG-17

## 1. 调研范围

本次调研以两份真实会话的可见行为为产品基线：

- ChatGPT「解释生成式UI举例」：
  <https://chatgpt.com/c/6b216db9-a1b0-83ec-8d97-30591eb0ef70>
- Claude「作为Agent的用户体验与功能」：
  <https://claude.ai/chat/49994d8c-d66a-3a0b-8964-961a800ab3a1>

调研目标是回答三个问题：

1. 两个产品在对话中实际呈现了哪些 Generative UI 形态。
2. 哪些行为适合 CraftingTable 当前的单用户 Agent Chat。
3. 如何在不执行模型生成 HTML/JavaScript 的前提下实现同类交互。

本文只记录产品行为、实现约束和取舍，不复制产品内部实现。具体契约与交付顺序见
[Generative UI 设计](../superpowers/specs/2026-12-16-craftingtable-agent-generative-ui-design.md)
和[实施计划](../superpowers/plans/2026-12-16-craftingtable-agent-generative-ui.md)。

## 2. ChatGPT 参考

会话中展示了四类界面：

| 场景 | 界面行为 | 可复用点 |
| --- | --- | --- |
| 旅行规划 | 按天展示行程，底部提供“进一步规划行程”动作 | 结构化内容加后续动作按钮 |
| 销售分析 | 指标、趋势图、建议问题 | 指标卡、图表、可继续追问 |
| 商品比较 | 商品图片、价格、描述并列比较 | 比较卡、统一项目字段 |
| 学习测验 | 单选项、提交、即时对错反馈 | 客户端本地交互状态 |

共同特征：

- UI 出现在 assistant 消息内部，不是跳转到独立页面。
- 模型决定使用哪种信息组织和视觉层级。
- UI 中的按钮可以继续产生一次用户消息。
- 测验等轻交互可以只在客户端完成，不必切换 Run。
- 展示内容、操作入口和后续对话属于同一上下文。

## 3. Claude 参考

Claude 将会话内生成界面归纳为三种能力：

| 能力 | 界面行为 | 当前是否采用 |
| --- | --- | --- |
| 对话内嵌交互组件 | 图表、表单、可点击演示，点击后可继续对话 | 采用结构化版本 |
| 可发布完整页面/应用 | 生成单文件页面并保存为独立内容 | 本阶段不做 |
| 原生卡片 | 行程、天气、食谱、测验、商品比较、点选式提问 | 采用受控卡片 |

Claude 的演示是一个可实时调节的复利计算器，证明对话内组件可以拥有局部状态。

需要明确的产品边界：

- 两个参考产品展示的是用户体验，不足以证明其内部一定执行任意 HTML。
- Claude 明确提到组件是单文件、自包含并限制外部资源；这不等于
  CraftingTable 应允许模型生成任意可执行代码。
- “可发布应用”与“聊天内 Generative UI”是两个独立能力，不应绑在首版交付。

## 4. 实现模式比较

| 方案 | 优点 | 风险 | 结论 |
| --- | --- | --- | --- |
| 模型生成 HTML/JavaScript | 自由度最高，可快速复刻页面 | XSS、脚本执行、资源加载、持久化兼容、移动端不可控 | 不采用 |
| 模型输出 iframe/Sandbox 页面 | 隔离能力强，接近可发布应用 | CSP、生命周期、消息桥接、离线恢复复杂 | 后续独立评估 |
| 模型输出声明式组件树 | 安全、可持久化、可测试、统一设计系统 | 组件种类受控，不能表达任意页面 | 首版采用 |
| 每种卡片单独一个 Tool | Schema 简单，模型选择清晰 | 工具列表膨胀，共用字段重复 | 不作为首选 |
| 单一 `render_ui` 工具 | 一个契约覆盖展示和表单，复用现有 ToolInvocation | Schema 必须保持扁平，需要严格运行时校验 | 采用 |

单一 `render_ui` 优于多个近似工具，因为它让模型的决策只有“展示什么”和“是否等待
表单提交”，而不用选择十几个工具。为了降低错误率，首版组件类型使用白名单，而不是
任意组件名。

## 5. MiMo 兼容约束

`ask_question` 的真实联调已经证明 MiMo 对顶层 `anyOf` Schema 不稳定，会把对象和
数组字段生成为字符串。Generative UI 的模型输入必须遵守：

- 模型面向参数是单一顶层 `object`。
- 不出现 `anyOf`、`oneOf` 或 discriminated union。
- 不同类型共用同一组字段，由 `mode`、`kind`、`type` 做运行时分支校验。
- 数组元素也使用单一扁平对象，不使用每类组件一套互斥对象。
- 前端解析失败时回退为普通 ToolPart，不执行任何未知组件。

## 6. 与当前 CraftingTable 的匹配

当前已经具备：

- 内置工具注册和 `tool-start` / `tool-result` 事件。
- ToolInvocation 参数、结果和状态持久化。
- SSE 重连、Session Detail 恢复和取消。
- `ask_question` 的阻塞式 Broker 模式。
- ToolPart 专用卡片渲染和 Zustand 提交状态。

因此首版不需要新增消息类型或数据库迁移。`render_ui` 的参数就是 UI 文档，结果就是
展示确认或表单提交结果；刷新后从现有 ToolInvocation 重建。

## 7. 产品取舍

首版采用：

- `mode=display`：非阻塞展示，支持文本、指标、列表、比较、柱状图和本地测验。
- `mode=form`：阻塞表单，提交或跳过后作为 ToolResult 回填当前 Run。
- 展示模式支持 `send_prompt` 动作，点击后创建普通用户消息。
- 所有字段、选项和说明按纯文本渲染。
- 组件使用现有设计 Token、Lucide 图标和响应式布局。

首版暂不采用：

- 任意 HTML、JavaScript、iframe 或第三方脚本。
- 模型指定颜色、间距、字体和任意 CSS。
- 外部资源加载、文件上传、跳转链接和浏览器 API。
- 可发布独立页面、Artifact 编辑器和跨会话分享。
- 多步骤向导、条件显示和复杂表格公式。
- 服务端持久化表单草稿。

## 8. 风险与防范

| 风险 | 防范 |
| --- | --- |
| 模型生成非法或未知组件 | Zod 解析白名单，失败降级为 ToolPart |
| Schema 触发 MiMo 字符串化 | 顶层和块对象全部扁平，无 union |
| 表单提交重复 | `clientRequestId` 幂等，Broker 按 `invocationId` 原子解析 |
| 刷新后表单丢失 | 从 running ToolInvocation 重建，提交状态仍由服务端 ToolResult 确定 |
| Run 结束后继续提交 | ToolInvocation 非 running 或 Run 非 active 时禁用 |
| 操作按钮在当前 Run 中触发新 Run | 展示动作只在会话空闲时启用 |
| 模型文字冒充 HTML | 全部使用 React 文本节点，不用 `dangerouslySetInnerHTML` |
| 移动端卡片撑出滚动条 | 约束宽度、换行、图表可滚动容器和 390px E2E |

## 9. 结论

“和 GPT 一样”应实现为受控的对话内 Generative UI，而不是模型任意生成网页：

1. 模型通过 `render_ui` 输出声明式 UI 文档。
2. CraftingTable 将白名单组件映射为 React UI。
3. 轻交互留在客户端，需要 Agent 接收结果时走阻塞表单和 ToolResult。
4. 复用现有 ToolInvocation、SSE、恢复和 Zustand 状态链路。
5. 先交付卡片、指标、比较、图表、测验和表单，再评估独立可发布页面。
