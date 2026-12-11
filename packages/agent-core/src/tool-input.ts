import type { z } from "zod";

type ZodDefinition = {
  typeName?: string;
  type?: ZodSchemaLike;
  innerType?: ZodSchemaLike;
  schema?: ZodSchemaLike;
  shape?: () => Record<string, ZodSchemaLike>;
};

type ZodSchemaLike = {
  _def?: ZodDefinition;
  safeParse(value: unknown): {
    success: boolean;
    data?: unknown;
    error?: {
      issues: readonly {
        path: readonly (string | number)[];
        message: string;
      }[];
    };
  };
};

const DECIMAL_NUMBER = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

export type ToolInputNormalization =
  | {
      ok: true;
      value: unknown;
      repairedPaths: readonly string[];
    }
  | {
      ok: false;
      value: unknown;
      repairedPaths: readonly string[];
      issues: readonly string[];
    };

function unwrap(schema: ZodSchemaLike): ZodSchemaLike {
  const definition = schema._def;
  if (
    definition?.typeName === "ZodOptional" ||
    definition?.typeName === "ZodNullable" ||
    definition?.typeName === "ZodDefault"
  ) {
    return definition.innerType
      ? unwrap(definition.innerType)
      : schema;
  }
  if (definition?.typeName === "ZodEffects") {
    return definition.schema ? unwrap(definition.schema) : schema;
  }
  return schema;
}

function parseContainerString(
  value: unknown,
  expected: "object" | "array",
): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      (expected === "array" && Array.isArray(parsed)) ||
      (expected === "object" &&
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed))
    ) {
      return parsed;
    }
  } catch {
    return value;
  }
  return value;
}

function normalizeAt(
  schema: ZodSchemaLike,
  value: unknown,
  path: string,
  repairedPaths: string[],
): unknown {
  const target = unwrap(schema);
  const definition = target._def;

  if (definition?.typeName === "ZodBoolean") {
    if (value === "true" || value === "false") {
      repairedPaths.push(path);
      return value === "true";
    }
    return value;
  }

  if (definition?.typeName === "ZodNumber") {
    if (
      typeof value === "string" &&
      DECIMAL_NUMBER.test(value) &&
      Number.isFinite(Number(value))
    ) {
      repairedPaths.push(path);
      return Number(value);
    }
    return value;
  }

  if (definition?.typeName === "ZodArray") {
    const parsed = parseContainerString(value, "array");
    if (!Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed !== value) {
      repairedPaths.push(path);
    }
    return parsed.map((item, index) =>
      definition.type
        ? normalizeAt(
            definition.type,
            item,
            `${path}[${index}]`,
            repairedPaths,
          )
        : item,
    );
  }

  if (definition?.typeName === "ZodObject") {
    const parsed = parseContainerString(value, "object");
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return parsed;
    }
    if (parsed !== value) {
      repairedPaths.push(path);
    }
    const shape = definition.shape?.() ?? {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).map(
        ([key, item]) => {
          const childSchema = shape[key];
          return [
            key,
            childSchema
              ? normalizeAt(
                  childSchema,
                  item,
                  path ? `${path}.${key}` : key,
                  repairedPaths,
                )
              : item,
          ];
        },
      ),
    );
  }

  return value;
}

export function normalizeToolInput(input: {
  schema: z.ZodType;
  value: unknown;
}): ToolInputNormalization {
  const schema = input.schema as unknown as ZodSchemaLike;
  const parsedInput = schema.safeParse(input.value);
  if (parsedInput.success) {
    return {
      ok: true,
      value: parsedInput.data,
      repairedPaths: [],
    };
  }

  const repairedPaths: string[] = [];
  const normalized = normalizeAt(
    schema,
    input.value,
    "",
    repairedPaths,
  );
  const parsed = schema.safeParse(normalized);
  if (parsed.success) {
    return {
      ok: true,
      value: parsed.data,
      repairedPaths: Object.freeze([
        ...new Set(repairedPaths.filter(Boolean)),
      ].sort((left, right) => left.localeCompare(right))),
    };
  }

  return {
    ok: false,
    value: input.value,
    repairedPaths: Object.freeze([
      ...new Set(repairedPaths.filter(Boolean)),
    ].sort((left, right) => left.localeCompare(right))),
    issues: Object.freeze(
      (parsed.error?.issues ?? []).map(
        (issue) =>
          `${issue.path.join(".") || "<root>"}: ${issue.message}`,
      ),
    ),
  };
}
