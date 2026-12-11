import { FileText, Home, PanelLeftClose, Plus, Settings } from "lucide-react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { AgentSidebar } from "@/components/agent/agentSidebar";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import { useAgentEffect } from "@/controllers/effects/useAgentEffect";
import { useAgentStore } from "@/controllers/stores/agentStore";
import { PixelCatMark } from "@/components/icons";
import { RecentAgentSessions } from "./recentAgentSessions";

const primaryNav = [
  { to: "/", label: "今日", icon: Home, end: true },
  { to: "/docs", label: "文档", icon: FileText, end: false },
];

export function WorkspaceSidebar({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const agentEffect = useAgentEffect();
  const sessions = useAgentStore((state) => state.sessions);
  const isAgentWorkspace = pathname.startsWith("/agent");

  const createConversation = async () => {
    const [created, error] = await agentEffect.createSession();
    if (!error && created) {
      navigate(`/agent/${created.session.id}`);
      onClose();
    }
  };

  return (
    <aside
      aria-label="主导航"
      className={cn(
        "fixed inset-y-0 left-0 z-50 flex h-full w-[280px] shrink-0 -translate-x-full flex-col border-r border-border bg-surface transition-transform duration-200 md:relative md:translate-x-0 md:w-[264px] xl:w-[280px]",
        open && "translate-x-0",
      )}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        <NavLink
          to="/"
          aria-label="CraftingTable 首页"
          onClick={onClose}
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-brandSoft text-brand"
        >
          <PixelCatMark className="h-4 w-auto" />
        </NavLink>
        <span className="truncate text-sm font-semibold text-textPrimary">
          CraftingTable
        </span>
        <button
          type="button"
          aria-label="关闭主导航"
          onClick={onClose}
          className="ml-auto grid size-7 place-items-center rounded-md text-textSecondary hover:bg-surfaceSubtle hover:text-textPrimary md:hidden"
        >
          <PanelLeftClose aria-hidden="true" size={15} />
        </button>
      </div>

      <div className="px-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => void createConversation()}
          className="h-9 w-full justify-start rounded-lg border-border bg-surface px-2.5 text-textPrimary shadow-none hover:border-brand/35 hover:bg-brandSoft"
        >
          <Plus aria-hidden="true" size={15} />
          新对话
        </Button>
      </div>

      <nav aria-label="功能" className="mt-3 px-2">
        <div className="space-y-0.5">
          {primaryNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={onClose}
                className={({ isActive }) =>
                  cn(
                    "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-sm text-textBody transition-colors hover:bg-surfaceSubtle hover:text-textPrimary",
                    isActive && "bg-brandSoft font-medium text-brand",
                  )
                }
              >
                <Icon aria-hidden="true" size={15} />
                {item.label}
              </NavLink>
            );
          })}
        </div>
      </nav>

      <div className="mt-4 min-h-0 flex-1 overflow-hidden">
        {isAgentWorkspace ? (
          <AgentSidebar embedded />
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            <RecentAgentSessions
              sessions={sessions}
              onNavigate={onClose}
            />
          </div>
        )}
      </div>

      <div className="border-t border-border p-2">
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surfaceSubtle text-xs font-semibold text-textPrimary">
            李
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-textPrimary">
              李晓伟
            </span>
            <span className="block truncate text-[10px] text-textSecondary">
              个人工作台
            </span>
          </span>
          <NavLink
            to="/settings"
            aria-label="设置"
            onClick={onClose}
            className="grid size-7 place-items-center rounded-md text-textSecondary transition-colors hover:bg-surfaceSubtle hover:text-textPrimary"
          >
            <Settings aria-hidden="true" size={14} />
          </NavLink>
        </div>
      </div>
    </aside>
  );
}
