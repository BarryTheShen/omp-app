/**
 * A quick swipe back that iOS lets go. A phone on iOS 26 told of two in a row in a thread that did nothing: the app had heard
 * their ends (`smoothEnds`), so neither iOS nor the app had taken them, as a swipe iOS takes is cancelled for the app. The app
 * then closes the page itself. The simulator showed no such swipe in 120, also while the thread still glided.
 */

/** A swipe takes no longer; a finger that rested on the way meant something else. */
const QUICK_MS = 500;

let close: (() => void) | null = null;

/** What closes the page in front (`Navigator.tsx`), until the returned function takes it back. */
export function closesPages(closing: () => void): () => void {
  close = closing;
  return () => {
    if (close === closing) close = null;
  };
}

/** Nothing took a swipe in from a side edge, `ms` long. */
export function swipeLetGo(way: "left" | "right", ms: number): void {
  if (way === "right" && ms <= QUICK_MS) close?.();
}
