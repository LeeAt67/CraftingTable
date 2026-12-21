import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ItemTimeline } from "@/components/today/itemTimeline";
import { resetSettingsStore, useSettingsStore } from "@/controllers/stores/settingsStore";

const timestamp = new Date(2026, 11, 22, 9, 5).toISOString();
const item = {
  id: "item-1",
  kind: "task" as const,
  title: "时间格式",
  status: "planned" as const,
  startAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
};

function expected(hour12: boolean) {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12,
  }).format(new Date(timestamp));
}

describe("ItemTimeline time format", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSettingsStore();
  });

  it("uses the 24-hour setting", () => {
    render(<ItemTimeline items={[item]} onToggle={() => undefined} />);
    expect(screen.getByText(expected(false))).toBeInTheDocument();
  });

  it("reacts immediately to the 12-hour setting", () => {
    useSettingsStore.getState().setSnapshot({
      weekStart: "monday",
      timeFormat: "12h",
      defaultCategoryId: null,
      version: 2,
    });
    render(<ItemTimeline items={[item]} onToggle={() => undefined} />);
    expect(screen.getByText(expected(true))).toBeInTheDocument();
  });
});
