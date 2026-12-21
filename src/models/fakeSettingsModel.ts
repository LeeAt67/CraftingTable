import type { Category } from "./contracts";
import {
  defaultDomainSettings,
  type DomainSettings,
  type SettingsModel,
  type UpdateSettingsInput,
} from "./settingsContracts";

const categories: Category[] = [
  { id: "work", name: "工作", color: "#5468FF" },
  { id: "study", name: "学习", color: "#00B42A" },
  { id: "life", name: "生活", color: "#F59E0B" },
];

export function createFakeSettingsModel(): SettingsModel {
  let current = defaultDomainSettings();

  const getSettings = async () => ({ ...current });

  const updateSettings = async (input: UpdateSettingsInput) => {
    if (
      input.weekStart !== undefined &&
      input.weekStart !== "monday" &&
      input.weekStart !== "sunday"
    ) {
      throw new Error("每周起始日必须是 monday 或 sunday");
    }
    if (
      input.timeFormat !== undefined &&
      input.timeFormat !== "12h" &&
      input.timeFormat !== "24h"
    ) {
      throw new Error("时间格式必须是 12h 或 24h");
    }
    if (input.defaultCategoryId !== undefined) {
      if (input.defaultCategoryId === "") {
        throw new Error("默认分类不能为空");
      }
      if (
        input.defaultCategoryId !== null &&
        !categories.some((category) => category.id === input.defaultCategoryId)
      ) {
        throw new Error("默认分类不存在");
      }
    }
    if (Object.keys(input).length === 0) {
      return { ...current };
    }
    current = {
      ...current,
      ...input,
      version: current.version + 1,
    };
    return { ...current };
  };

  const listCategories = async () => categories.map((category) => ({ ...category }));

  return {
    getSettings,
    updateSettings,
    listCategories,
  };
}

export const fakeSettingsModel = createFakeSettingsModel();
