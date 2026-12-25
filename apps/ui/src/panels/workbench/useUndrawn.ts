import { type RefObject, useEffect, useState } from "react";
import { flushSync } from "react-dom";

/** How many of a thread's entries are not drawn yet: at its start, and at its end. */
export interface Undrawn {
  readonly above: number;
  readonly below: number;
}

/** Entries drawn as a thread opens: more than a view of it holds. */
const AT_FIRST = 20;
/** Of those, over the one it opens at. */
const OVER = 3;
/** And each time after: few enough that scrolling meanwhile goes on (20 at once held the window for 0.1 to 0.2 s). */
const AT_A_TIME = 6;
const NONE: Undrawn = { above: 0, below: 0 };

/**
 * Which of a thread's `count` entries are not drawn yet. Whole, one of 150 held the window for a third of a second as it
 * opened: it opens with those around the one it opens at (`opensAt`: its place among them, `count` for the thread's end),
 * and the others come a few at a time in the frames after, those below first, while what is in view stays where it is.
 */
export function useUndrawn(
  timeline: RefObject<HTMLElement | null>,
  count: number,
  opensAt: () => number,
): Undrawn {
  const [left, setLeft] = useState<Undrawn | null>(null);
  let undrawn = left ?? NONE;
  if (left === null && count > 0) {
    const above = Math.max(0, Math.min(opensAt() - OVER, count - AT_FIRST));
    undrawn = { above, below: Math.max(0, count - above - AT_FIRST) };
    setLeft(undrawn);
  }
  const { above, below } = undrawn;
  useEffect(() => {
    if (above === 0 && below === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const more = (): void => {
      if (below > 0) {
        setLeft({ above, below: Math.max(0, below - AT_A_TIME) });
        return;
      }
      const list = timeline.current;
      const under = list === null ? 0 : list.scrollHeight - list.scrollTop;
      flushSync(() => setLeft({ above: Math.max(0, above - AT_A_TIME), below }));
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
  }, [above, below, timeline]);
  return undrawn;
}
