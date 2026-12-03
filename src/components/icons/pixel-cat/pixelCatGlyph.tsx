import type { SVGProps } from "react";

type PixelCatGlyphProps = Omit<SVGProps<SVGSVGElement>, "viewBox"> & {
  viewBox: string;
};

export function PixelCatGlyph({
  className,
  viewBox,
  ...props
}: PixelCatGlyphProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      shapeRendering="crispEdges"
      stroke="currentColor"
      strokeLinecap="square"
      strokeLinejoin="miter"
      strokeWidth="1.5"
      viewBox={viewBox}
      {...props}
    />
  );
}
