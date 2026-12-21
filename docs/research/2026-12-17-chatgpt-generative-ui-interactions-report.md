# ChatGPT Generative UI 交互测绘

日期：2026-12-17
关联需求：AG-17
文档类型：运行时交互研究报告
结论范围：当前账号、当前 ChatGPT 会话版本，以及已保存的 DIL/宿主运行时证据

## 0. 先给结论

ChatGPT 的 Generative UI 不是“所有按钮都发一条消息”，也不是“模型生成一个网页后放在末尾”。

当前可证的主链路是：

```text
模型生成受限 DIL JSX / 受控组件描述
  -> ChatGPT 宿主的 DIL runner 解释
  -> 映射为 React 原生组件树
  -> 用户操作触发本地状态、宿主浮层、宿主 RPC 或新模型轮次
```

因此，研究交互时至少要分五层：

1. **可声明**：模型能写出合法的 DIL 节点。
2. **可渲染**：当前宿主能将节点解析成真实 DOM。
3. **可交互**：用户点击、输入、悬停或拖拽后状态确实改变。
4. **可执行宿主动作**：复制、打开 URL、打开实体详情、打开浮层等。
5. **产生外部副作用或新模型轮次**：系统剪贴板、外部网页、业务面板或新的用户消息。

组件注册表里存在某个节点，不等于当前模型会生成它；“按钮可点击”也不等于网络、存储、文件或系统权限可用。

本报告的直接产品结论是：

- 表单、滑块、Tab、筛选、排序、图表、Flashcard 等，优先在当前消息内的 Widget 状态中完成，不触发模型。
- 需要宿主能力时，调用受控动作，例如 `openUrl`、`openEntityDetail`、`openImageLightbox`、`copy`。
- 只有用户意图需要模型继续推理、把结果写入对话上下文或启动新任务时，才调用 `issueNewTurn`。
- ChatGPT 当前的主交互面是“消息内嵌的受控应用”，不是“消息完成后追加一个结果卡”。

## 1. 范围、证据与边界

### 1.1 本次采用的真实运行时会话

- ChatGPT 主会话：
  <https://chatgpt.com/c/6b216db9-a1b0-83ec-8d97-30591eb0ef70>
- ChatGPT 运行时探针会话：
  <https://chatgpt.com/c/6b21778c-56e0-83ec-9bdc-90fc68f0de86>

已有原始证据目录：

`C:/Users/李晓伟/Documents/Codex/2026-12-16/rev/work/generative-ui-rev`

### 1.2 证据等级

| 标记 | 含义 |
| --- | --- |
| `runtime-observed` | 在真实 ChatGPT 页面看到节点、DOM、资源或系统行为 |
| `runtime-interaction-verified` | 不只看到，还完成点击、输入、切换、读回或刷新验证 |
| `declared-in-panel` | 模型在探针回复中声称支持或拒绝，但没有独立验证 |
| `static-registry` | 从当前 DIL / host registry 或函数源码直接得到 |
| `derived` | 由多个静态和运行时事实推导，尚未逐项执行闭环 |
| `inferred` | 合理归纳，不能当成单次实测成功 |
| `unknown` | 当前账号、资源、登录条件或测试入口不足 |
| `blocked` | 当前环境明确限制 |

本报告不会声称已经穷尽所有账号、地区、套餐、A/B 实验和未来版本。这里的“完整”是指：

> 对当前可访问运行时中可观察到的交互类型、控件族、动作层和生命周期，做一张可复核的分类图，并把未闭环项明确标出。

### 1.3 运行时计量口径

本次采集的当前 `dil-runtime-registry.json` 记录了：

- **112 个 DIL 注册键**，见 `components.keys`。
- **32 个 resolved host component**，见当前 JSON 的 `dilComponents.keys`。

早期主报告草稿曾写作“33 个 resolved components”；以当前落盘 JSON 重新计数为 **32**。两种数字的差异属于采集/汇总口径问题，不能把“32”或“33”当成模型每次都能生成的组件数量。

