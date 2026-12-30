/**
 * A quick swipe back that iOS lets go. On iOS 26 its own recognizer takes the swipe that closes a page, and now and then one
 * with a slant is none to it: 4 of about 60 in the simulator, each 140 ms long and 9 degrees off, while iOS 18 took all of 100
 * (Dec 30); on a phone two in a row did nothing. A swipe iOS takes is cancelled for the app; of one that it lets go the app
 * hears the end (`smoothEnds`), and then closes the page itself.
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
