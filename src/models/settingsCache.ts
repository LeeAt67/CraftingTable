import type { DomainSettings } from "./settingsContracts";

export const SETTINGS_CACHE_KEY = "craftingtable.settings.v1";

export function parseSettingsSnapshot(value: unknown): DomainSettings | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.weekStart !== "monday" && candidate.weekStart !== "sunday") {
    return null;
  }
  if (candidate.timeFormat !== "12h" && candidate.timeFormat !== "24h") {
    return null;
  }
  if (
    candidate.defaultCategoryId !== null &&
    (typeof candidate.defaultCategoryId !== "string" ||
      candidate.defaultCategoryId.trim() === "" ||
      candidate.defaultCategoryId !== candidate.defaultCategoryId.trim())
  ) {
    return null;
  }
  if (
    typeof candidate.version !== "number" ||
    !Number.isInteger(candidate.version) ||
    candidate.version < 1
  ) {
    return null;
  }
  return {
    weekStart: candidate.weekStart,
    timeFormat: candidate.timeFormat,
    defaultCategoryId: candidate.defaultCategoryId,
    version: candidate.version,
  };
}

function resolveStorage(storage?: Storage): Storage | null {
  if (storage) {
    return storage;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSettingsCache(storage?: Storage): DomainSettings | null {
  const target = resolveStorage(storage);
  if (!target) {
    return null;
  }
  try {
    const raw = target.getItem(SETTINGS_CACHE_KEY);
    if (!raw) {
      return null;
    }
    return parseSettingsSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeSettingsCache(
  settings: DomainSettings,
  storage?: Storage,
): boolean {
  const target = resolveStorage(storage);
  if (!target) {
    return false;
  }
  try {
    target.setItem(SETTINGS_CACHE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