注册键包含基础布局、表单、浮层、媒体、学习、航班、地图、图表和内部边界节点，不等于全部模型可生成。`components.keys` 和模型实际使用的 schema 是两套不同事实。

## 2. 架构：ChatGPT 做的是宿主解释组件树

### 2.1 运行链路

当前证据支持的链路：

```text
model
  -> DIL JSX source
  -> https://cdn.platform.openai.com/deployments/dil/v15/runner.html
  -> sandbox="allow-scripts"
  -> host renderer / React fiber
  -> data-d-component 原生节点
  -> GenUI host RPC / persistence / resource resolution
```

关键观察：

- runner 是跨域 iframe，`sandbox` 只允许脚本。
- 模型侧使用的是 DIL 组件和有限运行时，不是把任意 HTML、CSS、JavaScript、iframe URL 交给页面执行。
- 交互状态通过 `DIL.useState(value, { key })`、`DIL.useMemo`、条件分支和宿主动作实现。
- `data-d-component` 是识别真实宿主组件的重要 DOM 线索，但仅看到该属性仍不能证明业务副作用已完成。

### 2.2 宿主负责的横切能力

宿主 runtime 现场可见的能力包括：

- 组件注册和 schema/解析。
- 主题、尺寸、无障碍和 Responsive 布局。
- 受控 Popover、Tooltip、Modal 和 Radix 浮层。
- 异步资源解析：图片、媒体、实体、文件、引用等。
- Widget 状态持久化：`hydrate`、`getItem`、`setItem`、`flush`、`flushAndConfirm`。
- GenUI RPC：`copy`、`openUrl`、`issueNewTurn`、`openEntityDetail`、`openImageLightbox` 等。
- 新轮次、分享、插件工具、语音和业务实体入口。

这不是通用浏览器 API 集合。比如宿主可能有 `openUrl`，不代表 Widget 内部可以任意 `fetch()`；可能有复制动作，不代表可以读取剪贴板。

## 3. 七类交互语义

### 3.1 本地状态更新

典型控件：

- Slider
- Input / Textarea
- Checkbox
- Radio / Radio group
- Select
- Date picker
- Segmented control / Tab
- Button / Pressable

实测：

- Slider 从 `65` 调到 `80`，指标、图表和表格同时重绘。
- Growth 从 `12` 调到 `14`，派生指标继续更新。
- 两个计数器分别从 `2/4` 改成 `3/5`，状态槽互不串扰。
- Checkbox、Radio、Select、Text、Number、Date 均可读回变化。
- Tab、条件隐藏和重新显示后，同一 Widget 内的父级状态保留。

语义：不产生新的用户消息，不发起模型轮次。

### 3.2 本地派生计算与重绘

实测：

- `DIL.useMemo` 根据 Slider、搜索词、排序键计算表格行和图表数据。
- 搜索会过滤行；切换排序字段和升降序会重排表格。
- Bar / Pie / Segment 视图切换改变图表声明或控制状态。
- 图表、表格和指标的数字会随本地状态同步更新。

语义：数据和计算公式仍在当前 `render_ui`/DIL 文档中，模型只负责声明初始数据和逻辑，不需要每一帧回调模型。

边界：

- 允许组件根据已经校验的数字计算样式宽度、柱高、颜色和比例。
- 不应允许模型把任意字符串写入 CSS、`className`、`href` 或 DOM 属性。
- 外部数据刷新应走宿主受控的 `refreshWidget`/动作，不应让组件自行任意请求。

### 3.3 本地条件分支与视图导航

实测：

- Dashboard / 分析视图 Tab。
- 生命周期、媒体、宿主动作、能力矩阵 Tab。
- 展开/收起详情。
- 条件隐藏/重新显示计数器区域。
- Flashcard 正面/答案切换、上一张/下一张。

语义：视图导航和条件渲染属于 Widget 内部，不应被设计成每条按钮都创建消息。

### 3.4 宿主原生浮层和无障碍节点

#### Popover

合法结构必须是：

```text
popover
  popover-trigger
    ...trigger content...
  popover-content
    ...overlay content...
```

实测：

