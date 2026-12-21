import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { useSettingsStore } from "@/controllers/stores/settingsStore";
import {
  SETTINGS_CACHE_KEY,
  writeSettingsCache,
} from "@/models/settingsCache";
import {
  settingsModel as defaultSettingsModel,
} from "@/models/settingsModel";
import type {
  SettingsModel,
  UpdateSettingsInput,
} from "@/models/settingsContracts";

type Notifier = {
  success: (message: string) => void;
  error: (message: string) => void;
};

const defaultNotifier: Notifier = {
  success: (message) => toast.success(message),
  error: (message) => toast.error(message),
};

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "操作失败，请重试";
}

type LoadOptions = {
  silent?: boolean;
  notifyOnFailure?: boolean;
};

export function createSettingsEffect(
  model: SettingsModel,
  notify: Notifier = defaultNotifier,
) {
  let notifiedLoadFailure = false;
  let loadSequence = 0;

  const loadSettings = async ({
    silent = false,
    notifyOnFailure = true,
  }: LoadOptions = {}) => {
    const sequence = ++loadSequence;
    if (!silent) {
      useSettingsStore.getState().setLoading();
    }
    try {
      const snapshot = await model.getSettings();
      if (sequence !== loadSequence) {
        return snapshot;
      }
      useSettingsStore.getState().setSnapshot(snapshot);
      writeSettingsCache(snapshot);
      return snapshot;
    } catch (error) {
      if (sequence !== loadSequence) {
        return null;
      }
      useSettingsStore.getState().setSyncError(messageOf(error));
      if (notifyOnFailure && !notifiedLoadFailure) {
        notifiedLoadFailure = true;
        notify.error("设置读取失败，已使用本地缓存或默认值");
      }
      return null;
    }
  };

  const refreshSettings = () =>
    loadSettings({ silent: true, notifyOnFailure: false });

  const retrySettings = () =>
    loadSettings({ silent: false, notifyOnFailure: false });

  const loadCategories = async () => {
    try {
      const categories = await model.listCategories();
      useSettingsStore.getState().setCategories(categories);
    } catch {
      useSettingsStore.getState().setCategories([]);
    }
  };

  const updateSettings = async (input: UpdateSettingsInput) => {
    useSettingsStore.getState().setSaving();
    try {
      const snapshot = await model.updateSettings(input);
      loadSequence++;
      useSettingsStore.getState().setSnapshot(snapshot);
      writeSettingsCache(snapshot);
      useSettingsStore.getState().setSaved();
      notify.success("设置已保存");
      return snapshot;
    } catch (error) {
      const message = messageOf(error);
      useSettingsStore.getState().setSaveError(message);
      notify.error(message);
      throw error;
    }
  };

  return {
    loadSettings,
    refreshSettings,
    retrySettings,
    loadCategories,
    updateSettings,
  };
}

export const settingsEffect = createSettingsEffect(defaultSettingsModel);

export function useSettingsEffect(model?: SettingsModel) {
  const effect = useMemo(
    () => (model ? createSettingsEffect(model) : settingsEffect),
    [model],
  );

  useEffect(() => {
    void effect.loadSettings();
    const refresh = (_event?: Event) => {
      void effect.refreshSettings();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SETTINGS_CACHE_KEY) {
        refresh();
      }
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [effect]);

  return effect;
}
