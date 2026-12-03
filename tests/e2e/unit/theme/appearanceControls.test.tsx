import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AppearanceControls } from "@/components/shell/appearanceControls";
import { useThemeStore } from "@/controllers/stores/themeStore";

describe("AppearanceControls", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useThemeStore.setState({
      mode: "light",
      accent: "yolk",
      theme: "light",
    });
  });

  it("switches appearance mode", () => {
    render(<AppearanceControls />);

    fireEvent.click(screen.getByRole("button", { name: "深色" }));
    expect(useThemeStore.getState().mode).toBe("dark");
  });

  it("offers all six accent themes", () => {
    render(<AppearanceControls />);

    expect(screen.getByRole("button", { name: "蛋黄主题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "虾仁主题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "抹茶主题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "天青主题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "藕荷主题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "石墨主题" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "虾仁主题" }));
    expect(useThemeStore.getState().accent).toBe("coral");
  });
});
