import { describe, expect, it } from "vitest";
import { QuestionBroker, QuestionBrokerError } from "./broker";
import type { AnswerQuestionRequest } from "./schema";
import {
  answerQuestionRequestSchema,
  askQuestionInputSchema,
} from "./schema";

const question = askQuestionInputSchema.parse({
  question: "选择时间",
  type: "single_select",
  options: [
    { id: "am", label: "上午" },
    { id: "pm", label: "下午" },
  ],
});

const registration = {
  sessionId: "session-1",
  runId: "run-1",
  invocationId: "tool-1",
  providerCallId: "provider-1",
  question,
};

function request(
  clientRequestId = "answer-1",
  overrides: Partial<AnswerQuestionRequest> = {},
) {
  return answerQuestionRequestSchema.parse({
    sessionId: "session-1",
    runId: "run-1",
    invocationId: "tool-1",
    clientRequestId,
    action: "answer",
    answer: { selectedOptionIds: ["pm"] },
    ...overrides,
  });
}

describe("QuestionBroker", () => {
  it("resolves an answer and keeps an identical retry accepted until run cleanup", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);

    expect(broker.submit(request())).toEqual({
      invocationId: "tool-1",
      status: "accepted",
    });
    await expect(pending).resolves.toEqual({
      status: "answered",
      answer: {
        selectedOptionIds: ["pm"],
        selectedOptions: [{ id: "pm", label: "下午" }],
      },
    });
    expect(broker.submit(request())).toEqual({
      invocationId: "tool-1",
      status: "accepted",
    });

    broker.clearRun("run-1");
    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({
        code: "AGENT_QUESTION_NOT_FOUND",
        status: 404,
      }),
    );
  });

  it("resolves a skipped question", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);

    expect(
      broker.submit(request("skip-1", { action: "skip", answer: undefined })),
    ).toEqual({ invocationId: "tool-1", status: "accepted" });
    await expect(pending).resolves.toEqual({ status: "skipped" });
  });

  it("rejects different requests after a question is resolved", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);
    broker.submit(request());
    await pending;

    for (const differentRequest of [
      request("answer-2"),
      request("answer-1", {
        answer: { selectedOptionIds: ["am"] },
      }),
    ]) {
      expect(() => broker.submit(differentRequest)).toThrowError(
        expect.objectContaining({
          code: "AGENT_QUESTION_ALREADY_ANSWERED",
          status: 409,
        }),
      );
    }
  });

  it("reports an invalid answer without consuming the pending question", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);

    expect(() =>
      broker.submit(
        request("invalid", {
          answer: { selectedOptionIds: ["missing"] },
        }),
      ),
    ).toThrowError(
      expect.objectContaining({
        code: "AGENT_QUESTION_INVALID_ANSWER",
        status: 400,
      }),
    );

    expect(broker.submit(request())).toEqual({
      invocationId: "tool-1",
      status: "accepted",
    });
    await expect(pending).resolves.toMatchObject({ status: "answered" });
  });

  it("rejects and removes the pending question when the Run aborts", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const reason = new DOMException("stopped", "AbortError");
    const pending = broker.wait(registration, controller.signal);
    const rejection = expect(pending).rejects.toBe(reason);

    controller.abort(reason);
    await rejection;

    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({
        code: "AGENT_QUESTION_NOT_FOUND",
        status: 404,
      }),
    );
  });

  it("does not register a question for an already-aborted Run", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const reason = new DOMException("already stopped", "AbortError");
    controller.abort(reason);

    await expect(broker.wait(registration, controller.signal)).rejects.toBe(
      reason,
    );
    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({
        code: "AGENT_QUESTION_NOT_FOUND",
        status: 404,
      }),
    );
  });

  it("clearRun rejects pending questions and removes only that Run", async () => {
    const broker = new QuestionBroker();
    const firstController = new AbortController();
    const secondController = new AbortController();
    const otherController = new AbortController();
    const first = broker.wait(registration, firstController.signal);
    const second = broker.wait(
      { ...registration, invocationId: "tool-2" },
      secondController.signal,
    );
    const other = broker.wait(
      {
        ...registration,
        runId: "run-2",
        invocationId: "tool-3",
      },
      otherController.signal,
    );
    const secondRejection = expect(second).rejects.toMatchObject({
      name: "AbortError",
      message: "Run ended",
    });

    broker.submit(request());
    await expect(first).resolves.toMatchObject({ status: "answered" });
    expect(
      broker.submit(
        request("answer-other", {
          runId: "run-2",
          invocationId: "tool-3",
        }),
      ),
    ).toEqual({ invocationId: "tool-3", status: "accepted" });
    await expect(other).resolves.toMatchObject({ status: "answered" });

    broker.clearRun("run-1");
    await secondRejection;

    expect(() => broker.submit(request())).toThrowError(
      expect.objectContaining({ code: "AGENT_QUESTION_NOT_FOUND" }),
    );
    expect(() =>
      broker.submit(
        request("answer-other", {
          runId: "run-2",
          invocationId: "tool-3",
        }),
      ),
    ).not.toThrow();
  });

  it.each([
    { field: "sessionId", value: "session-2" },
    { field: "runId", value: "run-2" },
    { field: "invocationId", value: "tool-2" },
  ] as const)(
    "rejects a mismatched $field without resolving the question",
    async ({ field, value }) => {
      const broker = new QuestionBroker();
      const controller = new AbortController();
      const pending = broker.wait(registration, controller.signal);

      expect(() =>
        broker.submit(request("mismatch", { [field]: value })),
      ).toThrowError(
        expect.objectContaining({
          code: "AGENT_QUESTION_NOT_FOUND",
          status: 404,
        }),
      );

      broker.submit(request());
      await expect(pending).resolves.toMatchObject({ status: "answered" });
    },
  );

  it("keeps the first registration when an invocation is registered twice", async () => {
    const broker = new QuestionBroker();
    const firstController = new AbortController();
    const secondController = new AbortController();
    const pending = broker.wait(registration, firstController.signal);

    await expect(
      broker.wait(registration, secondController.signal),
    ).rejects.toThrow("Question tool-1 is already registered");
    broker.submit(request());
    await expect(pending).resolves.toMatchObject({ status: "answered" });
  });

  it("uses the broker error type and ignores abort after resolution", async () => {
    const broker = new QuestionBroker();
    const controller = new AbortController();
    const pending = broker.wait(registration, controller.signal);

    broker.submit(request());
    controller.abort(new DOMException("late stop", "AbortError"));

    await expect(pending).resolves.toMatchObject({ status: "answered" });
    expect(() => broker.submit(request("answer-2"))).toThrow(
      QuestionBrokerError,
    );
  });
});
