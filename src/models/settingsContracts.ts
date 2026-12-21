import type { Category } from "./contracts";

export type WeekStart = "monday" | "sunday";
export type TimeFormat = "12h" | "24h";

export type DomainSettings = {
  weekStart: WeekStart;
  timeFormat: TimeFormat;
  defaultCategoryId: string | null;
  version: number;
};

export type UpdateSettingsInput = Partial<
  Pick<DomainSettings, "weekStart" | "timeFormat" | "defaultCategoryId">
>;

export interface SettingsModel {
  getSettings(): Promise<DomainSettings>;
  updateSettings(input: UpdateSettingsInput): Promise<DomainSettings>;
  listCategories(): Promise<Category[]>;
}

export function defaultDomainSettings(): DomainSettings {
  return {
    weekStart: "monday",
    timeFormat: "24h",
    defaultCategoryId: null,
    version: 1,
  };
}
