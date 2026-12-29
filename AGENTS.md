# AGENTS.md

CraftingTable 是一个单用户个人事务工作台：React + TypeScript + Vite 前端，Go 模块化单体后端，本地 SQLite。本文件面向在本仓库工作的 AI agent，说明初始化步骤和不可违反的约定。

## 初始化（每次会话开始前执行）

1. 读取本仓库的 `skills/` 目录，逐个读取各 skill 的 `SKILL.md` 中的 `name` 与 `description`，判断哪些与当前任务相关。
2. 校验 skill 是否已安装到 agent 运行时：

   ```bash
   pnpm skills:check
   ```

   退出码 0 表示已是最新；退出码 1 表示缺失或版本不同，此时询问用户装到哪一级：

   ```bash
   pnpm skills:install --scope user      # 用户级：所有仓库生效
   pnpm skills:install --scope project   # 项目级：只在本仓库生效
   pnpm skills:install --scope both      # 两级都装
   ```

   不带 `--scope` 时脚本会交互询问；非交互环境默认用户级。

3. 两级安装的区别：

   | 范围 | 目标目录 | 生效范围 | 是否入库 |
   | --- | --- | --- | --- |
   | 用户级 | `~/.agents/skills/`、`~/.claude/skills/` | 所有仓库 | 不入库 |
   | 项目级 | `.github/skills/`、`.claude/skills/` | 只在本仓库 | 已 gitignore，不入库 |

4. 安装是幂等的，按目录内容哈希比对，重复执行不会产生副作用。安装完成后，按相关 skill 的流程执行任务，不要凭记忆复述其内容。

仓库 skill 的唯一事实源是根目录 `skills/`（说明见 [skills/README.md](./skills/README.md)）。`~/.agents/skills/`、`~/.claude/skills/`、`.github/skills/`、`.claude/skills/` 都只是安装产物，不要直接改，也不要提交。

## 需求登记（发现明确新需求或 TODO 时必须执行）

[docs/requirements.md](./docs/requirements.md) 是**唯一**的需求清单。它只放一句话索引与状态，详情在链接的调研或设计文档里。

出现以下任一情况，**先在该文档登记一行，再开始动手**：

- 用户明确提出新需求、改进点或缺陷修复。
- 用户在对话或文档里留下 TODO、"以后要做"、"先记一下"、"这个之后处理"之类的意图。
- 设计与调研文档产出了新的待办项。
- 发现必须处理但本次不做的技术债。

登记方式：

1. 选一个未占用的编号，前缀见该文档 §3.1（`T` 今日、`S` 设置、`N` 导航、`A` API、`Q` 质量、`AG` Agent）。
2. 补齐四项：一句话需求、优先级 `P0`/`P1`/`P2`、状态、调研 / 设计文档链接。
3. 调研或设计文档还没写时链接写 `待补`，不要为填满而临时编造文档。
4. 需求来自某份调研或设计时，链接要带文档路径与章节名；同时在 §4 反向索引里登记该文档覆盖了哪些需求。两处都要改，缺一处就查不到双向关系。
5. 实现完成后只改状态列，不删行。

纯提问、代码走读和排查结论不需要登记。判断标准是：这个结论会不会变成未来的工作项。

**调研文档与需求的关系**：调研文档记录"为什么需要、依据是什么、验收标准有多细"，需求清单记录"要做哪些、做到什么程度"。同一件事不要两边各写一份——调研文档里不再新加需求条目，需求清单里也不复制验收标准细节。

## 问题跟踪（发现缺陷时必须执行）

[issues/](./issues/) 是本仓库的**缺陷事实源**，入口索引见 [issues/README.md](./issues/README.md)，维护规范见 [issues/AGENTS.md](./issues/AGENTS.md)。

开工前先看这里：如果 `issues/` 里有本模块状态为 `待修复` 或 `修复中` 的条目，优先修缺陷，不要先做新功能。

规则：

