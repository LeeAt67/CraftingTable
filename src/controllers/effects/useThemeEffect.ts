import { useEffect } from "react";
import {
  resolveTheme,
  useThemeStore,
  type ThemeMode,
} from "@/controllers/stores/themeStore";

export function useThemeEffect() {
  const mode = useThemeStore((state) => state.mode);
  const accent = useThemeStore((state) => state.accent);
  const theme = useThemeStore((state) => state.theme);
  const setMode = useThemeStore((state) => state.setMode);
  const setAccent = useThemeStore((state) => state.setAccent);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = mode === "auto" ? resolveTheme(mode) : mode;
      useThemeStore.getState().syncResolvedTheme(resolved);
      document.documentElement.dataset.theme = resolved;
      document.documentElement.classList.toggle("dark", resolved === "dark");
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", resolved === "dark" ? "#191614" : "#FFFFFF");
    };

    apply();
    if (mode !== "auto") {
      return;
    }
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [mode]);

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);

  return {
    theme,
    mode,
    accent,
    setMode: (nextMode: ThemeMode) => setMode(nextMode),
    setAccent,
    toggleTheme,
  };
}
