import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useSettingsEffect } from "@/controllers/effects/useSettingsEffect";
import { useThemeEffect } from "@/controllers/effects/useThemeEffect";
import { WorkspaceSidebar } from "./workspaceSidebar";
import { WorkspaceTopbar } from "./workspaceTopbar";

export function AppShell({ children }: { children: ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { pathname } = useLocation();
  useThemeEffect();
  useSettingsEffect();

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  return (
    <div className="flex h-screen min-w-0 overflow-hidden bg-background text-textPrimary">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="关闭主导航"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[1px] md:hidden"
        />
      )}
      <WorkspaceSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <WorkspaceTopbar onOpenSidebar={() => setSidebarOpen(true)} />
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
      </div>
    </div>
  );
}
