import { ASK_QUESTION_TOOL_NAME } from "./ask-question";

export const RENDER_UI_TOOL_NAME = "render_ui";

export const INTERACTIVE_BUILTIN_TOOL_NAMES = [
  ASK_QUESTION_TOOL_NAME,
  RENDER_UI_TOOL_NAME,
] as const;
