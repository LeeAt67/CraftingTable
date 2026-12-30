import { Menu, Settings } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  normalizeRequestedDate,
  todayRelativeTitle,
} from "@/components/today/todayHeader";
import { AppearanceMenu } from "./appearanceMenu";

const pageTitles: Record<string, string> = {
  "/": "今日",
  "/agent": "Agent",
  "/docs": "文档",
  "/settings": "设置",
};

export function WorkspaceTopbar({
  onOpenSidebar,
}: {
  onOpenSidebar: () => void;
}) {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const section = pathname.split("/")[1];
  const isAgentWorkspace = section === "agent";
  const title =
    pathname === "/"
      ? todayRelativeTitle(normalizeRequestedDate(searchParams.get("date")))
      : pageTitles[`/${section}`] ?? "工作台";

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 bg-background px-3 min-[768px]:px-4">
      <button
        type="button"
        aria-label="打开主导航"
        onClick={onOpenSidebar}
        className="grid size-8 place-items-center rounded-lg text-textBody transition-colors hover:bg-surfaceSubtle hover:text-textPrimary md:hidden"
      >
        <Menu aria-hidden="true" size={17} />
      </button>
      {!isAgentWorkspace && (
        <span className="min-w-0 truncate text-sm font-medium text-textPrimary">
          {title}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        <AppearanceMenu />
        <Link
          to="/settings"
          aria-label="设置"
          className="grid size-8 place-items-center rounded-lg text-textBody transition-colors hover:bg-surfaceSubtle hover:text-textPrimary"
        >
          <Settings aria-hidden="true" size={16} />
        </Link>
      </div>
    </header>
  );
}
