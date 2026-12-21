import { beforeEach, describe, expect, it } from "vitest";
import {
  readSettingsCache,
  SETTINGS_CACHE_KEY,
  writeSettingsCache,
} from "@/models/settingsCache";

const settings = {
  weekStart: "sunday" as const,
  timeFormat: "12h" as const,
  defaultCategoryId: "work",
  version: 3,
};

describe("settingsCache", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips a valid domain settings snapshot", () => {
    writeSettingsCache(settings);
    expect(readSettingsCache()).toEqual(settings);
  });

  it("ignores corrupt, outdated, or invalid snapshots", () => {
    for (const raw of [
      "{",
      JSON.stringify({ ...settings, version: 0 }),
      JSON.stringify({ ...settings, weekStart: "friday" }),
      JSON.stringify({ ...settings, timeFormat: "36h" }),
    ]) {
      window.localStorage.setItem(SETTINGS_CACHE_KEY, raw);
      expect(readSettingsCache()).toBeNull();
    }
  });

  it("returns null when storage cannot be read", () => {
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(readSettingsCache(storage)).toBeNull();
  });
});
