import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialDocsState, useDocsStore } from "@/controllers/stores/docsStore";
import type { DocNode, DocsModel } from "@/models/docContracts";

const docNode: DocNode = {
  id: "doc-1",
  parentId: null,
  kind: "document",
  title: "接口设计",
  sortOrder: 0,
  createdAt: "2026-11-06T00:00:00Z",
  updatedAt: "2026-11-06T00:00:00Z",
  content: "# 接口设计\n\n**重点**内容",
};

const model: DocsModel = {
  listTree: vi.fn().mockResolvedValue([docNode]),
  getNode: vi.fn().mockResolvedValue(docNode),
  createNode: vi.fn().mockResolvedValue(docNode),
  renameNode: vi.fn().mockResolvedValue(docNode),
  moveNode: vi.fn().mockResolvedValue(docNode),
  saveContent: vi.fn().mockResolvedValue({
    id: docNode.id,
    updatedAt: "2026-11-06T00:00:09Z",
  }),
  deleteNode: vi.fn().mockResolvedValue({ deletedIds: [docNode.id] }),
  search: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
};

vi.mock("@/models/docsModel", () => ({ docsModel: model }));

const taskEffect = vi.hoisted(() => ({
  createTaskFromSource: vi.fn(),
}));
vi.mock("@/controllers/effects/useAgentTaskEffect", () => ({
  useAgentTaskEffect: () => taskEffect,
}));

const { default: DocPage } = await import("@/pages/docs/docPage");

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/docs/doc-1"]}>
      <Routes>
        <Route path="/docs/:nodeId" element={<DocPage />} />
        <Route path="/agent/tasks/:taskId" element={<LocationDisplay />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useDocsStore.setState(initialDocsState, true);
  window.sessionStorage.clear();
  vi.clearAllMocks();
  taskEffect.createTaskFromSource.mockResolvedValue([
    {
      task: {
        id: "task-1",
        title: "接口设计",
        goal: "处理：接口设计",
        status: "open",
        source: { type: "doc", id: "doc-1" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:00.000Z",
      },
      session: {
        id: "session-1",
        title: "新会话",
        taskId: "task-1",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:01.000Z",
      },
    },
    null,
  ]);
});

describe("Document Agent entry", () => {
  it("passes the editor selection through the toolbar launcher", async () => {
    const user = userEvent.setup();
    renderPage();

    const editable = await screen.findByLabelText("文档正文");
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "接口设计" }),
      ).toBeInTheDocument();
    });
    editable.focus();
    const strong = screen.getByText("重点");
    const range = document.createRange();
    range.selectNodeContents(strong);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));

    await user.click(screen.getByRole("button", { name: "交给 Agent" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(
        within(dialog).getByLabelText("选中内容预览"),
      ).toHaveTextContent("**重点**");
    });
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );

    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledWith({
        source: {
          type: "doc",
          id: "doc-1",
          selection: { text: expect.stringContaining("**重点**") },
        },
        clientRequestId: expect.any(String),
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/agent/tasks/task-1",
      );
    });
  });
});
