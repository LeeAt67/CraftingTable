import { Palette } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AppearanceControls } from "./appearanceControls";

export function AppearanceMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="外观"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="grid size-8 place-items-center rounded-lg text-textBody transition-colors hover:bg-surfaceSubtle hover:text-textPrimary"
      >
        <Palette aria-hidden="true" size={16} />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="外观设置"
          className="absolute right-0 top-[calc(100%+8px)] z-[70] w-[266px] rounded-xl border border-border bg-surface p-4 text-textPrimary shadow-[0_18px_50px_rgba(47,43,38,0.14)] dark:shadow-[0_18px_50px_rgba(0,0,0,0.42)]"
        >
          <AppearanceControls compact />
        </div>
      )}
    </div>
  );
}
