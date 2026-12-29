# BUG-027 工具结果压缩在极小预算下仍超过 token 上限

| 字段 | 内容 |
| --- | --- |
| 状态 | 已关闭 |
| 严重级别 | P3 |
| 模块 | Agent |
| 发现日期 | 2026-12-29 |
| 发现方式 | 确定性函数探针 |
| 影响版本 | `ab91ac9` |
| 当前分支 | `feat/agent-planning-memory-context` |

## S - 背景（Situation）

AG-09 通过 `packages/agent-core/src/context-budget.ts` 中的
`compressToolMessageContent()` 压缩工具结果模型副本，预算由
`toolMessageMaxTokens` 控制。策略校验允许该值为任意正整数，因此压缩结果必须
始终满足 `estimateTextTokens(content) <= toolMessageMaxTokens`。

## T - 期望（Task）

按[规划、记忆与上下文设计 §4.2](../../docs/superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md)
的预算约束，无论工具结果是普通文本还是 JSON、预算值小到 `1`，压缩函数都不能
返回超过配置上限的内容。

## A - 复现（Action）

```powershell
@'
import { compressToolMessageContent, estimateTextTokens } from './packages/agent-core/src/context-budget.ts';
console.log(estimateTextTokens(compressToolMessageContent('你好世界'.repeat(100), 1).content));
console.log(estimateTextTokens(compressToolMessageContent(JSON.stringify({ a: '你好世界'.repeat(100) }), 1).content));
'@ | pnpm exec tsx -
```

## R - 实际（Result）

实测输出分别为 `2` 和 `10`，都超过 `toolMessageMaxTokens=1`：

- 普通文本回退返回单个宽字符，估算为 2 tokens。
- JSON 回退仍包了一层 `{"truncated":true,"preview":"..."}`，固定包装本身已超过 1 token。

## 根因

1. `truncateTextToTokenBudget()` 在没有任何前缀满足预算时仍回退到首个字符，未确认该字符本身是否可容纳。
2. `compressToolMessageContent()` 的 JSON 兜底无条件包装为固定 JSON 对象，没有检查包装开销是否超过极小预算。

## 修复建议

1. 让 `truncateTextToTokenBudget()` 在按 code point 截断时只返回已确认满足预算的内容；无内容可容纳时返回空串。
2. JSON 兜底在包装后仍超预算时退化为满足预算的普通截断文本。
3. 在 `context-manager.test.ts` 增加普通文本与 JSON 的极小预算回归。

## 修复记录

1. `packages/agent-core/src/context-budget.ts` 按 Unicode code point 二分截断，并只在后缀本身可容纳时附加 `...[truncated]`。
2. JSON 兜底改为直接调用受预算约束的文本截断，不再保留无法容纳的固定包装。
3. `packages/agent-core/src/context-manager.test.ts` 新增普通中文文本与 JSON 的 `maxTokens=1` 回归。
4. 修复提交：`5110f6b`。

## 验证方式

```powershell
pnpm vitest run packages/agent-core/src/context-manager.test.ts
pnpm typecheck
pnpm build:packages
git diff --check
```

验证结果：

```text
pnpm vitest run packages/agent-core/src/context-manager.test.ts: 7 passed
pnpm test: 92 files passed, 1 skipped; 551 tests passed, 3 skipped
pnpm typecheck: passed
pnpm build:packages: passed
git diff --check: passed
```

## 关联

- [Agent 规划、会话记忆与上下文工程设计](../../docs/superpowers/specs/2026-12-29-craftingtable-agent-planning-memory-context-design.md)
- [Agent 规划、会话记忆与上下文工程计划](../../docs/superpowers/plans/2026-12-29-craftingtable-agent-planning-memory-context.md) Task 3
