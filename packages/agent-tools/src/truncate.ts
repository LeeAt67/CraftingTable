import {
  DEFAULT_TOOL_MAX_RESULT_BYTES,
  type ToolError,
  type ToolExecutionResult,
} from "./types";

const textEncoder = new TextEncoder();

export function serializeToolOutput(
  toolName: string,
  toolVersion: string,
  output: unknown,
  maxResultBytes = DEFAULT_TOOL_MAX_RESULT_BYTES,
  durationMs = 0,
): ToolExecutionResult {
  let serialized: string;
  try {
    serialized = JSON.stringify(output) ?? "null";
  } catch {
    return errorResult(
      toolName,
      toolVersion,
      toolError(
        "TOOL_RESULT_SERIALIZATION_FAILED",
        `Tool ${toolName} returned data that cannot be serialized`,
      ),
      durationMs,
    );
  }

  const bytes = textEncoder.encode(serialized);
  if (bytes.byteLength <= maxResultBytes) {
    return {
      toolName,
      toolVersion,
      isError: false,
      output,
      truncated: false,
      encodedBytes: bytes.byteLength,
      durationMs,
    };
  }

  const truncatedOutput = truncateUtf8(bytes, maxResultBytes);
  return {
    toolName,
    toolVersion,
    isError: true,
    output: truncatedOutput,
    error: toolError(
      "TOOL_RESULT_TRUNCATED",
      `Tool result exceeded ${maxResultBytes} bytes and was truncated`,
    ),
    truncated: true,
    encodedBytes: textEncoder.encode(truncatedOutput).byteLength,
    originalEncodedBytes: bytes.byteLength,
    durationMs,
  };
}

export function truncateUtf8(
  bytes: Uint8Array,
  maxResultBytes: number,
): string {
  let end = Math.min(bytes.byteLength, maxResultBytes);
  while (end > 0) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, end),
      );
    } catch {
      end -= 1;
    }
  }
  return "";
}

export function toolError(
  code: ToolError["code"],
  message: string,
  options: {
    retryable?: boolean;
    hint?: string;
  } = {},
): ToolError {
  return {
    code,
    kind: "tool",
    message,
    retryable: options.retryable ?? false,
    ...(options.hint === undefined ? {} : { hint: options.hint }),
  };
}

export function errorResult(
  toolName: string,
  toolVersion: string,
  error: ToolError,
  durationMs = 0,
): ToolExecutionResult {
  return {
    toolName,
    toolVersion,
    isError: true,
    error,
    truncated: false,
    encodedBytes: textEncoder.encode(JSON.stringify(error)).byteLength,
    durationMs,
  };
}
