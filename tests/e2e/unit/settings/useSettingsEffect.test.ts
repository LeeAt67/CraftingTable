import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAgentStore } from "@/controllers/stores/agentStore";
import {
  createSettingsEffect,
  useSettingsEffect,
} from "@/controllers/effects/useSettingsEffect";
import {
  resetSettingsStore,
  useSettingsStore,
} from "@/controllers/stores/settingsStore";
import {
  readSettingsCache,
  SETTINGS_CACHE_KEY,
} from "@/models/settingsCache";
import type { SettingsModel } from "@/models/settingsContracts";

const serverSettings = {
  weekStart: "monday" as const,
  timeFormat: "24h" as const,
  defaultCategoryId: null,
  version: 1,
};

function createModel(overrides: Partial<SettingsModel> = {}): SettingsModel {
  return {
    getSettings: vi.fn(async () => ({ ...serverSettings })),
    updateSettings: vi.fn(async (input) => ({
      ...serverSettings,
      ...input,
      version: 2,
    })),
    listCategories: vi.fn(async () => []),
    ...overrides,
  };
}

describe("settingsEffect", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSettingsStore();
  });

  it("keeps fallback settings and reports an initial read failure once", async () => {
    const notify = {
      success: vi.fn(),
      error: vi.fn(),
    };
    const model = createModel({
      getSettings: vi.fn(async () => {
        throw new Error("offline");
      }),
    });
    const effect = createSettingsEffect(model, notify);

    await effect.loadSettings();
    await effect.loadSettings();

    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(notify.error).toHaveBeenCalledWith(
      "设置读取失败，已使用本地缓存或默认值",
    );
    expect(useSettingsStore.getState().settings).toEqual(serverSettings);
  });

  it("persists successful updates to the cache and store", async () => {
    const notify = {
      success: vi.fn(),
      error: vi.fn(),
    };
    const model = createModel();
    const effect = createSettingsEffect(model, notify);

    const updated = await effect.updateSettings({
      timeFormat: "12h",
      defaultCategoryId: "work",
    });

    expect(updated).toMatchObject({
      timeFormat: "12h",
      defaultCategoryId: "work",
      version: 2,
    });
    expect(readSettingsCache()).toEqual(updated);
    expect(notify.success).toHaveBeenCalledWith("设置已保存");
  });

  it("keeps the current snapshot when saving fails", async () => {
    const notify = {
      success: vi.fn(),
      error: vi.fn(),
    };
    const model = createModel({
      updateSettings: vi.fn(async () => {
        throw new Error("数据库不可用");
      }),
    });
    const effect = createSettingsEffect(model, notify);

    await expect(
      effect.updateSettings({ weekStart: "sunday" }),
    ).rejects.toThrow("数据库不可用");

    expect(notify.error).toHaveBeenCalledWith("数据库不可用");
  });

  it("does not write the Agent store while settings change", async () => {
    const effect = createSettingsEffect(createModel());
    const agentState = useAgentStore.getState();

    await effect.updateSettings({ timeFormat: "12h" });

    expect(useAgentStore.getState()).toBe(agentState);
  });

  it("refreshes on window focus and same-origin cache writes", async () => {
    const model = createModel();
    const { result } = renderHook(() => useSettingsEffect(model));
    await waitFor(() =>
      expect(model.getSettings).toHaveBeenCalledTimes(1),
    );

    window.dispatchEvent(new Event("focus"));
    await waitFor(() =>
      expect(model.getSettings).toHaveBeenCalledTimes(2),
    );

    window.dispatchEvent(
      new StorageEvent("storage", { key: SETTINGS_CACHE_KEY }),
    );
    await waitFor(() =>
      expect(model.getSettings).toHaveBeenCalledTimes(3),
    );
    expect(result.current).toBeDefined();
  });
});
