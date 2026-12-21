import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DomainPreferences } from "@/components/settings/domainPreferences";

const settings = {
  weekStart: "monday" as const,
  timeFormat: "24h" as const,
  defaultCategoryId: null,
  version: 1,
};

const categories = [
  { id: "work", name: "工作", color: "#5468FF" },
  { id: "study", name: "学习", color: "#00B42A" },
];

describe("DomainPreferences", () => {
  it("updates each preference through keyboard-accessible controls", () => {
    const onUpdate = vi.fn(async () => settings);
    render(
      <DomainPreferences
        settings={settings}
        categories={categories}
        syncState="ready"
        saveState="idle"
        errorMessage={null}
        saveErrorMessage={null}
        onUpdate={onUpdate}
        onRetry={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "周日" }));
    fireEvent.click(screen.getByRole("button", { name: "12 小时制" }));
    fireEvent.change(screen.getByLabelText("默认分类"), {
      target: { value: "work" },
    });

    expect(onUpdate).toHaveBeenNthCalledWith(1, { weekStart: "sunday" });
    expect(onUpdate).toHaveBeenNthCalledWith(2, { timeFormat: "12h" });
    expect(onUpdate).toHaveBeenNthCalledWith(3, {
      defaultCategoryId: "work",
    });
  });

  it("shows fallback state and retries without blocking the controls", () => {
    const onRetry = vi.fn();
    render(
      <DomainPreferences
        settings={settings}
        categories={categories}
        syncState="error"
        saveState="idle"
        errorMessage="offline"
        saveErrorMessage={null}
        onUpdate={vi.fn(async () => settings)}
        onRetry={onRetry}
      />,
    );

    expect(
      screen.getByText("无法同步设置，当前使用本地缓存或默认值。"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "周一" })).toBeEnabled();
  });
});
