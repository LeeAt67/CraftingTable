import { CalendarDays } from "lucide-react";
import { useId } from "react";
import { cn } from "@/components/utils";
import type { Category } from "@/models/contracts";
import type {
  DomainSettings,
  TimeFormat,
  UpdateSettingsInput,
  WeekStart,
} from "@/models/settingsContracts";
import type {
  SettingsSaveState,
  SettingsSyncState,
} from "@/controllers/stores/settingsStore";

type Props = {
  settings: DomainSettings;
  categories: Category[];
  syncState: SettingsSyncState;
  saveState: SettingsSaveState;
  errorMessage: string | null;
  saveErrorMessage: string | null;
  onUpdate: (input: UpdateSettingsInput) => Promise<unknown>;
  onRetry: () => void;
};

const weekOptions: Array<{ id: WeekStart; label: string }> = [
  { id: "monday", label: "周一" },
  { id: "sunday", label: "周日" },
];

const timeOptions: Array<{ id: TimeFormat; label: string }> = [
  { id: "24h", label: "24 小时制" },
  { id: "12h", label: "12 小时制" },
];

export function DomainPreferences({
  settings,
  categories,
  syncState,
  saveState,
  errorMessage,
  saveErrorMessage,
  onUpdate,
  onRetry,
}: Props) {
  const weekLabelId = useId();
  const timeLabelId = useId();
  const categoryId = useId();
  const saving = saveState === "saving";

  const update = (input: UpdateSettingsInput) => {
    void onUpdate(input).catch(() => undefined);
  };

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex items-center gap-3 border-b border-border px-5 py-4">
        <span className="grid size-8 place-items-center rounded-lg bg-brandSoft text-brand">
          <CalendarDays aria-hidden="true" size={16} />
        </span>
        <div>
          <h2 className="text-sm font-medium text-textPrimary">日期与分类</h2>
          <p className="mt-0.5 text-xs text-textSecondary">
            这些偏好会随数据保留，并在浏览器与桌面端保持一致。
          </p>
        </div>
      </div>

      <div className="space-y-6 p-5">
        {syncState === "error" && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surfaceSubtle px-3 py-2 text-xs text-textSecondary"
          >
            <span>无法同步设置，当前使用本地缓存或默认值。</span>
            <button
              type="button"
              onClick={onRetry}
              className="font-medium text-brand hover:underline"
            >
              重试
            </button>
          </div>
        )}

        <section aria-labelledby={weekLabelId}>
          <p
            id={weekLabelId}
            className="mb-2 text-[11px] font-medium text-textSecondary"
          >
            每周起始日
          </p>
          <div
            role="group"
            aria-label="每周起始日"
            className="grid max-w-sm grid-cols-2 gap-1 rounded-lg bg-surfaceSubtle p-1"
          >
            {weekOptions.map((option) => {
              const active = settings.weekStart === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  disabled={saving}
                  onClick={() =>
                    update({
                      weekStart: option.id,
                    })
                  }
                  className={cn(
                    "h-8 rounded-md text-xs text-textBody transition-colors hover:text-textPrimary disabled:cursor-wait disabled:opacity-60",
                    active &&
                      "bg-surface text-textPrimary shadow-[0_1px_2px_rgba(47,43,38,0.08)]",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </section>

        <section aria-labelledby={timeLabelId}>
          <p
            id={timeLabelId}
            className="mb-2 text-[11px] font-medium text-textSecondary"
          >
            时间格式
          </p>
          <div
            role="group"
            aria-label="时间格式"
            className="grid max-w-sm grid-cols-2 gap-1 rounded-lg bg-surfaceSubtle p-1"
          >
            {timeOptions.map((option) => {
              const active = settings.timeFormat === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  disabled={saving}
                  onClick={() =>
                    update({
                      timeFormat: option.id,
                    })
                  }
                  className={cn(
                    "h-8 rounded-md text-xs text-textBody transition-colors hover:text-textPrimary disabled:cursor-wait disabled:opacity-60",
                    active &&
                      "bg-surface text-textPrimary shadow-[0_1px_2px_rgba(47,43,38,0.08)]",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <label
            htmlFor={categoryId}
            className="mb-2 block text-[11px] font-medium text-textSecondary"
          >
            默认分类
          </label>
          <select
            id={categoryId}
            value={settings.defaultCategoryId ?? ""}
            disabled={saving}
            onChange={(event) =>
              update({
                defaultCategoryId: event.target.value || null,
              })
            }
            className="h-9 w-full max-w-sm rounded-lg border border-border bg-background px-3 text-sm text-textPrimary outline-none transition-colors focus:border-brand disabled:cursor-wait disabled:opacity-60"
          >
            <option value="">不指定</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </section>

        <div className="min-h-5 text-xs" aria-live="polite">
          {saveState === "saving" && (
            <span role="status" className="text-textSecondary">
              保存中
            </span>
          )}
          {saveState === "saved" && (
            <span role="status" className="text-brand">
              已保存
            </span>
          )}
          {saveState === "error" && (
            <span role="status" className="text-destructive">
              {saveErrorMessage || errorMessage || "保存失败"}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
