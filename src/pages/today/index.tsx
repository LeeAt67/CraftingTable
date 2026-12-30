import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AgentTaskLauncher } from "@/components/agent/agentTaskLauncher";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ContextSidebar } from "@/components/shell/contextSidebar";
import { ItemTimeline } from "@/components/today/itemTimeline";
import { QuickCapture } from "@/components/today/quickCapture";
import { SummaryStrip } from "@/components/today/summaryStrip";
import {
  localDateString,
  normalizeRequestedDate,
  shiftLocalDate,
  TodayHeader,
} from "@/components/today/todayHeader";
import { useTodayEffect } from "@/controllers/effects/useTodayEffect";
import { useSettingsStore } from "@/controllers/stores/settingsStore";
import { useTodayStore } from "@/controllers/stores/todayStore";
import type { Item } from "@/models/contracts";

function localTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}

export default function TodayPage() {
  const [open, setOpen] = useState(false);
  const [delegateItem, setDelegateItem] = useState<Item | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const { items, phase, errorMessage } = useTodayStore();
  const defaultCategoryId = useSettingsStore(
    (state) => state.settings.defaultCategoryId,
  );
  const timezone = useMemo(localTimezone, []);
  const viewedDate = normalizeRequestedDate(searchParams.get("date"));
  const goToDate = useCallback(
    (date: string) => {
      const next = new URLSearchParams(searchParams);
      next.set("date", date);
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );
  const shiftDate = useCallback(
    (days: number) => {
      goToDate(shiftLocalDate(viewedDate, days));
    },
    [goToDate, viewedDate],
  );
  const { createItem, completeItem, uncompleteItem, retryToday } =
    useTodayEffect(undefined, { date: viewedDate, timezone });

  const toggleItem = (item: Item) => {
    void (item.status === "done"
      ? uncompleteItem(item.id)
      : completeItem(item.id));
  };

  return (
    <section className="mx-auto w-full max-w-[1080px] px-4 py-8 min-[768px]:px-8 min-[768px]:py-10">
      <TodayHeader
        onCreate={() => setOpen(true)}
        date={viewedDate}
        onPrevious={() => shiftDate(-1)}
        onToday={() => goToDate(localDateString())}
        onNext={() => shiftDate(1)}
      />

      {phase === "loading" && (
        <div
          role="status"
          aria-label="正在加载日程"
          className="mt-8 space-y-4"
        >
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {phase === "error" && (
        <div
          role="alert"
          className="mt-8 rounded-lg border border-border bg-surface p-6"
        >
          <p className="text-sm font-medium text-textPrimary">{errorMessage}</p>
          <Button
            className="mt-4"
            variant="outline"
            onClick={() => void retryToday()}
          >
            重试
          </Button>
        </div>
      )}

      {(phase === "ready" || phase === "idle") && (
        <>
          <div className="mt-8 grid items-stretch gap-4 min-[1200px]:grid-cols-[minmax(0,1fr)_300px]">
            <SummaryStrip items={items} />
            <ContextSidebar embedded />
          </div>
          {items.length === 0 ? (
            <div className="mt-8 rounded-lg border border-dashed border-border bg-surface px-6 py-14 text-center">
              <p className="text-sm font-medium text-textPrimary">
                这一天还没有安排
              </p>
              <p className="mt-1 text-xs text-textSecondary">
                从新建待办或 Quick Capture 开始。
              </p>
            </div>
          ) : (
            <ItemTimeline
              items={items}
              onToggle={toggleItem}
              onDelegate={setDelegateItem}
            />
          )}
        </>
      )}

      {delegateItem && (
        <AgentTaskLauncher
          open
          source={{
            type: "today_item",
            id: delegateItem.id,
            title: delegateItem.title,
            date: viewedDate,
            timezone,
            status: delegateItem.status,
          }}
          onClose={() => setDelegateItem(null)}
        />
      )}

      <QuickCapture
        open={open}
        onOpenChange={setOpen}
        onCreate={(title) =>
          createItem(
            defaultCategoryId
              ? { title, categoryId: defaultCategoryId }
              : { title },
          )
        }
      />
    </section>
  );
}
