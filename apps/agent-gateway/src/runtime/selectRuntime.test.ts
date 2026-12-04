import { describe, expect, it } from "vitest";
import { selectRuntime } from "./selectRuntime";

describe("gateway runtime selection", () => {
  it("defaults to ai-sdk and accepts builtin", () => {
    expect(selectRuntime(undefined)).toBe("ai-sdk");
    expect(selectRuntime("builtin")).toBe("builtin");
    expect(selectRuntime(" ai-sdk ")).toBe("ai-sdk");
  });

  it("rejects unknown runtime names", () => {
    expect(() => selectRuntime("legacy")).toThrow(
      "AGENT_RUNTIME must be one of: ai-sdk, builtin",
    );
  });
});

