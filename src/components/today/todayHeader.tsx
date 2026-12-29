import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function selectedDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date();
  }
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function TodayHeader({
  onCreate,
  date: dateValue,
}: {
  onCreate: () => void;
  date?: string;
}) {
  const current = selectedDate(dateValue);
  const isToday = dateKey(current) === dateKey(new Date());
  const date = new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(current);

  return (
    <header className="flex items-start justify-between gap-4">
      <div>
        <p className="text-xs text-textSecondary">{date}</p>
        <h1 className="mt-1 text-2xl font-semibold text-textPrimary">
          {isToday ? "今日" : "日程"}
        </h1>
      </div>
      <Button aria-label="新建待办" onClick={onCreate}>
        <Plus aria-hidden="true" size={16} />
        <span>新建</span>
      </Button>
    </header>
  );
}
