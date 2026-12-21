import { describe, expect, it } from "vitest";

describe("test environment", () => {
  it("provides browser storage and Node-compatible abort signals", () => {
    window.localStorage.clear();
    window.localStorage.setItem("env-check", "ok");
    expect(window.localStorage.getItem("env-check")).toBe("ok");

    const controller = new AbortController();
    const request = new Request("http://localhost", {
      signal: controller.signal,
    });

    controller.abort();
    expect(request.signal.aborted).toBe(true);
  });
});
