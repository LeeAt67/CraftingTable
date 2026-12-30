import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function localDateString(date: Date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDate(value: string) {
  if (!datePattern.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function normalizeRequestedDate(value: string | null) {
  const requested = value?.trim();
  return requested && parseLocalDate(requested) ? requested : localDateString();
}

export function shiftLocalDate(value: string, days: number) {
  const parsed = parseLocalDate(value);
  if (!parsed) return localDateString();
  parsed.setDate(parsed.getDate() + days);
  return localDateString(parsed);
}

export function todayRelativeTitle(value: string) {
  const requested = parseLocalDate(value);
  const today = parseLocalDate(localDateString());
  if (!requested || !today) return value;
  const dayOffset = Math.round(
    (requested.getTime() - today.getTime()) / 86_400_000,
  );
  if (dayOffset === 0) return "今日";
  if (dayOffset === -1) return "昨天";
  if (dayOffset === 1) return "明天";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(requested);
}

export function TodayHeader({
  onCreate,
  date: dateValue,
  onPrevious,
  onToday,
  onNext,
}: {
  onCreate: () => void;
  date?: string;
  onPrevious: () => void;
  onToday: () => void;
  onNext: () => void;
}) {
  const current = parseLocalDate(dateValue || localDateString()) ?? new Date();
  const dateText = current
    ? new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "long",
      }).format(current)
    : dateValue || "";
  const title = todayRelativeTitle(dateValue || localDateString());
  const isToday = title === "今日";

  return (
    <header className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs text-textSecondary">{dateText}</p>
        <h1 className="mt-1 text-2xl font-semibold text-textPrimary">
          {title}
        </h1>
        <div className="mt-3 flex items-center gap-1">
          <Button
            type="button"
            aria-label="上一天"
            variant="outline"
            size="icon"
            onClick={onPrevious}
          >
            <ChevronLeft aria-hidden="true" size={16} />
          </Button>
          <Button
            type="button"
            aria-label="今天"
            variant={isToday ? "default" : "outline"}
            size="sm"
            onClick={onToday}
          >
            今天
          </Button>
          <Button
            type="button"
            aria-label="下一天"
            variant="outline"
            size="icon"
            onClick={onNext}
          >
            <ChevronRight aria-hidden="true" size={16} />
          </Button>
        </div>
      </div>
      <Button aria-label="新建待办" onClick={onCreate}>
        <Plus aria-hidden="true" size={16} />
        <span>新建</span>
      </Button>
    </header>
  );
}
