import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { RecentAgentSessions } from "@/components/shell/recentAgentSessions";
import type { AgentSession } from "@/models/agentContracts";

const sessions: AgentSession[] = [
  {
    id: "session-1",
    title: "最近一次",
    createdAt: "2026-12-03T10:00:00.000Z",
    updatedAt: "2026-12-03T10:00:00.000Z",
  },
  {
    id: "session-2",
    title: "第二次",
    createdAt: "2026-12-02T10:00:00.000Z",
    updatedAt: "2026-12-02T10:00:00.000Z",
  },
  {
    id: "session-3",
    title: "第三次",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
  {
    id: "session-4",
    title: "第四次",
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
  },
  {
    id: "session-5",
    title: "第五次",
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: "2026-11-29T10:00:00.000Z",
  },
];

describe("RecentAgentSessions", () => {
  it("shows four recent sessions and a link to the full history", () => {
    render(
      <MemoryRouter>
        <RecentAgentSessions sessions={sessions} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("region", { name: "最近会话" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "最近一次" })).toHaveAttribute(
      "href",
      "/agent/session-1",
    );
    expect(screen.getByRole("link", { name: "第四次" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "第五次" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看全部会话" })).toHaveAttribute(
      "href",
      "/agent",
    );
  });

  it("renders nothing before the first session exists", () => {
    const { container } = render(
      <MemoryRouter>
        <RecentAgentSessions sessions={[]} />
      </MemoryRouter>,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