- 合法 trigger 点击后 `aria-expanded=true`。
- 出现独立的 `[data-radix-popper-content-wrapper]`。
- 内容中形成 `role=dialog` 的宿主浮层。

错误结构：

```text
popover-trigger
  button
```

只点击内部普通 `<button>` 可能只执行普通按钮回调，不打开宿主浮层。测试时应优先点击或按 Enter 触发 `popover-trigger` 本身。

#### Tooltip

实测：

- `pressable.tooltip` 可生成真实 `role=tooltip`。
- hover 后出现宿主提示气泡。

语义：Tooltip 是宿主辅助语义，不是模型文本拼接的普通 `<div>`。

#### Host modal

- 宿主 registry 存在 `host-modal`，有 `open`、`onOpenChange`、`title`、`description`、`closeLabel`、`maxWidth` 等能力。
- 通过宿主 fiber 注入可观察到真实 `role=dialog`、标题、描述、内容和关闭按钮。
- 当前模型探针没有稳定写出合法 `host-modal` 节点，因此：
  - 宿主存在：`runtime-observed` / `static-registry`。
  - 模型可生成：`unknown` / `model-unsupported in current probe`。
  - 真实业务 modal 闭环：`unknown`。

#### Map overlay

- `MapWidgetV3` 在真实页面渲染地图，点击地点可打开信息，展开后可出现全屏 `role=dialog`。
- 弹层内可见真实 `canvas.mapboxgl-canvas`、Mapbox marker、缩放控件。
- 这是宿主地图和浮层能力，不等于 Widget 获得任意 GPS 或任意地图 API。

### 3.5 宿主业务能力

这类交互不改变当前模型上下文，但会调用宿主提供的受控 UI 能力：

- `copy`
- `openUrl`
- `openEntityDetail`
- `openImageLightbox`
- `openVideoLightbox`
- `openPlaceMap`
- `openFileCitation`
- `openFileNavList`
- `startVoiceMode`
- `requestLocationPermission`
- `share`
- `prefillComposer`
- `navigateToFeature`
- `launchEcosystemWidget`
- `refreshWidget`

这些动作的可用性来自 `supportedClientActions`、`GenUI` 函数和具体 resolved component，不应由模型自由发明。动作通常需要用户手势，Host 负责权限、焦点恢复、错误反馈和安全边界。

### 3.6 新模型轮次

实测 `GenUI.issueNewTurn`：

- 点击后当前聊天新增用户消息。
- 聊天进入新的模型处理轮次。
- 不是单纯的 Widget 本地状态，也不是宿主浮层。

适合使用：

- 用户点击“继续分析这些选择”。
- 用户确认后需要模型根据表单内容继续推理。
- 当前 UI 还需要下一轮工具调用或上下文更新。

不适合使用：

- 搜索筛选。
- 本地计算器。
- Tab 切换。
- Flashcard 翻面。
- 仅仅展开一段本地详情。

### 3.7 外部副作用

需要把“动作被调用”和“副作用完成”分开：

| 动作 | 当前证据 | 结论 |
| --- | --- | --- |
| `openUrl` | 点击后创建 `https://example.com/?utm_source=chatgpt.com` 新标签页 | 已观察 |
| `issueNewTurn` | 新增用户消息并开始模型回复 | 已观察 |
| `openEntityDetail` | 右侧打开 National Library Board Singapore 实体栏 | 已观察 |
| `copy` | `GenUI.copy` 调用可见；不同实验轮次的系统剪贴板回读结果不一致 | 动作入口已观察，副作用不能写成稳定 PASS |
| `openImageLightbox` | `GenUI`/宿主动作表存在，当前模型探针未闭环 | `static-registry`，业务闭环 unknown |
| `openVideoLightbox` | supported client action 存在，未观察真实播放/关闭闭环 | `static-registry`，unknown |
| `requestLocationPermission` | supported client action 存在，未做系统权限闭环 | `static-registry`，unknown |
| `refreshWidget` | 宿主 GenUI RPC 存在，未做外部数据刷新闭环 | `derived`，待验证 |

