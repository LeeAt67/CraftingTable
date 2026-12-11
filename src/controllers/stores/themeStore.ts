import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Theme = "light" | "dark";
export type ThemeMode = "auto" | Theme;
export type ThemeAccent =
  | "yolk"
  | "coral"
  | "matcha"
  | "sky"
  | "lilac"
  | "graphite";

export const themeAccentOptions: Array<{
  id: ThemeAccent;
  label: string;
  color: string;
  darkColor: string;
}> = [
  { id: "yolk", label: "蛋黄", color: "#BF8420", darkColor: "#DDB256" },
  { id: "coral", label: "虾仁", color: "#C46545", darkColor: "#E08B70" },
  { id: "matcha", label: "抹茶", color: "#5F7F53", darkColor: "#8EAE7F" },
  { id: "sky", label: "天青", color: "#46718F", darkColor: "#7BA4BF" },
  { id: "lilac", label: "藕荷", color: "#6D5F92", darkColor: "#A191C8" },
  { id: "graphite", label: "石墨", color: "#5B544A", darkColor: "#A79F93" },
];

function systemTheme(): Theme {
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

export function resolveTheme(mode: ThemeMode): Theme {
  return mode === "auto" ? systemTheme() : mode;
}

type ThemeStore = {
  mode: ThemeMode;
  accent: ThemeAccent;
  theme: Theme;
  setMode: (mode: ThemeMode) => void;
  setTheme: (theme: Theme) => void;
  setAccent: (accent: ThemeAccent) => void;
  toggleTheme: () => void;
  syncResolvedTheme: (theme: Theme) => void;
};

type PersistedThemeState = {
  mode?: ThemeMode;
  accent?: ThemeAccent;
  theme?: Theme;
};

export const useThemeStore = create<ThemeStore>()(
  persist(
    (set) => ({
      mode: "light",
      accent: "yolk",
      theme: "light",
      setMode: (mode) => set({ mode, theme: resolveTheme(mode) }),
      setTheme: (theme) => set({ mode: theme, theme }),
      setAccent: (accent) => set({ accent }),
      toggleTheme: () =>
        set((state) => {
          const theme = state.theme === "light" ? "dark" : "light";
          return { mode: theme, theme };
        }),
      syncResolvedTheme: (theme) => set({ theme }),
    }),
    {
      name: "leeat-theme",
      version: 2,
      partialize: (state) => ({
        mode: state.mode,
        accent: state.accent,
      }),
      migrate: (persistedState) => {
        const stored = (persistedState ?? {}) as PersistedThemeState;
        const mode = stored.mode ?? stored.theme ?? "light";
        return {
          mode,
          accent: stored.accent ?? "yolk",
          theme: resolveTheme(mode),
        };
      },
    },
  ),
);
