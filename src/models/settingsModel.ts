import { apiSettingsModel } from "./apiSettingsModel";
import { fakeSettingsModel } from "./fakeSettingsModel";
import type { SettingsModel } from "./settingsContracts";

export const settingsModel: SettingsModel =
  import.meta.env.VITE_DATA_SOURCE === "mock" ||
  import.meta.env.MODE === "test"
    ? fakeSettingsModel
    : apiSettingsModel;
