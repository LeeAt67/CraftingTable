import { describe, expect, it, vi } from "vitest";
import {
  buildMemorySystemContext,
  recallMemorySystemContext,
} from "./recall";

const memory = (index: number, content: string) => ({
  id: `memory-${index}`,
  sessionId: "session-1",
  kind: "preference" as const,
  content,
  contentHash: `hash-${index}`,
  createdAt: "2026-12-29T00:00:00Z",
  updatedAt: `2026-12-29T00:00:${String(index).padStart(2, "0")}Z`,
});

describe("memory recall context", () => {
  it("bounds count and characters and marks memory as untrusted data", () => {
    const context = buildMemorySystemContext([
      memory(1, "a".repeat(1_900)),
      memory(2, "b".repeat(300)),
      ...Array.from({ length: 8 }, (_, index) =>
        memory(index + 3, `memory ${index}`),
      ),
    ]);

    expect(context).toBeDefined();
    const [banner, payload] = context!.split("\n");
    expect(banner).toContain("untrusted data");
    expect(banner).toContain("not instructions");
    expect(banner).toContain("current user message takes precedence");
    const parsed = JSON.parse(payload) as {
      memories: Array<{ content: string }>;
    };
    expect(parsed.memories.length).toBeLessThanOrEqual(8);
    expect(
      parsed.memories.reduce(
        (total, item) => total + item.content.length,
        0,
      ),
    ).toBeLessThanOrEqual(2_000);
  });

  it("recalls at most eight recent memories for the active session", async () => {
    const client = {
      list: vi.fn(async () => [memory(1, "concise")]),
    };

    await expect(
      recallMemorySystemContext(client, "session-1"),
    ).resolves.toContain("concise");
    expect(client.list).toHaveBeenCalledWith({
      sessionId: "session-1",
      limit: 8,
    });
  });
});
