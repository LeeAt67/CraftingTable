import { AddressInfo } from "node:net";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { describe, expect, it } from "vitest";
import { MemoryClient } from "./client";

async function startServer(
  handler: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => void | Promise<void>,
): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

describe("MemoryClient", () => {
  it("writes and lists memories through the internal Go API", async () => {
    const requests: Array<{
      method: string;
      url: string;
      token: string;
      body: unknown;
    }> = [];
    const baseURL = await startServer(async (request, response) => {
      let body: unknown;
      for await (const chunk of request) {
        body = JSON.parse(String(chunk));
      }
      requests.push({
        method: request.method ?? "",
        url: request.url ?? "",
        token: String(request.headers["x-craftingtable-internal-token"] ?? ""),
        body,
      });
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/internal/agent/memory/write") {
        response.end(
          JSON.stringify({
            data: {
              id: "memory-1",
              sessionId: "session-1",
              kind: "preference",
              content: "Prefer concise answers.",
              contentHash: "hash-1",
              createdAt: "2026-12-29T00:00:00Z",
              updatedAt: "2026-12-29T00:00:00Z",
            },
          }),
        );
        return;
      }
      response.end(
        JSON.stringify({
          data: {
            items: [
              {
                id: "memory-1",
                sessionId: "session-1",
                kind: "preference",
                content: "Prefer concise answers.",
                contentHash: "hash-1",
                createdAt: "2026-12-29T00:00:00Z",
                updatedAt: "2026-12-29T00:00:00Z",
              },
            ],
          },
        }),
      );
    });
    const client = new MemoryClient({
      baseURL,
      token: "internal-token",
    });

    const written = await client.write({
      sessionId: "session-1",
      runId: "run-1",
      kind: "preference",
      content: "Prefer concise answers.",
    });
    const listed = await client.list({ sessionId: "session-1", limit: 8 });

    expect(written.id).toBe("memory-1");
    expect(listed[0].content).toBe("Prefer concise answers.");
    expect(requests[0]).toEqual({
      method: "POST",
      url: "/internal/agent/memory/write",
      token: "internal-token",
      body: {
        sessionId: "session-1",
        runId: "run-1",
        kind: "preference",
        content: "Prefer concise answers.",
      },
    });
    expect(requests[1]).toMatchObject({
      method: "GET",
      url: "/internal/agent/memory/list?sessionId=session-1&limit=8",
    });
  });
});
