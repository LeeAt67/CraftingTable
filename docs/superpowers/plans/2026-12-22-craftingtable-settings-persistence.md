# CraftingTable Settings Persistence Implementation Plan

日期：2026-12-22
状态：已交付
关联需求：S-03、S-06
设计：[设置持久化与偏好设计](../specs/2026-12-22-craftingtable-settings-persistence-design.md)
ADR：[ADR-003 设置持久化边界](../../architecture/ADR-003-settings-persistence-boundary.md)

## Global Constraints

- 采用 SDD + TDD，每个任务先写失败测试再实现。
- 追加 `008_settings.sql`，不修改任何已应用迁移。
- 设置读写不得调用或写入 Agent Store、Agent Run 或 Agent Event。
- 外观继续使用本地 `themeStore`；服务端只存域偏好。
- 保持前端 MVC：View 读 Store、调用 Effect；Effect 调用 Model；Model 不感知 Store。
- 所有新增文本文件使用 LF。

## Task 1: Server domain, migration, and API

Files:

- Create `server/internal/settings/settings.go`
- Create `server/internal/settings/controller.go`
- Create `server/internal/settings/settings_test.go`
- Create `server/internal/platform/store/settings_store.go`
- Create `server/internal/platform/store/migrations/008_settings.sql`
- Modify `server/cmd/craftingtabled/main.go`
- Create `tests/e2e/integration/settings.integration_test.go`
- Modify `tests/e2e/integration/migrations.integration_test.go`

- [x] Add integration tests for defaults, partial updates, category validation, persistence, and unchanged Agent state.
- [x] Add migration checksum/default-row assertions.
- [x] Implement domain validation, SQLite repository, independent migration, and controller.

## Task 2: Frontend settings model and cache

Files:

- Create `src/models/settingsContracts.ts`
- Create `src/models/apiSettingsModel.ts`
- Create `src/models/fakeSettingsModel.ts`
- Create `src/models/settingsModel.ts`
- Create `src/models/settingsCache.ts`
- Create `tests/e2e/unit/settings/apiSettingsModel.test.ts`
- Create `tests/e2e/unit/settings/fakeSettingsModel.test.ts`
- Create `tests/e2e/unit/settings/settingsCache.test.ts`

- [x] Add failing tests for field-level API requests, readable errors, fake updates, cache round-trip, and corrupt-cache fallback.
- [x] Implement the settings model contracts, API adapter, fake model, and cache parser.

## Task 3: Settings store, effect, and lifecycle

Files:

- Create `src/controllers/stores/settingsStore.ts`
- Create `src/controllers/effects/useSettingsEffect.ts`
- Modify `src/components/shell/appShell.tsx`
- Create `tests/e2e/unit/settings/settingsStore.test.ts`
- Create `tests/e2e/unit/settings/useSettingsEffect.test.ts`

- [x] Add failing tests for cache fallback, one-time failure notification, successful update persistence, save failure, focus refresh, and storage-event refresh.
- [x] Implement the independent settings Store and Effect.
- [x] Install the Effect lifecycle once in `AppShell`.

## Task 4: Settings page and preference consumption

Files:

- Modify `src/pages/settings/index.tsx`
- Modify `src/components/today/itemTimeline.tsx`
- Modify `src/pages/today/index.tsx`
- Create `src/components/settings/domainPreferences.tsx`
- Modify `tests/e2e/modules/settings/settings.e2e.ts`

- [x] Add UI tests for keyboard-operable segmented controls, default category selection, persisted reload, Quick Capture default category, and 12/24-hour display.
- [x] Add the domain preferences card without changing local appearance controls.
- [x] Consume time format in today's timeline and default category in Quick Capture.

## Task 5: Verification and closeout

- [x] Run focused Go tests and `pnpm test:go`.
- [x] Run focused Vitest and `pnpm test`.
- [x] Run `pnpm typecheck`.
- [x] Run `go build ./...` and `go vet ./...`.
- [x] Run `pnpm test:e2e`.
- [x] Run `git diff --check`.
- [x] Update S-03 / S-06 status and implementation evidence.

## 交付记录

2026-12-22 已完成：

- 新增独立迁移 `008_settings.sql` 和服务端设置 API，默认分类引用分类表。
- 新增 Settings Model / Store / Effect / 本地缓存，窗口聚焦和同源缓存写入会静默重读服务端。
- 设置页新增每周起始日、时间格式和默认分类；时间格式接入今日时间流，默认分类接入 Quick Capture。
- 设置变化不写 Agent Store 或 Agent 表；`useSettingsEffect.test.ts` 和 `settings.integration_test.go` 覆盖了这一边界。
