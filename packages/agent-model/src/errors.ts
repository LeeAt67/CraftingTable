import type { AgentError } from "@craftingtable/agent-protocol";

export const modelErrorCodes = [
  "MODEL_ABORTED",
  "MODEL_AUTH_ERROR",
  "MODEL_BAD_REQUEST",
  "MODEL_INVALID_RESPONSE",
  "MODEL_NETWORK_ERROR",
  "MODEL_PROVIDER_ERROR",
  "MODEL_RATE_LIMITED",
  "MODEL_SERVER_ERROR",
  "MODEL_STREAM_INTERRUPTED",
  "MODEL_TIMEOUT",
  "MODEL_TOOL_ARGUMENTS_INVALID",
  "MODEL_UNKNOWN",
] as const;

export type ModelErrorCode = (typeof modelErrorCodes)[number];

const modelErrorCodeSet = new Set<string>(modelErrorCodes);

type ModelErrorOptions = {
  status?: number;
  retryable?: boolean;
  providerCode?: string;
  cause?: unknown;
};

export class ModelError extends Error {
  readonly kind = "model";
  readonly code: ModelErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly providerCode?: string;

  constructor(
    code: ModelErrorCode,
    message: string,
    options: ModelErrorOptions = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "ModelError";
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.providerCode = options.providerCode;
  }

  toAgentError(): AgentError {
    return {
      code: this.code,
      kind: this.kind,
      message: this.message,
      retryable: this.retryable,
      ...(this.status === undefined
        ? {}
        : { details: { status: this.status } }),
    };
  }

  static fromAgentError(error: AgentError): ModelError {
    const code = modelErrorCodeSet.has(error.code)
      ? (error.code as ModelErrorCode)
      : "MODEL_PROVIDER_ERROR";

    return new ModelError(code, error.message, {
      retryable: error.retryable,
      cause: error,
    });
  }
}
