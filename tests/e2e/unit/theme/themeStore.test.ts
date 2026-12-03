import { beforeEach, describe, expect, it } from "vitest";
import { useThemeStore } from "@/controllers/stores/themeStore";

describe("themeStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useThemeStore.setState({
      mode: "light",
      accent: "yolk",
      theme: "light",
    });
  });

  it("switches from light to dark", () => {
    useThemeStore.getState().toggleTheme();
    expect(useThemeStore.getState().theme).toBe("dark");
  });

  it("sets an explicit appearance mode", () => {
    useThemeStore.getState().setMode("dark");
    expect(useThemeStore.getState().mode).toBe("dark");
    expect(useThemeStore.getState().theme).toBe("dark");
  });

  it("stores one of the six accent themes", () => {
    useThemeStore.getState().setAccent("matcha");
    expect(useThemeStore.getState().accent).toBe("matcha");
  });
});
