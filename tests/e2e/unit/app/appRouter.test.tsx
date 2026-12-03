import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { routes } from "@/router";

describe("AppRouter", () => {
  it("shows the today overview inside the main content", async () => {
    const router = createMemoryRouter(routes, { initialEntries: ["/"] });
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("heading", { name: "今日" })).toBeInTheDocument();
    expect(await screen.findByText("全部")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "今日上下文" }).closest("main"),
    ).not.toBeNull();
    expect(
      screen.queryByRole("complementary", { name: "今日上下文" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("LEEAT")).not.toBeInTheDocument();
  });

  it("opens the settings placeholder", () => {
    const router = createMemoryRouter(routes, { initialEntries: ["/settings"] });
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("heading", { name: "设置" })).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "设置导航" }),
    ).not.toBeInTheDocument();
  });

  it("opens the Agent workspace with its persistent session sidebar", () => {
    const router = createMemoryRouter(routes, { initialEntries: ["/agent"] });
    render(<RouterProvider router={router} />);

    expect(screen.getByRole("heading", { name: "Agent" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Agent 会话" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("banner")).not.toHaveTextContent("Agent");
    expect(screen.queryByRole("link", { name: "Agent" })).not.toBeInTheDocument();
  });

  it("opens the documents workspace with the directory in the page", () => {
    const router = createMemoryRouter(routes, { initialEntries: ["/docs"] });
    render(<RouterProvider router={router} />);

    expect(
      screen.getByRole("region", { name: "文档目录" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "文档目录" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "文档" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
