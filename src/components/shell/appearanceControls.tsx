import { Monitor, Moon, Palette, Sun } from "lucide-react";
import { useId } from "react";
import { cn } from "@/components/utils";
import {
  themeAccentOptions,
  useThemeStore,
  type ThemeMode,
} from "@/controllers/stores/themeStore";

const modeOptions: Array<{
  id: ThemeMode;
  label: string;
  icon: typeof Monitor;
}> = [
  { id: "auto", label: "自动", icon: Monitor },
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
];

export function AppearanceControls({
  compact = false,
}: {
  compact?: boolean;
}) {
  const modeLabelId = useId();
  const accentLabelId = useId();
  const mode = useThemeStore((state) => state.mode);
  const accent = useThemeStore((state) => state.accent);
  const setMode = useThemeStore((state) => state.setMode);
  const setAccent = useThemeStore((state) => state.setAccent);

  return (
    <div className={cn("space-y-5", compact && "space-y-4")}>
      <section aria-labelledby={modeLabelId}>
        <p
          id={modeLabelId}
          className="mb-2 text-[11px] font-medium text-textSecondary"
        >
          明暗
        </p>
        <div
          role="group"
          aria-label="明暗模式"
          className="grid grid-cols-3 gap-1 rounded-lg bg-surfaceSubtle p-1"
        >
          {modeOptions.map((option) => {
            const Icon = option.icon;
            const active = mode === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setMode(option.id)}
                className={cn(
                  "flex h-8 items-center justify-center gap-1.5 rounded-md text-xs text-textBody transition-colors hover:text-textPrimary",
                  active &&
                    "bg-surface text-textPrimary shadow-[0_1px_2px_rgba(47,43,38,0.08)]",
                )}
              >
                <Icon aria-hidden="true" size={14} />
                {option.label}
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby={accentLabelId}>
        <div className="mb-2 flex items-center gap-1.5">
          <Palette
            aria-hidden="true"
            size={13}
            className="text-textSecondary"
          />
          <p
            id={accentLabelId}
            className="text-[11px] font-medium text-textSecondary"
          >
            主题色
          </p>
        </div>
        <div
          role="group"
          aria-label="主题色"
          className="flex items-center gap-1.5"
        >
          {themeAccentOptions.map((option) => {
            const active = accent === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-label={`${option.label}主题`}
                aria-pressed={active}
                title={option.label}
                onClick={() => setAccent(option.id)}
                className={cn(
                  "grid size-7 place-items-center rounded-full border border-transparent transition-transform hover:scale-110",
                  active && "scale-110 border-textPrimary/30 bg-surfaceSubtle",
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-4 rounded-full border border-black/10 shadow-sm dark:border-white/15"
                  style={{ backgroundColor: option.color }}
                />
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
