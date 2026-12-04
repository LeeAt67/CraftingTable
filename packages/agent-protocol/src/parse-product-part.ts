import { invalidProductPart, type AgentProtocolError } from "./errors";
import {
  ProductPartSchema,
  productPartTypes,
  type ProductPart,
  type ProductPartType,
} from "./product-parts";

export type ParsedProductPart =
  | { kind: "known"; value: ProductPart }
  | { kind: "unknown"; type: string }
  | { kind: "invalid"; error: AgentProtocolError };

const knownProductPartTypes = new Set<string>(productPartTypes);

function partType(value: unknown): string | null {
  if (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    typeof value.type === "string"
  ) {
    return value.type;
  }
  return null;
}

export function parseProductPart(value: unknown): ParsedProductPart {
  const type = partType(value);
  if (!type) {
    return {
      kind: "invalid",
      error: invalidProductPart("Product part is missing a string type"),
    };
  }

  if (!knownProductPartTypes.has(type)) {
    return { kind: "unknown", type };
  }

  const parsed = ProductPartSchema.safeParse(value);
  if (parsed.success) {
    return { kind: "known", value: parsed.data };
  }

  return {
    kind: "invalid",
    error: invalidProductPart(`Invalid ${type} product part`, {
      issues: parsed.error.issues,
    }),
  };
}
