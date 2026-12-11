import { describe, expect, it } from "vitest";
import {
  completeStreamingMarkdown,
  safeAgentMarkdownUrl,
} from "@/components/agent/agentMarkdownPolicy";

describe("agentMarkdownPolicy", () => {
  it("allows only navigable web and mail links", () => {
    expect(safeAgentMarkdownUrl("https://example.com")).toBe(
      "https://example.com",
    );
    expect(safeAgentMarkdownUrl("mailto:a@example.com")).toBe(
      "mailto:a@example.com",
    );
    expect(safeAgentMarkdownUrl("javascript:alert(1)")).toBe("");
    expect(safeAgentMarkdownUrl("streamdown:incomplete-link")).toBe("");
    expect(safeAgentMarkdownUrl("/relative")).toBe("");
  });

  it("completes unfinished stream markdown without changing complete text", () => {
    expect(completeStreamingMarkdown("**未闭合")).toBe("**未闭合**");
    expect(completeStreamingMarkdown("`code")).toBe("`code`");
    expect(completeStreamingMarkdown("$$x+1")).toBe("$$x+1$$");
  });
});
