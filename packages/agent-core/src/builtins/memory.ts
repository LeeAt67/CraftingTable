import { INTERACTIVE_BUILTIN_TOOL_NAMES } from "./generative-ui";
import { PROPOSE_LOCAL_ACTION_TOOL_NAME } from "./local-actions";

export const MEMORY_WRITE_TOOL_NAME = "memory_write";
export const MEMORY_SEARCH_TOOL_NAME = "memory_search";
export const MEMORY_DELETE_TOOL_NAME = "memory_delete";

export const MEMORY_BUILTIN_TOOL_NAMES = [
  MEMORY_WRITE_TOOL_NAME,
  MEMORY_SEARCH_TOOL_NAME,
  MEMORY_DELETE_TOOL_NAME,
] as const;

export const ALWAYS_VISIBLE_BUILTIN_TOOL_NAMES = [
  ...INTERACTIVE_BUILTIN_TOOL_NAMES,
  ...MEMORY_BUILTIN_TOOL_NAMES,
  PROPOSE_LOCAL_ACTION_TOOL_NAME,
] as const;
