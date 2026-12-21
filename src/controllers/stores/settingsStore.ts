import { create } from "zustand";
import type { Category } from "@/models/contracts";
import { readSettingsCache } from "@/models/settingsCache";
import {
  defaultDomainSettings,
  type DomainSettings,
} from "@/models/settingsContracts";

export type SettingsSyncState = "idle" | "loading" | "ready" | "error";
export type SettingsSaveState = "idle" | "saving" | "saved" | "error";

type SettingsState = {
  settings: DomainSettings;
  categories: Category[];
  syncState: SettingsSyncState;
  errorMessage: string | null;
  saveState: SettingsSaveState;
  saveErrorMessage: string | null;
};

export type SettingsActions = {
  setLoading: () => void;
  setSnapshot: (settings: DomainSettings) => void;
  setSyncError: (message: string) => void;
  setCategories: (categories: Category[]) => void;
  setSaving: () => void;
  setSaved: () => void;
  setSaveError: (message: string) => void;
};

function initialState(): SettingsState {
  return {
    settings: readSettingsCache() ?? defaultDomainSettings(),
    categories: [],
    syncState: "idle",
    errorMessage: null,
    saveState: "idle",
    saveErrorMessage: null,
  };
}

export const useSettingsStore = create<SettingsState & SettingsActions>()(
  (set) => ({
    ...initialState(),
    setLoading: () =>
      set({
        syncState: "loading",
        errorMessage: null,
      }),
    setSnapshot: (settings) =>
      set({
        settings,
        syncState: "ready",
        errorMessage: null,
      }),
    setSyncError: (errorMessage) =>
      set({
        syncState: "error",
        errorMessage,
      }),
    setCategories: (categories) => set({ categories }),
    setSaving: () =>
      set({
        saveState: "saving",
        saveErrorMessage: null,
      }),
    setSaved: () =>
      set({
        saveState: "saved",
        saveErrorMessage: null,
      }),
    setSaveError: (saveErrorMessage) =>
      set({
        saveState: "error",
        saveErrorMessage,
      }),
  }),
);

export function resetSettingsStore() {
  useSettingsStore.setState(initialState());
}
