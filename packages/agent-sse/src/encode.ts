import { encode } from "eventsource-encoder";
import type { SseOutgoingMessage } from "./types";

const encoder = new TextEncoder();

export function encodeSseMessage(message: SseOutgoingMessage): Uint8Array {
  return encoder.encode(encode(message));
}
