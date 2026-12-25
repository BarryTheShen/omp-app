import { startTransition, useEffect, useState } from "react";

/** In a page nobody sees no frame comes; its parts are drawn all the same. */
const NO_FRAME_MS = 250;

/**
 * How many parts of a long page are drawn: the first with the page, then one more after each frame, up to `parts`. Drawn
 * in one go, the dashboard held the window for a second and a half, nine tenths of it below the screen.
 */
export function useStages(parts: number): number {
  const [drawn, setDrawn] = useState(1);
  useEffect(() => {
    if (drawn >= parts) return;
    let timer: ReturnType<typeof setTimeout>;
    const next = (): void => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      startTransition(() => setDrawn(drawn + 1));
    };
    // A task of its own after the frame, so what is drawn already is seen, and a press is heard, before the next part.
    const frame = requestAnimationFrame(() => {
      clearTimeout(timer);
      timer = setTimeout(next);
    });
    timer = setTimeout(next, NO_FRAME_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [drawn, parts]);
  return drawn;
}
