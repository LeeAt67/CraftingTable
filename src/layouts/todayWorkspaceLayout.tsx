import { Outlet } from "react-router-dom";

export function TodayWorkspaceLayout() {
  return (
    <main className="h-full min-w-0 overflow-y-auto">
      <Outlet />
    </main>
  );
}
