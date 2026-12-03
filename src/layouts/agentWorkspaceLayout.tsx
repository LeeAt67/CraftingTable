import { Outlet } from "react-router-dom";

export function AgentWorkspaceLayout() {
  return (
    <main className="h-full min-w-0 overflow-hidden">
      <Outlet />
    </main>
  );
}
