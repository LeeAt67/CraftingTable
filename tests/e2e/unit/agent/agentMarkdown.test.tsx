import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentMarkdown,
  AgentMarkdownBoundary,
} from "@/components/agent/agentMarkdown";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AgentMarkdown", () => {
  it("renders GFM, code, line breaks, tables and task lists", () => {
    render(
      <AgentMarkdown
        text={
          "**重点**\n第二行\n\n- [x] 完成\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```"
        }
        status="complete"
        variant="answer"
      />,
    );

    expect(screen.getByText("重点").tagName).toBe("STRONG");
    expect(screen.getByRole("table")).toBeVisible();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByText("const x = 1;").tagName).toBe("CODE");
    const paragraph = screen.getByText("重点").closest("p");
    expect(paragraph?.querySelector("br")).not.toBeNull();
    expect(paragraph).toHaveTextContent(/重点.*第二行/);
  });

  it("renders inline and display KaTeX", () => {
    const { container } = render(
      <AgentMarkdown
        text={"$E=mc^2$\n\n$$\n\\int_0^1 x^2 dx\n$$"}
        status="complete"
        variant="answer"
      />,
    );

    expect(container.querySelectorAll(".katex").length).toBeGreaterThan(1);
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });

  it("blocks raw html, unsafe links and remote images", () => {
    const { container } = render(
      <AgentMarkdown
        text={
          "<script>alert(1)</script>\n\n[危险](javascript:alert(1))\n\n![追踪](https://example.com/pixel.png)"
        }
        status="complete"
        variant="answer"
      />,
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByRole("link", { name: "危险" })).toBeNull();
    expect(screen.getByText(/图片已隐藏/)).toBeVisible();
  });

  it("does not remend completed text", () => {
    render(
      <AgentMarkdown
        text="**仍是原文"
        status="complete"
        variant="answer"
      />,
    );

    expect(screen.getByText("**仍是原文")).toBeVisible();
  });

  it("separates adjacent bold blocks from legacy multistep text", () => {
    render(
      <AgentMarkdown
        text="**示例 1：信息展示****示例 2：输入表单**收到结果"
        status="complete"
        variant="answer"
      />,
    );

    expect(screen.getByText("示例 1：信息展示").tagName).toBe("STRONG");
    expect(screen.getByText("示例 2：输入表单").tagName).toBe("STRONG");
    expect(screen.getByText(/收到结果/)).toBeVisible();
    expect(screen.queryByText(/\*\*/)).not.toBeInTheDocument();
  });

  it("completes unfinished syntax only while streaming", () => {
    vi.stubGlobal(
      "requestAnimationFrame",
      (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      },
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const { rerender } = render(
      <AgentMarkdown
        text="**流式重点"
        status="streaming"
        variant="answer"
      />,
    );

    expect(screen.getByText("流式重点").tagName).toBe("STRONG");

    rerender(
      <AgentMarkdown
        text="**流式重点"
        status="complete"
        variant="answer"
      />,
    );

    expect(screen.getByText("**流式重点")).toBeVisible();
  });

  it("falls back to safe text without escaping the message boundary", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Throw = () => {
      throw new Error("render failed");
    };

    render(
      <AgentMarkdownBoundary fallbackText="原始文本" resetKey="text:complete">
        <Throw />
      </AgentMarkdownBoundary>,
    );

    expect(screen.getByText("原始文本")).toBeVisible();
  });
});
