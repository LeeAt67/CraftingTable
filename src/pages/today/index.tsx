import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ContextSidebar } from "@/components/shell/contextSidebar";
import { ItemTimeline } from "@/components/today/itemTimeline";
import { QuickCapture } from "@/components/today/quickCapture";
import { SummaryStrip } from "@/components/today/summaryStrip";
import { TodayHeader } from "@/components/today/todayHeader";
import { useTodayEffect } from "@/controllers/effects/useTodayEffect";
import { useSettingsStore } from "@/controllers/stores/settingsStore";
import { useTodayStore } from "@/controllers/stores/todayStore";
import type { Item } from "@/models/contracts";

export default function TodayPage() {
  const [open, setOpen] = useState(false);
  const { items, phase, errorMessage } = useTodayStore();
  const defaultCategoryId = useSettingsStore(
    (state) => state.settings.defaultCategoryId,
  );
  const { createItem, completeItem, uncompleteItem, retryToday } =
    useTodayEffect();

  const toggleItem = (item: Item) => {
    void (item.status === "done"
      ? uncompleteItem(item.id)
      : completeItem(item.id));
  };

  return (
    <section className="mx-auto w-full max-w-[1080px] px-4 py-8 min-[768px]:px-8 min-[768px]:py-10">
      <TodayHeader onCreate={() => setOpen(true)} />

      {phase === "loading" && (
        <div className="mt-8 space-y-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {phase === "error" && (
        <div className="mt-8 rounded-lg border border-border bg-surface p-6">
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
          <ItemTimeline items={items} onToggle={toggleItem} />
        </>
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
