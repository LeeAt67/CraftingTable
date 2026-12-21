import { afterEach, describe, expect, it, vi } from "vitest";
import { apiSettingsModel } from "@/models/apiSettingsModel";

describe("apiSettingsModel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads settings and sends only changed fields", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/settings")) {
        return new Response(
          JSON.stringify({
            data: {
              weekStart: "monday",
              timeFormat: "24h",
              defaultCategoryId: null,
              version: 1,
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/settings/update")) {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({ timeFormat: "12h" });
        return new Response(
          JSON.stringify({
            data: {
              weekStart: "monday",
              timeFormat: "12h",
              defaultCategoryId: null,
              version: 2,
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiSettingsModel.getSettings()).resolves.toMatchObject({
      weekStart: "monday",
      timeFormat: "24h",
      version: 1,
    });
    await expect(
      apiSettingsModel.updateSettings({ timeFormat: "12h" }),
    ).resolves.toMatchObject({ timeFormat: "12h", version: 2 });
  });

  it("reports a readable error for an invalid envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 503 })),
    );

    await expect(apiSettingsModel.getSettings()).rejects.toThrow(
      "服务暂时不可用，请稍后重试",
    );
  });
});
