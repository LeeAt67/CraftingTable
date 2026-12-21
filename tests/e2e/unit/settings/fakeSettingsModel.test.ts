import { describe, expect, it } from "vitest";
import { createFakeSettingsModel } from "@/models/fakeSettingsModel";

describe("fakeSettingsModel", () => {
  it("merges partial updates and increments the version", async () => {
    const model = createFakeSettingsModel();
    const updated = await model.updateSettings({
      timeFormat: "12h",
      defaultCategoryId: "work",
    });

    expect(updated).toEqual({
      weekStart: "monday",
      timeFormat: "12h",
      defaultCategoryId: "work",
      version: 2,
    });
    await expect(model.getSettings()).resolves.toEqual(updated);
    await expect(model.updateSettings({})).resolves.toEqual(updated);
  });

  it("clears the default category and rejects missing categories", async () => {
    const model = createFakeSettingsModel();
    await expect(
      model.updateSettings({ defaultCategoryId: "missing" }),
    ).rejects.toThrow("默认分类不存在");
    await model.updateSettings({ defaultCategoryId: "work" });
    const cleared = await model.updateSettings({ defaultCategoryId: null });
    expect(cleared.defaultCategoryId).toBeNull();
  });
});
