import { beforeEach, describe, expect, it } from "vitest";
import {
  resetSettingsStore,
  useSettingsStore,
} from "@/controllers/stores/settingsStore";
import { writeSettingsCache } from "@/models/settingsCache";

describe("settingsStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSettingsStore();
  });

  it("starts from defaults when no cache exists", () => {
    expect(useSettingsStore.getState().settings).toEqual({
      weekStart: "monday",
      timeFormat: "24h",
      defaultCategoryId: null,
      version: 1,
    });
  });

  it("hydrates the last server snapshot from the local cache", () => {
    writeSettingsCache({
      weekStart: "sunday",
      timeFormat: "12h",
      defaultCategoryId: "work",
      version: 4,
    });

    resetSettingsStore();

    expect(useSettingsStore.getState().settings).toEqual({
      weekStart: "sunday",
      timeFormat: "12h",
      defaultCategoryId: "work",
      version: 4,
    });
  });

  it("tracks a non-blocking sync error without discarding cached values", () => {
    useSettingsStore.getState().setSnapshot({
      weekStart: "sunday",
      timeFormat: "12h",
      defaultCategoryId: null,
      version: 2,
    });
    useSettingsStore.getState().setSyncError("offline");

    expect(useSettingsStore.getState()).toMatchObject({
      syncState: "error",
      errorMessage: "offline",
      settings: {
        weekStart: "sunday",
        timeFormat: "12h",
      },
    });
  });
});
