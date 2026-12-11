import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AgentCatStatusMark } from "@/components/icons";

describe("AgentCatStatusMark", () => {
  it("shows three animated z marks and closed eyes while streaming", () => {
    const { container } = render(<AgentCatStatusMark streaming />);
    const icon = container.querySelector("svg");

    expect(icon).toHaveAttribute("data-streaming", "true");
    expect(icon?.querySelectorAll("[data-cat-z-stage]")).toHaveLength(3);
    expect(icon?.querySelector('[data-cat-z-stage="1"]')).toBeInTheDocument();
    expect(icon?.querySelector('[data-cat-z-stage="2"]')).toHaveClass(
      "agent-cat-z-2",
    );
    expect(icon?.querySelector('[data-cat-z-stage="3"]')).toHaveClass(
      "agent-cat-z-3",
    );
    expect(icon?.querySelector('[data-eyes="open"]')).not.toBeInTheDocument();
    expect(icon?.querySelector('[data-eyes="closed"]')).toBeInTheDocument();
  });

  it("alternates open and closed eyes after the reply finishes", () => {
    const { container } = render(<AgentCatStatusMark streaming={false} />);
    const icon = container.querySelector("svg");

    expect(icon).toHaveAttribute("data-streaming", "false");
    expect(icon?.querySelector("[data-cat-z]")).not.toBeInTheDocument();
    expect(icon?.querySelector('[data-eyes="open"]')).toBeInTheDocument();
    expect(icon?.querySelector('[data-eyes="closed"]')).toHaveClass(
      "agent-cat-eyes-closed",
    );
  });
});
