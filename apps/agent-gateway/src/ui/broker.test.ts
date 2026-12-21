import {
  generativeUiSubmissionRequestSchema,
  parseGenerativeUiInput,
  type GenerativeUiSubmissionRequest,
} from "@craftingtable/agent-protocol";
import { describe, expect, it } from "vitest";
import { UiBroker, UiBrokerError } from "./broker";

const formInput = parseGenerativeUiInput({
  version: "1",
  mode: "form",
  title: "创建周报",
  fields: [
    {
      type: "text",
      id: "topic",
      label: "主题",
      required: true,
    },
    {
      type: "select",
      id: "channel",
      label: "渠道",
      required: true,
      options: [
        { id: "web", label: "网页" },
        { id: "email", label: "邮件" },
      ],
    },
  ],
  allowSkip: true,
});

if (!formInput) {
  throw new Error("test form input must be valid");
}

const registration = {
  sessionId: "session-1",
  runId: "run-1",
  invocationId: "tool-1",
  providerCallId: "provider-1",
  input: formInput,
};

function request(
  clientRequestId = "request-1",
  overrides: Partial<GenerativeUiSubmissionRequest> = {},
): GenerativeUiSubmissionRequest {
  return generativeUiSubmissionRequestSchema.parse({
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    clientRequestId,
    action: "submit",
    values: {
      topic: "周报",
      channel: "email",
    },
    ...overrides,
  });
}

describe("UiBroker", () => {
  it("resolves a form once and accepts an identical request retry", async () => {
    const broker = new UiBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);

    expect(broker.submit(request())).toEqual({
      invocationId: "tool-1",
      status: "accepted",
    });
    await expect(pending).resolves.toEqual({
      status: "submitted",
      fields: [
        { id: "topic", label: "主题", value: "周报" },
        { id: "channel", label: "渠道", value: "邮件" },
      ],
    });
    expect(broker.submit(request())).toEqual({
      invocationId: "tool-1",
      status: "accepted",
    });
  });

  it("rejects a different request after submission", async () => {
    const broker = new UiBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);
    broker.submit(request());
    await pending;

    for (const conflicting of [
      request("request-2"),
      request("request-1", {
        values: { topic: "别的周报", channel: "web" },
      }),
    ]) {
      expect(() => broker.submit(conflicting)).toThrowError(
        expect.objectContaining({
          code: "AGENT_UI_ALREADY_SUBMITTED",
          status: 409,
        }),
      );
    }
  });

  it("rejects invalid values without resolving the form", async () => {
    const broker = new UiBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);

    expect(() =>
      broker.submit(
        request("invalid", {
          values: { topic: "", channel: "missing" },
        }),
      ),
    ).toThrowError(
      expect.objectContaining({
        code: "AGENT_UI_INVALID_VALUES",
        status: 400,
      }),
    );

    broker.submit(request());
    await expect(pending).resolves.toMatchObject({ status: "submitted" });
  });

  it("maps invalid values to GenerativeUiValidationError semantics", async () => {
    const broker = new UiBroker();
    const controller = new AbortController();
    broker.wait(registration, controller.signal);

    try {
      broker.submit(
        request("invalid", {
          values: { topic: "周报", channel: "missing" },
        }),
      );
      throw new Error("expected invalid values");
    } catch (error) {
      expect(error).toBeInstanceOf(UiBrokerError);
      expect(error).toMatchObject({
        code: "AGENT_UI_INVALID_VALUES",
        status: 400,
      });
    }
  });

  it.each([
    { field: "sessionId", value: "session-2" },
    { field: "runId", value: "run-2" },
    { field: "invocationId", value: "tool-2" },
  ] as const)(
    "rejects when $field ownership does not match",
    async ({ field, value }) => {
      const broker = new UiBroker();
      const controller = new AbortController();
      const pending = broker.wait(registration, controller.signal);

      expect(() =>
        broker.submit(request("mismatch", { [field]: value })),
      ).toThrowError(
        expect.objectContaining({
          code: "AGENT_UI_NOT_FOUND",
          status: 404,
        }),
      );

      broker.submit(request());
      await expect(pending).resolves.toMatchObject({ status: "submitted" });
    },
  );

  it("rejects a pending form when the run aborts", async () => {
    const broker = new UiBroker();
    const controller = new AbortController();
    const reason = new DOMException("stopped", "AbortError");
    const pending = broker.wait(registration, controller.signal);
    const rejection = expect(pending).rejects.toBe(reason);

    controller.abort(reason);
    await rejection;

    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({
        code: "AGENT_UI_NOT_FOUND",
        status: 404,
      }),
    );
  });

  it("clears pending and resolved entries when the run ends", async () => {
    const broker = new UiBroker();
    const firstController = new AbortController();
    const secondController = new AbortController();
    const otherController = new AbortController();
    const first = broker.wait(registration, firstController.signal);
    const second = broker.wait(
      { ...registration, invocationId: "tool-2" },
      secondController.signal,
    );
    const other = broker.wait(
      { ...registration, runId: "run-2", invocationId: "tool-3" },
      otherController.signal,
    );
    const secondRejection = expect(second).rejects.toMatchObject({
      name: "AbortError",
      message: "Run ended",
    });

    broker.submit(request());
    await expect(first).resolves.toMatchObject({ status: "submitted" });
    broker.submit(
      request("request-other", {
        runId: "run-2",
        invocationId: "tool-3",
      }),
    );
    await expect(other).resolves.toMatchObject({ status: "submitted" });

    broker.clearRun("run-1");
    await secondRejection;

    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({ code: "AGENT_UI_NOT_FOUND" }),
    );
    expect(() =>
      broker.submit(
        request("request-other", {
          runId: "run-2",
          invocationId: "tool-3",
        }),
      ),
    ).not.toThrow();
  });

  it("generates the same fingerprint for normalized values with different key order", async () => {
    const broker = new UiBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);
    const firstRequest = request();
    broker.submit(firstRequest);
    await pending;

    expect(
      broker.submit({
        ...firstRequest,
        values: {
          channel: "email",
          topic: "  周报  ",
        },
      }),
    ).toEqual({ invocationId: "tool-1", status: "accepted" });
  });
});
