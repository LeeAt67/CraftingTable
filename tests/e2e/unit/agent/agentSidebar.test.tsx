import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { AgentSidebar } from "@/components/agent/agentSidebar";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";

describe("AgentSidebar", () => {
  beforeEach(() => {
    resetAgentStore();
    useAgentStore.getState().setSessions([
      {
        id: "session-1",
        title: "知识库里面有什么",
        createdAt: "2026-12-21T09:42:41.000Z",
        updatedAt: "2026-12-21T09:42:41.000Z",
      },
    ]);
  });

  it("always shows session details when embedded in the workspace sidebar", () => {
    render(
      <MemoryRouter>
        <AgentSidebar embedded />
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "知识库里面有什么" });
    const details = within(link).getByText("知识库里面有什么");
    const detailsRow = details.parentElement;
    const time = detailsRow?.lastElementChild;

    expect(link).toHaveClass("justify-start");
    expect(link).not.toHaveClass("justify-center");
    expect(details).not.toHaveClass("hidden");
    expect(time).not.toBeNull();
    expect(time).not.toHaveClass("hidden");
  });

  it("keeps the standalone narrow rail as icon-only", () => {
    render(
      <MemoryRouter>
        <AgentSidebar />
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "知识库里面有什么" });
    const details = within(link).getByText("知识库里面有什么");

    expect(link).toHaveClass("justify-center");
    expect(link).not.toHaveClass("justify-start");
    expect(details).toHaveClass("hidden");
  });
});