## 4. 控件目录

### 4.1 基础输入控件

| 控件 | 当前状态 | 运行时行为 | 是否应触发模型 |
| --- | --- | --- | --- |
| `button` | 已验证 | `onClick` 更新本地状态或调用宿主动作 | 默认否 |
| `pressable` | 已验证 | 可点击，也承载 tooltip、ARIA 和图像查看 | 默认否 |
| `checkbox` | 已验证 | `true/false` 切换并读回 | 否 |
| `radio` / `radio-group` | 已验证 | 单选状态切换 | 否 |
| `select` | 已验证 | 选项切换、排序 | 否 |
| `input` | 已验证 | 文本、数字、搜索输入 | 否 |
| `textarea` | registry 存在 | 多行输入 | 默认否 |
| `slider` | 已验证 | 数值范围、步长、联动计算 | 否 |
| `date-picker` | 已验证 | 弹出年月和日期网格，选择日期 | 否 |
| `chip-input` | registry 存在 | 标签/多值输入，样本未完整交互 | 默认否 |
| `form` | registry 存在 | 宿主表单容器和提交语义，当前样本未完整闭环 | 取决于提交动作 |

当前探针中的 `toggle` 和独立 `file upload` 没有作为独立原生控件闭环：

- Toggle 可以用 Checkbox/Pressable 表达，但不能将 checkbox 替代写成宿主 Toggle 已支持。
- File Upload 需要宿主资源/文件能力；当前模型探针没有独立控件 schema，也没有观察到原生 file chooser。

### 4.2 表单提交和阻塞交互

ChatGPT 的本地输入控件不等于 CraftingTable 的阻塞式 `ask_question`。两者应分开：

- **本地表单**：值留在 Widget 内，适合筛选、计算和展示。
- **阻塞表单**：提交后必须把结构化结果回填给当前 Run，适合 Agent 等待用户输入。
- **新轮次表单**：提交后创建用户消息并继续对话，适合用户主动开始新的任务。
- **纯宿主动作**：提交后打开地图、实体、图片或外部链接，不创建用户消息。

一次点击只能选择一个明确语义，不能同时“本地提交、发消息、刷新数据”却没有状态机。

### 4.3 导航控件

已验证：

- `segmented-control`
- Tab 内容切换
- 条件渲染
- Carousel / card index 的上一张、下一张

交互结果：

- 内容切换不增加聊天消息。
- 同一 Widget 内的父级状态会保留。
- 真正的宿主 remount、跨实例隔离和刷新恢复需要单独验证，不能从 Tab 切换推导出来。

## 5. 内容与数据组件

### 5.1 文本、布局和语义

已验证或 registry 存在的节点包括：

- `title`、`text`、`caption`、`bold`、`italic`、`strikethrough`、`underline`
- `box`、`row`、`col`、`stack`、`grid`、`card`、`bento`
- `badge`、`divider`、`spacer`、`list`、`blockquote`
- `table`、`table-row`、`table-cell`、`table-section`
- `code`、`math`、`text-only-markdown`

这些是声明式展示节点。`text-only-markdown` 和 `read-only-html-view` 也不能被解释为模型可注入任意 HTML；真实渲染仍由宿主策略决定。

### 5.2 表格、筛选和排序

实测：

- 表格按列展示名称、指标和增长率。
- 搜索框过滤行。
- Select 选择按指标、增长率、名称排序。
- 按钮切换升序/降序。
- 行数、总数和图表一起重绘。

产品语义：

```text
数据已经随当前响应返回
  -> 搜索、筛选、排序、分页、切换列
  -> 本地状态完成
```

只有“需要服务端重新查询”时才应走数据刷新动作；只有“需要模型解释新结果”时才应开启新轮次。

### 5.3 图表和可视化

已验证：

- `chart` 的 line / bar / pie 类型。
- `pie-chart`、`segmented-bar-chart` 在宿主 registry 中存在，部分通过宿主注入渲染。
- `plot-surface`、`plot-tooltip`、`plot-overlay` 有宿主注册项。

