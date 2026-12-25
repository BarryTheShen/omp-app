import { type RefObject, useEffect, useState } from "react";
import { flushSync } from "react-dom";

/** Entries drawn as a thread opens, and each time after. */
const AT_A_TIME = 20;

/**
 * From which of a thread's `count` entries on it is drawn. Whole, one of 150 held the window for a third of a second as it
 * opened: it opens with its last ones, and with all from the one it needs to show (`needed`), and those above come a few
 * at a time in the frames after, while what is in view stays where it is.
 */
export function useDrawnFrom(
  timeline: RefObject<HTMLElement | null>,
  count: number,
  needed: () => number,
): number {
  const [from, setFrom] = useState<number | null>(null);
  let drawn = from ?? 0;
  if (from === null && count > 0) {
    drawn = Math.max(0, Math.min(needed(), count - AT_A_TIME));
    setFrom(drawn);
  }
  useEffect(() => {
    if (drawn === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const more = (): void => {
      const list = timeline.current;
      const under = list === null ? 0 : list.scrollHeight - list.scrollTop;
      flushSync(() => setFrom(Math.max(0, drawn - AT_A_TIME)));
      if (list !== null) list.scrollTop = list.scrollHeight - under;
    };
    // A task of its own after the frame: what is drawn is seen, and a press heard, before the next ones.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(more);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [drawn, timeline]);
  return drawn;
}
