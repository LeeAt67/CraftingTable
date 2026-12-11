import { useEffect, useRef, useState } from "react";

export function useDeferredStreamingText(text: string, streaming: boolean) {
  const [visibleText, setVisibleText] = useState(text);
  const latestTextRef = useRef(text);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    latestTextRef.current = text;

    if (!streaming) {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      setVisibleText(text);
      return;
    }

    if (frameRef.current !== null) {
      return;
    }

    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      setVisibleText(latestTextRef.current);
    });
  }, [streaming, text]);

  useEffect(
    () => () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    },
    [],
  );

  return visibleText;
}
