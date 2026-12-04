import { describe, expect, it } from "vitest";
import { mergeToolParts } from "./toolParts";

describe("mergeToolParts", () => {
  it("keeps one live tool part and prefers its completed state", () => {
    const merged = mergeToolParts(
      [
        {
          type: "tool-today_search",
          toolCallId: "call-1",
          state: "input-available",
          input: { query: "review" },
        },
      ],
      [
        {
          type: "tool-today_search",
          toolCallId: "call-1",
          state: "output-available",
          input: { query: "review" },
          output: { items: [] },
        },
      ],
    );

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      toolCallId: "call-1",
      state: "output-available",
      output: { items: [] },
    });
  });

  it("downgrades unknown states without throwing", () => {
    const merged = mergeToolParts(
      [
        {
          type: "tool-unknown",
          toolCallId: "call-unknown",
          state: "provider-specific-state",
        },
      ],
      [],
    );

    expect(merged[0]).toMatchObject({
      toolCallId: "call-unknown",
      state: "unknown",
    });
  });
});
