import type { SVGProps } from "react";
import { PixelCatGlyph } from "./pixelCatGlyph";
import {
  PIXEL_CAT_BODY_PATH,
  PIXEL_CAT_STATIC_EYES_PATH,
} from "./pixelCatPaths";

type PixelCatMarkProps = Omit<
  SVGProps<SVGSVGElement>,
  "children" | "viewBox"
>;

export function PixelCatMark(props: PixelCatMarkProps) {
  return (
    <PixelCatGlyph viewBox="-1 -1 26 21" {...props}>
      <path d={PIXEL_CAT_BODY_PATH} />
      <path d={PIXEL_CAT_STATIC_EYES_PATH} />
    </PixelCatGlyph>
  );
}
