import type { SVGProps } from "react";
import { cn } from "@/components/utils";
import { PixelCatGlyph } from "./pixelCatGlyph";
import {
  PIXEL_CAT_BODY_PATH,
  PIXEL_CAT_CLOSED_EYES_PATH,
  PIXEL_CAT_OPEN_EYES_PATH,
  PIXEL_CAT_Z_PATHS,
} from "./pixelCatPaths";

type AgentCatStatusMarkProps = Omit<
  SVGProps<SVGSVGElement>,
  "children" | "viewBox"
> & {
  streaming: boolean;
};

export function AgentCatStatusMark({
  streaming,
  className,
  ...props
}: AgentCatStatusMarkProps) {
  return (
    <PixelCatGlyph
      {...props}
      className={cn("overflow-visible", className)}
      data-streaming={streaming}
      viewBox="-1 -7 32 26"
    >
      <path d={PIXEL_CAT_BODY_PATH} />
      {streaming ? (
        <g data-eyes="closed">
          <path d={PIXEL_CAT_CLOSED_EYES_PATH} />
        </g>
      ) : (
        <>
          <g data-eyes="open">
            <path d={PIXEL_CAT_OPEN_EYES_PATH} />
          </g>
          <g data-eyes="closed" className="agent-cat-eyes-closed">
            <path d={PIXEL_CAT_CLOSED_EYES_PATH} />
          </g>
        </>
      )}
      {streaming && (
        <g data-cat-z>
          {PIXEL_CAT_Z_PATHS.map(({ stage, d, className: stageClassName }) => (
            <path
              key={stage}
              data-cat-z-stage={stage}
              className={stageClassName}
              d={d}
            />
          ))}
        </g>
      )}
    </PixelCatGlyph>
  );
}
