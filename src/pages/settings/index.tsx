import { ArrowLeft, SlidersHorizontal } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { DomainPreferences } from "@/components/settings/domainPreferences";
import { AppearanceControls } from "@/components/shell/appearanceControls";
import { settingsEffect } from "@/controllers/effects/useSettingsEffect";
import { useSettingsStore } from "@/controllers/stores/settingsStore";

export default function SettingsPage() {
  const settings = useSettingsStore((state) => state.settings);
  const categories = useSettingsStore((state) => state.categories);
  const syncState = useSettingsStore((state) => state.syncState);
  const errorMessage = useSettingsStore((state) => state.errorMessage);
  const saveState = useSettingsStore((state) => state.saveState);
  const saveErrorMessage = useSettingsStore(
    (state) => state.saveErrorMessage,
  );

  useEffect(() => {
    void settingsEffect.loadCategories();
  }, []);

  return (
    <main className="h-full overflow-y-auto bg-background">
      <section className="mx-auto w-full max-w-3xl px-5 py-8 min-[768px]:px-8 min-[768px]:py-10">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs text-textSecondary transition-colors hover:text-textPrimary"
        >
          <ArrowLeft aria-hidden="true" size={14} />
          返回今日
        </Link>
        <h1 className="mt-5 text-2xl font-semibold text-textPrimary">设置</h1>
        <p className="mt-2 text-sm text-textSecondary">
          调整工作台的显示方式与个人偏好。
        </p>

        <div className="mt-8 rounded-xl border border-border bg-surface">
          <div className="flex items-center gap-3 border-b border-border px-5 py-4">
            <span className="grid size-8 place-items-center rounded-lg bg-brandSoft text-brand">
              <SlidersHorizontal aria-hidden="true" size={16} />
            </span>
            <div>
              <h2 className="text-sm font-medium text-textPrimary">外观</h2>
              <p className="mt-0.5 text-xs text-textSecondary">
                模式与主题色会同步到所有页面。
              </p>
            </div>
          </div>
          <div className="p-5">
            <AppearanceControls />
          </div>
        </div>

        <div className="mt-6">
          <DomainPreferences
            settings={settings}
            categories={categories}
            syncState={syncState}
            saveState={saveState}
            errorMessage={errorMessage}
            saveErrorMessage={saveErrorMessage}
            onUpdate={settingsEffect.updateSettings}
            onRetry={() => {
              void settingsEffect.retrySettings();
            }}
          />
        </div>
      </section>
    </main>
  );
}