1. 缺陷按模块建目录（`issues/docs/`、`issues/today/`…），一个 issue 一个文件，命名为 `BUG-<三位序号>-<slug>.md`。
2. 每篇必须写齐 S/T/A/R 四段（背景、期望、复现、实际），加上根因、修复建议、验证方式和关联。
3. **实测中发现的问题必须登记到 `issues/`**：页面实测、真实模型或 Provider 联调、集成测试、人工验收中观察到的问题，都要先记录现象、复现条件、证据和影响。暂时无法稳定复现的问题也保留，状态写 `待复现`，不能因为分支、临时性、未定位根因或暂无失败测试而不记录。
4. 仅靠读代码推测、没有实际观察的问题不登记为 bug，写进风险观察并标注「未复现」。
5. 修复时同步改 issue 状态、补提交哈希与回归用例；关闭前必须跑完对应门禁。
6. 新增或改变状态后同步更新 [issues/README.md](./issues/README.md) 索引，两处不一致视为文档未完成。

需求与缺陷不混用：新需求进 [docs/requirements.md](./docs/requirements.md)，已确认的缺陷进 `issues/`。

## 当前仓库 skill

| skill | 用途 |
| --- | --- |
| `agent-harness-eval` | 运行和比较 35 条 Agent Harness 真实模型评测，读取 report/traces 并完成失败归因与合入判断 |
| `worktree-task-flow` | 新需求先建独立 worktree；用户要求时自动合并到主分支、按手册处理冲突并验证 |

## 开发命令

```bash
pnpm typecheck        # tsc --noEmit
pnpm test             # Vitest
pnpm test:go          # go test ./server/... ./tests/e2e/integration/...
pnpm test:e2e         # Playwright
go build ./...        # 后端编译
go vet ./...          # 后端静态检查
```

改动后至少运行与被改范围对应的命令：后端改动跑 `go build ./...`、`go vet ./...` 与相关 Go 测试；前端改动跑 `pnpm typecheck` 与相关 Vitest 用例。

## 不可违反的约定

- 遵循 SDD：功能、行为或架构变化先更新设计与计划文档，再写失败测试，最后实现。
- 前端保持 MVC 依赖方向：View 读 Store、调用 Effect；Effect 调用 Model；Model 不感知 Store；Zustand 是业务状态唯一事实源。
- UI 变更遵循工程化设计规范 §11：使用语义 Token、宽侧栏与统一顶栏；主题模式和强调色只能由 `themeStore` 与共享 `AppearanceControls` 管理。
- SVG 统一做成 `src/components/icons` 下的 React 组件，业务组件只从 `@/components/icons` 导入；不得在页面或业务组件中复制 SVG 路径。
- 后端保持模块化单体：`server/internal/agent/**` 的契约、Run 生命周期与迁移语义不得被非 Agent 需求修改。
- 数据库迁移只新增文件、按序号递增。绝不修改已应用的迁移内容，`schema_migrations` 会记录文件名与 SHA-256，校验不匹配会拒绝启动。
- 所有文本文件使用 LF 行尾，仓库通过 `.gitattributes` 强制；不要引入 CRLF。
- 提交信息用 `type(scope): summary` 形式，`type` 取 `feat`、`fix`、`docs`、`chore`、`refactor`、`test`。

## 相关文档

- [README](./README.md)
- [领域词汇表](./GLOSSARY.md)
- [技术术语表](./docs/glossary.md)
- [问题索引](./issues/README.md)
- [问题跟踪规范](./issues/AGENTS.md)
- [工程化设计规范](./docs/superpowers/specs/2026-11-05-craftingtable-engineering-design.md)
- [工作台布局与主题统一](./docs/superpowers/specs/2026-12-03-craftingtable-workspace-redesign.md)
- [主导航品牌图标](./docs/superpowers/specs/2026-12-03-craftingtable-navigation-brand-mark.md)
- [Agent 设计](./docs/superpowers/specs/2026-11-05-craftingtable-agent-design.md)
- [Agent 架构图](./docs/architecture/README.md)
