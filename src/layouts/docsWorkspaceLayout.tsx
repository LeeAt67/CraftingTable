import { Outlet } from "react-router-dom";

export function DocsWorkspaceLayout() {
  return (
    <main className="flex h-full min-w-0 overflow-hidden bg-background">
      <div className="min-h-0 min-w-0 flex-1">
        <Outlet />
      </div>
    </main>
  );
}
