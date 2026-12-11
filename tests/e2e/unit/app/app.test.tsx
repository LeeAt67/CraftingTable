import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "@/app";

describe("App", () => {
  it("renders the unified workbench shell", () => {
    render(<App />);
    expect(screen.getByRole("complementary", { name: "主导航" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "今日" })).toBeInTheDocument();
    expect(screen.queryByText("LEEAT")).not.toBeInTheDocument();
    expect(screen.queryByText("BETA")).not.toBeInTheDocument();
  });

  it("links the pixel cat brand mark to the home page", () => {
    render(<App />);

    const brandLink = screen.getByRole("link", { name: "CraftingTable 首页" });
    expect(brandLink).toHaveAttribute("href", "#/");
    expect(brandLink.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });
});