已验证交互：

- Bar / Pie / Segment 控件切换。
- Slider 联动图表。
- 表格与指标随数据重算。

当前边界：

- `plot-surface` 等复杂 plot API 未见模型稳定生成。
- 图表内 tooltip、缩放、刷选是否全量可用仍是 `unknown`。
- 从 registry 存在不能推导所有图表类型都可被当前模型生成。

### 5.4 媒体和资源

| 组件 | 当前结论 |
| --- | --- |
| `AsyncImage` | 已验证真实加载，`naturalWidth/naturalHeight > 0`；隐藏和恢复改变 DOM |
| `AsyncImageGroup` | resolved component，样本未完整闭环 |
| `AsyncVideo` | registry 存在；缺少合法 resource ref，未证明真实播放 |
| `Image` / `GenImage` / `ProductImage` | 宿主资源族存在，部分静态 registry |
| `youtube` | registry 存在，注入节点可观察到；真实 iframe、加载、播放未闭环 |
| `lottie` | registry 存在；真实动画播放未闭环 |
| `SpeechSynthesizer` | 宿主 speechSynthesizer API 存在；真实语音播放未闭环 |
| `Audio` | 当前模型探针没有稳定原生音频组件 |
| `svg` | 已验证可见 SVG |

结论：资源解析是一项宿主能力，不是模型自由加载任意 URL。

### 5.5 地图和位置

已验证：

- 静态新加坡坐标地图可渲染。
- 点击地点可出现地点信息。
- 展开地图可进入宿主全屏 dialog。
- 地图弹层内是真实 Mapbox canvas，不是图片伪造。

未证明：

- 设备 GPS。
- 任意位置权限授权。
- 真实路线规划和后端地图服务闭环。

位置动作存在，不等于模型每次可读取当前位置。

## 6. 浮层、浮卡和触摸交互

### 6.1 Popover / Tooltip / Modal

已见 DOM：

- Popover trigger。
- `data-radix-popper-content-wrapper`。
- `role=dialog`。
- `role=tooltip`。
- host modal 的 `role=dialog`。

对 CraftingTable 的映射不应是“允许模型填写任意浮层 HTML”，而应是：

```text
render_ui(document)
  -> 宿主白名单节点
  -> 宿主决定 portal、focus trap、Escape、ARIA、移动端 sheet
```

### 6.2 Flashcard

当前模型探针可生成本地翻转卡：

- 正面 `QUESTION · 2/3`
- 点击后显示 `ANSWER · 2/3`
- 上一张、下一张更新索引

宿主 `flashcard-flip` 也存在，要求两个 children（question/answer）；注入实验可渲染真实结构。两者不能混写：

- 本地状态卡片：当前模型的普通组件组合。
- Host flashcard：宿主 registry 的专用组件。

### 6.3 Swipe Stack

宿主源码显示：

- `activeKey`
- `dismissDirection`
- `onSwipeLeft` / `onSwipeRight`
- `restoreDirection`
- 触摸拖拽、动画、恢复

当前模型探针没有稳定生成真实 swipe-stack，只生成了按钮驱动的本地索引。手势闭环仍是 `unknown`。

## 7. 状态生命周期

### 7.1 当前已验证

- `DIL.useState(initial, { key })` 在 Widget 内部保存值。
- 同一 Widget 的两个状态槽相互独立。
- Tab 切换和条件隐藏/显示后，父级状态保留。
- 页面完整 reload 后，探针 A/B 状态从 `3/5` 恢复为 `3/5`，说明该路径存在宿主 keyed state hydrate。

### 7.2 尚未验证

- 两个独立 Widget 挂载实例之间的状态隔离。
- 真正销毁后重新生成相同 Widget 的恢复。
- 不同消息、不同会话、不同账号之间的隔离。
- 刷新时正在进行中的 Run 与 Widget 的竞态。
- 用户停止 Run 后再次提交 Widget 的行为。

### 7.3 Host persistence API

当前宿主持久化对象可见：

