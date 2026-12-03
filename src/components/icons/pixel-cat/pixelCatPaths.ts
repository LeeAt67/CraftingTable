export const PIXEL_CAT_BODY_PATH =
  "M0 12H6V9H7V7H8V6H9V5H10V4H11V2H12V4H13V6H14V7H15V6H16V5H17V4H18V5H19V6H20V7H21V8H22V10H23V15H22V16H20V17H9V16H8V15H7V14H1V13H0Z";

export const PIXEL_CAT_STATIC_EYES_PATH = "M11 12H13M17 12H19";
export const PIXEL_CAT_CLOSED_EYES_PATH = "M11 12H13M18 12H20";
export const PIXEL_CAT_OPEN_EYES_PATH = "M12 10.5V13.5M18 10.5V13.5";

export const PIXEL_CAT_Z_PATHS = [
  {
    stage: "1",
    d: "M20 0H24L20 3H24",
    className: undefined,
  },
  {
    stage: "2",
    d: "M22 -3H26L22 0H26",
    className: "agent-cat-z-2",
  },
  {
    stage: "3",
    d: "M24 -6H28L24 -3H28",
    className: "agent-cat-z-3",
  },
] as const;
