import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDeferredStreamingText } from "@/components/agent/useDeferredStreamingText";

function Probe({ text, streaming }: { text: string; streaming: boolean }) {
  const visible = useDeferredStreamingText(text, streaming);
  return <output>{visible}</output>;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("commits at most the latest streaming text once per animation frame", () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());

  const { rerender } = render(<Probe text="一" streaming />);
  rerender(<Probe text="一二" streaming />);
  rerender(<Probe text="一二三" streaming />);

  expect(frames).toHaveLength(1);
  act(() => frames[0]!(0));
  expect(screen.getByRole("status")).toHaveTextContent("一二三");
});

it("shows the final text synchronously and cancels a pending frame", () => {
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", () => 7);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const { rerender } = render(<Probe text="生成中" streaming />);

  rerender(<Probe text="最终文本" streaming={false} />);

  expect(cancel).toHaveBeenCalledWith(7);
  expect(screen.getByRole("status")).toHaveTextContent("最终文本");
});