```text
subscribe
getSnapshot
hydrate
getItem
setItem
markInteraction
resaveLocalState
flush
flushAndConfirm
claimWidgetUpdate
dispose
```

这说明宿主有内部持久化层，但模型侧 `__modelGenUI` 没有直接暴露一个通用 `save/read` API。模型不能因此宣称任意值已经持久化。

对 CraftingTable 的启示：

- 业务状态仍应由现有 Zustand/Store 和服务端 ToolInvocation 管理。
- Widget 只保存可重建的展示状态。
- 阻塞表单的最终值要由 ToolResult 确认，不应只依赖客户端本地 state。

## 8. 宿主动作目录

### 8.1 当前 GenUI / model-side 动作

现场可见的 `GenUI` 动作包括：

```text
runAction
dispatchAction
dispatchWidgetAction
dispatchWidgetClientAction
copy
openUrl
share
issueNewTurn
openShoppingBrowse
openEntityDetail
openChatGptPlanReview
launchEcosystemWidget
runPluginTool
triggerAgenticHandoff
openImageLightbox
refreshWidget
music_toggle
useMusicPlayer
play_song
pause_song
```

其中“可见函数”不等于“当前模型 schema 可生成”或“业务动作成功”。需要分别验证：

1. 动作是否在 model wrapper 中暴露。
2. 动作是否需要当前 supported client action。
3. 动作是否需要具体插件、资源或用户手势。
4. 动作是否真正改变了外部状态。

### 8.2 动作语义表

| 动作 | 本地状态 | 模型新轮次 | 外部/宿主副作用 | 典型用途 |
| --- | --- | --- | --- | --- |
| `copy` | 可选 | 否 | 剪贴板 | 复制结果 |
| `openUrl` | 否 | 否 | 新标签页 | 参考链接 |
| `issueNewTurn` | 否 | 是 | 新用户消息/新模型轮次 | 继续分析 |
| `openEntityDetail` | 否 | 否 | 右侧实体面板 | 商品、地点、机构 |
| `openImageLightbox` | 否 | 否 | 图片查看器 | 查看证据图片 |
| `openVideoLightbox` | 否 | 否 | 视频查看器 | 观看视频 |
| `openPlaceMap` | 否 | 否 | 地图面板 | 地点定位 |
| `openFileCitation` | 否 | 否 | 文件/引用面板 | 证据追踪 |
| `requestLocationPermission` | 否 | 否 | 系统权限 | 当前位置 |
| `launchEcosystemWidget` | 否 | 否 | 生态 Widget | 更重的应用 |
| `refreshWidget` | 可能 | 否 | 重新加载资源/数据 | 实时刷新 |
| `dispatchAction` | 否 | 视 payload | 宿主/服务端动作 | 受控业务命令 |
| `share` | 否 | 否 | 分享流程 | 分享消息/区域 |
| `runPluginTool` | 否 | 可能 | 插件工具 | 需要真实插件 |

### 8.3 关键边界

- `copy` 不是 Clipboard Read；当前没有通用读取能力。
- `openUrl` 不是任意 `fetch`。
- `issueNewTurn` 不是刷新 Widget，而是聊天语义上的新用户输入。
- `refreshWidget` 不是普通 React `setState`，它属于宿主资源生命周期。
- `dispatchAction`、`dispatchWidgetAction` 和 `dispatchWidgetClientAction` 的 handler 目标不同，不能混用。

## 9. 特殊宿主组件族

这些能力主要来自宿主 registry，并不代表当前模型在普通对话中都会生成。

### 9.1 航班

registry 和注入实验可见：

- `flight-stage`
- `flight-search-controls`
- `flight-airport-picker`
- `flight-airport-autocomplete`
- `flight-calendar-modal`
- `flight-passenger-popover`
- `flight-results-*`
- `legacy-map-thumbnail`

状态：

- 宿主节点可渲染：部分 `runtime-observed`。
- 机场 combobox、日历 modal、乘客 popover：部分注入观察。
- 当前模型普通探针未稳定生成完整 flight flow。
- 真实航班搜索、价格刷新、预订副作用：`unknown`，不能从组件存在推导。

