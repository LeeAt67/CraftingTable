# CraftingTable 设置持久化与偏好设计

日期：2026-12-22
状态：已确认
关联需求：S-03、S-06
决策记录：[ADR-003 设置持久化边界](../../architecture/ADR-003-settings-persistence-boundary.md)

## 1. 范围

本文定义服务端域偏好、客户端缓存与设置页交互的具体契约。主题模式与强调色继续由设备本地的 `themeStore` 持有，不进入服务端设置。

## 2. 域偏好

服务端首版保存以下设置：

| 字段 | 取值 | 默认值 | 用途 |
| --- | --- | --- | --- |
| `weekStart` | `monday` / `sunday` | `monday` | 后续周视图和日期选择器的每周起始日 |
| `timeFormat` | `12h` / `24h` | `24h` | 今日时间流中的时间展示 |
| `defaultCategoryId` | 分类 ID 或 `null` | `null` | Quick Capture 新建条目的默认分类 |
| `version` | 正整数 | `1` | 服务端快照版本，每次有效更新递增 |

`defaultCategoryId` 必须引用已有分类。分类被删除时由外键置为 `null`，读取时也会检查关联分类是否存在。

## 3. 服务端契约

### 3.1 读取

`GET /api/v1/settings`

响应：

```json
{
  "data": {
    "weekStart": "monday",
    "timeFormat": "24h",
    "defaultCategoryId": null,
    "version": 1
  }
}
```

### 3.2 字段级更新

`POST /api/v1/settings/update`

请求只包含需要修改的字段：

```json
{
  "timeFormat": "12h",
  "defaultCategoryId": "work"
}
```

清除默认分类时显式发送：

```json
{
  "defaultCategoryId": null
}
```

服务端在当前快照上合并字段，忽略未出现的字段；空对象不递增版本。非法枚举、空分类 ID 或不存在的分类返回 `400 VALIDATION_ERROR`。

## 4. 存储

迁移 `008_settings.sql` 创建单行 `settings` 表，固定主键 `id = 1`。该迁移不修改 `items`、`categories`、Agent 或文档表。

默认分类使用 `REFERENCES categories(id) ON DELETE SET NULL`。更新时间使用固定宽度 UTC 时间；设置更新不产生 Agent Session、Run、RunEvent 或 ToolInvocation。

## 5. 前端

### 5.1 Model / Store / Effect

- `SettingsModel` 提供服务端读取、字段级更新和分类列表读取。
- `settingsStore` 只保存域偏好、分类选项、同步状态和保存状态，不读写 Agent Store。
- `SettingsEffect` 负责请求、缓存写入失败回退、Toast 和窗口生命周期。
- `AppShell` 安装一次全局生命周期；设置页通过同一个 Effect 更新设置和读取分类。

### 5.2 本地缓存

客户端使用 `craftingtable.settings.v1` 缓存最后一次成功读取或保存的服务端快照。缓存只用于首屏和故障回退，服务端成功响应始终覆盖缓存。缓存损坏、版本不合法或存储不可用时退回默认值。

初始读取失败不阻塞其他页面：Store 保留缓存或默认值，Toast 在每个 Effect 生命周期内只提示一次。设置页显示当前处于回退状态，并提供重试入口。

### 5.3 多窗口

- 同一来源内写入缓存后，其他窗口通过 `storage` 事件重新读取服务端快照。
- 窗口重新获得焦点时静默读取服务端快照。
- 服务端按字段更新，因此旧窗口不会用整份快照覆盖它没有修改的字段。

## 6. 设置页

域偏好使用一个独立卡片，包含每周起始日、时间格式和默认分类。模式与选项使用可键盘操作的分段按钮，默认分类使用原生选择控件。保存后立即更新 Store，不需要刷新页面。

时间格式直接作用于今日时间流；默认分类作用于下一次 Quick Capture；每周起始日持久化，等待后续周视图或日期选择器消费。

## 7. 非目标

- 不迁移主题模式和强调色到服务端。
- 不实现跨设备实时推送。
- 不新增账号、成员或租户级设置。
- 不实现设置导出和导入；它们由 S-04 承担，届时只导出服务端域偏好。
