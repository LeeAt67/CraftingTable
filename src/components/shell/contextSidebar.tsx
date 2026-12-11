import { cn } from "@/components/utils";
import { useTodayStore } from "@/controllers/stores/todayStore";

export function ContextSidebar({ embedded = false }: { embedded?: boolean }) {
  const { items, categories } = useTodayStore();
  const planned = items.filter((item) => item.startAt).length;
  const done = items.filter((item) => item.status === "done").length;
  const progress =
    items.length === 0 ? 0 : Math.round((done / items.length) * 100);
  const filters = [
    { label: "全部", count: items.length },
    { label: "已安排", count: planned },
    { label: "已完成", count: done },
  ];
  const Container = embedded ? "section" : "aside";

  return (
    <Container
      aria-label="今日上下文"
      role={embedded ? "region" : undefined}
      className={cn(
        "min-h-0",
        embedded
          ? "rounded-lg border border-border bg-surface p-4"
          : "h-full w-[88px] shrink-0 overflow-y-auto border-r border-border bg-surfaceSubtle px-2 py-5 min-[461px]:w-[104px] min-[768px]:w-[184px] min-[1280px]:w-[232px] min-[768px]:px-4",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between",
          embedded ? "mb-4 px-0" : "mb-3 px-2.5",
        )}
      >
        <p
          className={cn(
            "truncate font-medium",
            embedded
              ? "text-sm text-textPrimary"
              : "text-xs text-textSecondary",
          )}
        >
          {embedded ? "今日概览" : "今日"}
        </p>
        <span className="text-[11px] tabular-nums text-textSecondary">
          {done}/{items.length}
        </span>
      </div>
      <nav
        aria-label="今日筛选"
        className={cn(
          embedded
            ? "grid grid-cols-3 gap-1 rounded-md bg-surfaceSubtle p-1"
            : "space-y-0.5",
        )}
      >
        {filters.map((filter, index) => (
          <button
            key={filter.label}
            type="button"
            className={cn(
              "w-full items-center rounded-md text-xs text-textBody transition-colors hover:bg-surface hover:text-textPrimary",
              embedded
                ? "flex h-8 justify-center gap-1.5"
                : "flex h-8 justify-between px-2.5",
              index === 0 &&
                (embedded
                  ? "bg-surface font-medium text-brand shadow-sm"
                  : "bg-brandSoft font-medium text-brand"),
            )}
          >
            <span className="truncate">{filter.label}</span>
            <span className="text-[10px] tabular-nums">{filter.count}</span>
          </button>
        ))}
      </nav>
      <div className={cn("mt-4", embedded ? "px-0" : "px-2.5")}>
        <div className="flex items-center justify-between text-[10px] text-textSecondary">
          <span>完成度</span>
          <span>{progress}%</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
          <div
            className="h-full rounded-full bg-brand"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
      <p
        className={cn(
          "mb-2 mt-5 text-[10px] font-medium uppercase tracking-wider text-textSecondary",
          embedded ? "px-0" : "px-2.5",
        )}
      >
        分类
      </p>
      <div
        className={cn(
          embedded ? "flex flex-wrap gap-1.5" : "space-y-0.5",
        )}
      >
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            className={cn(
              "flex items-center gap-1.5 text-xs text-textBody transition-colors hover:bg-surfaceSubtle hover:text-textPrimary",
              embedded
                ? "h-7 rounded-md border border-border px-2"
                : "h-8 w-full rounded-lg px-2.5",
            )}
          >
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: category.color }}
            />
            <span className="truncate">{category.name}</span>
          </button>
        ))}
      </div>
    </Container>
  );
}