### 9.2 学习和自动化

registry 存在：

- `lesson-exercise`
- `automation-goal-card`
- `learning-course-icon`
- `flashcard-flip`
- `swipe-stack`

状态：

- 宿主 lesson 控件和 automation card 曾通过注入渲染。
- 普通模型探针没有完整生成这些 schema。
- 题目检查、重试、课程推进、自动化目标保存的真实业务语义仍未闭环。

### 9.3 商品、引用、文件和记忆

resolved host components 包含：

- `ProductCard`
- `ProductImage`
- `Citation`
- `CodeCite`
- `FileCite`
- `FileNavList`
- `MemoryCite`
- `Entity`
- `NewsCarousel`
- `LinkCard`
- `SharedActivityPlanner`
- `SupportCaseReview`

这些组件的实现通常包含资源解析、实体引用、文件引用、点击动作和宿主数据绑定。它们是 ChatGPT 宿主能力，不是 CraftingTable 首版必须复刻的组件表。

### 9.4 媒体和音乐

运行时可见：

- `SpeechSynthesizer`
- `speechSynthesis.createSession`
- `dictation` ready
- `music.available`
- `play_song`
- `pause_song`
- `music_toggle`

但本次没有完成：

- 语音播放成功。
- 录音/听写成功。
- 音乐实际播放和暂停。
- 音频权限与用户手势闭环。

因此只能写成宿主运行时存在，不能写成“ChatGPT 已在本次样本中播放音频”。

## 10. “模型可生成”与“宿主存在”的分离

当前最容易误判的地方：

| 事实 | 不能推出 |
| --- | --- |
| 组件在 112 个 registry 键里 | 当前模型会主动生成 |
| 模型写出了普通卡片 | 宿主专用组件可用 |
| 宿主注入能渲染组件 | 当前模型 schema 支持该组件 |
| 按钮调用了动作函数 | 动作副作用完成 |
| 媒体节点存在 | 资源加载成功 |
| 页面出现 `role=dialog` | 业务操作提交成功 |
| Popover trigger 被点击 | 浮层真的打开 |
| 页面刷新后一位数字恢复 | 所有状态和跨实例都持久化 |

这正是“受控声明式 Generative UI”的核心工程价值：把模型能力、宿主注册能力、用户手势和副作用状态拆开管理。

## 11. 对 CraftingTable `render_ui` 的映射建议

### 11.1 动作类型必须分开

不要把现有 `send_prompt` 当成所有交互的唯一出口。建议在概念层明确四类动作：

```text
local_state
  -> 更新当前 Widget 的本地筛选、展开、排序、Tab、计算

host_action
  -> 打开链接、图片、实体、地图、引用、分享等宿主能力

issue_new_turn
  -> 创建普通用户消息，开始新的 Agent Run

refresh_data
  -> 由宿主或服务端重新查询、解析或更新资源
```

如果首版只能实现一个通用 `action` 字段，也必须在运行时用 `action.kind` 分支校验，并在模型输入 schema 中保持扁平，避免 `anyOf`/`oneOf` 触发 MiMo 的字符串化问题。

### 11.2 展示文档与阻塞表单分开

- `mode=display`：内容、图表、表格、卡片、本地轻交互。
- `mode=form`：需要当前 Run 等待并回填结构化答案。
- `mode=display + issue_new_turn`：用户明确点“继续分析”时才创建新轮次。
- 不要把阻塞表单提交伪装成普通消息发送。

### 11.3 安全边界

首版应只允许：

- 白名单 block 和字段类型。
- 纯文本、数字、布尔值、数组和枚举值。
- 组件内部根据已验证数值计算样式。
- 受控 host action ID 和明确参数 schema。

应禁止：

- 任意 HTML/JS/CSS。
- iframe 和外部脚本。
- 模型指定任意 `className`、`style`、`href`、DOM 属性。
- 未注册组件名和未注册动作。
- Widget 直接访问浏览器存储、网络、文件系统或剪贴板。

### 11.4 刷新和停止

建议按以下优先级实现：

