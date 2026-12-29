# BUG-001 移动端设置保存偶发显示 Failed to fetch

| 字段 | 内容 |
| --- | --- |
| 状态 | 待复现 |
| 严重级别 | P2 |
| 模块 | Settings |
| 发现日期 | 2026-12-29 |
| 发现方式 | 全量 Playwright E2E |
| 影响版本 | `ab91ac9` |
| 当前分支 | `feat/agent-planning-memory-context` |

## S - 背景（Situation）

设置页通过保存请求持久化每周起始日、时间格式和默认分类，并用 `role="status"`
显示保存结果。`tests/e2e/modules/settings/settings.e2e.ts` 的
`domain preferences persist and converge across windows` 用例在移动端视口验证
保存成功后刷新恢复，以及第二个页面同步更新。

## T - 期望（Task）

按[非 Agent 工作台需求调研 S-03、S-06](../../docs/research/2026-11-05-non-agent-workbench-requirement-research.md)，
偏好保存后应立即生效并显示“已保存”，不需要刷新。

## A - 复现（Action）

在独立端口运行完整 Playwright 套件：

```powershell
$env:E2E_API_PORT='3112'
$env:E2E_AGENT_GATEWAY_PORT='3013'
$env:E2E_FAKE_AGENT_PORT='3212'
$env:E2E_WEB_PORT='4185'
pnpm exec playwright test
```

失败用例位于 `tests/e2e/modules/settings/settings.e2e.ts:35`。随后使用另一组端口
只重跑该移动端用例：

```powershell
$env:E2E_API_PORT='3113'
$env:E2E_AGENT_GATEWAY_PORT='3014'
$env:E2E_FAKE_AGENT_PORT='3213'
$env:E2E_WEB_PORT='4186'
pnpm exec playwright test tests/e2e/modules/settings/settings.e2e.ts --project=mobile --grep "domain preferences persist"
```

## R - 实际（Result）

完整套件中该用例超时，保存状态显示原始浏览器错误：

```text
Expected: "已保存"
Received: "Failed to fetch"
```

失败时产物位于
`test-results/modules-settings-settings.-66ca8-and-converge-across-windows-mobile/error-context.md`。
同一次完整套件中其余 77 条通过、4 条跳过；单独重跑该用例后 1 条通过。

## 根因

待确认。当前只有一次 E2E 失败和一次独立重跑通过的证据，尚不清楚是测试服务瞬时
不可达、客户端保存请求还是其他运行环境影响，也没有捕获到失败时的网络请求和服务端日志。

## 修复建议

待补齐失败时浏览器 Network、API 访问日志与保存 Effect 状态后再确认；当前不基于
单次失败修改实现。

## 验证方式

在脚本化延迟或断网注入下稳定复现后补充断言，并连续运行移动端设置用例至少 3 次，
确认状态回到“已保存”且两个页面收敛到同一偏好。

## 关联

- [非 Agent 工作台需求调研](../../docs/research/2026-11-05-non-agent-workbench-requirement-research.md) S-03、S-06
- [BUG-003（Docs 原始网络错误直接展示）](../docs/BUG-003-tree-load-unrecoverable.md)
