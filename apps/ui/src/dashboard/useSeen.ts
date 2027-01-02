import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { scrollParentOf } from "../scrollParent";

/**
 * A part of a page and whether it came into view yet: what costs the server a read waits until someone looks at it.
 * `ahead`: how far outside its scroller's view it counts already ("100%": a screen).
 */
export function useSeen<Place extends HTMLElement>(
  ahead?: string,
): [RefObject<Place | null>, boolean] {
  const place = useRef<Place>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = place.current;
    if (element === null || seen) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      ahead === undefined ? {} : { root: scrollParentOf(element), rootMargin: ahead },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, [seen, ahead]);
  return [place, seen];
}

/**
 * Whether a part of a page is in view now: not scrolled out, folded away in a narrow window, or on a page not shown.
 * `there`: the part is drawn by now.
 */
export function useOnScreen(place: RefObject<Element | null>, there: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const element = place.current;
    if (!there || element === null) return;
    const watch = new IntersectionObserver((entries) =>
      setOn(entries.at(-1)?.isIntersecting === true),
    );
    watch.observe(element);
    return () => {
      watch.disconnect();
      setOn(false);
    };
  }, [place, there]);
  return on;
}

const shown = (): boolean => document.visibilityState === "visible";
const onShown = (changed: () => void): (() => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};

/**
 * Whether somebody can look at a part of a page now: it is in view, and the page is not behind another tab or in a
 * window that is folded away. What comes only to be looked at, as a live page's pictures, comes only then.
 */
export function useWatched(place: RefObject<Element | null>): boolean {
  const on = useOnScreen(place, true);
  return useSyncExternalStore(onShown, shown) && on;
}