1. Widget 状态从 `ToolInvocation` 参数和结果是唯一可恢复来源。
2. `mode=form` 的结果必须由服务端 ToolResult 确认。
3. 刷新后如果已提交，锁定表单或展示“等待最终结果”，不要重复提交。
4. Run 停止后，本地交互可保留，但不能再创建新轮次或提交阻塞表单。
5. 重新提交使用确定性的请求指纹和幂等键。

### 11.5 消息内嵌布局

ChatGPT 的交互内容是在 assistant 消息内部随内容流出现的，不是所有内容渲染完后再追加一张独立结果卡。CraftingTable 也应：

- 在助手消息的 Markdown/内容流中路由 ToolPart。
- 让卡片、图表、表单落在其对应文字段落的位置。
- 不要把所有交互卡片统一追加到消息尾部。

## 12. 证据索引

主报告：

- `C:/Users/李晓伟/Documents/Codex/2026-12-16/rev/work/generative-ui-rev/generative-ui-rev-report.md`
- `C:/Users/李晓伟/Documents/Codex/2026-12-16/rev/work/generative-ui-rev/generative-ui-competitor-report.md`
- `C:/Users/李晓伟/Documents/Codex/2026-12-16/rev/work/generative-ui-rev/generative-ui-live-competitor-report.md`

核心运行时证据：

- `dil-runtime-registry.json`
- `genui-actions.json`
- `opgenui-flags.json`
- `round-50-chatgpt-runtime-function-sources.json`
- `probe-01-chatgpt-dil.js`
- `probe-03-chatgpt-dil.js`
- `round-37-chatgpt-probe03-inspect.json`
- `round-40-chatgpt-media-overlays.json`
- `round-51-chatgpt-persist-reload.json`
- `round-52-copy-openurl.json`
- `round-53-copy-openurl-real-click.json`
- `round-54-chatgpt-entity-issue-turn.json`
- `round-55-chatgpt-probe04-popover.json`
- `round-66-chatgpt-host-modal.json`
- `round-69-chatgpt-media-suite.json`
- `round-70-chatgpt-charts-hidden.json`
- `round-71-chatgpt-flight-hidden.json`
- `round-72-chatgpt-learning-popover.json`
- `round-78-chatgpt-asyncvideo-state.json`

证据解释规则：

- 看到 `PNG` 只能证明画面出现，不能单独证明交互或副作用成功。
- 看到 JSON 中的文本字段只能证明页面文本/DOM，不等于模型真实执行。
- “模型探针自己显示 PASS”不能替代独立点击、读回和资源检查。
- 本轮报告优先采用可指向具体 DOM、事件、读回值或宿主对象的证据。

## 13. 仍未闭环的问题

以下问题不应在 CraftingTable 或对外报告中写成已完成：

1. 当前模型是否能对所有账号和版本稳定生成 `host-modal`。
2. YouTube、Lottie、AsyncVideo、SpeechSynthesizer 的真实播放闭环。
3. 独立 Widget 实例之间和真正 remount 后的状态隔离。
4. 跨会话、跨账号、跨主题的持久化边界。
5. 文件选择器和真实文件上传。
6. 系统位置权限与 GPS。
7. 任意业务实体的真实数据加载和错误恢复。
8. `copy` 副作用在不同版本上的稳定性。
9. Flight、Lesson、Automation、Product 业务流的真实服务端提交。
10. 所有地图/图表 tooltip、刷选、缩放和键盘交互的完整无障碍闭环。

## 14. 一句话总结

ChatGPT 的 Generative UI 是：**模型写受限声明式组件，宿主负责渲染、状态、浮层、资源和动作，本地交互不等于发消息，只有明确的 `issueNewTurn` 才进入下一轮模型推理。**

对 CraftingTable 而言，最重要的不是复制 ChatGPT 的组件数量，而是复制这条边界：

```text
受控 render_ui
  + 本地轻交互
  + 受控 host action
  + 阻塞表单 ToolResult
  + 明确的新轮次动作
  + 可恢复、幂等、可验证的状态机
```
