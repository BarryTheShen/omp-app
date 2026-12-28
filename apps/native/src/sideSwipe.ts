/**
 * The side swipes (the chats list from the left, the details panel from the right, each shut the way it came), a row's
 * own (Pin and Close) and the lists under them: which one a touch is. A side swipe watches the whole touch, also while
 * the chat scrolls under it (`useSideSwipeScroll`), and takes over:
 * - from the start, once the touch has gone `SIDE_DECIDE` the swipe's way and its whole path so far is flatter than
 *   about 42° (`SIDE_RATIO`): a thumb that starts a little steep and then goes sideways still swipes, where the first
 *   points alone read as a scroll (2026-12-03);
 * - after it read as a scroll, on a sideways run of `RUN_START` the swipe's way with less than `RUN_DRIFT` up or down
 *   since the run began: a slow read drifting sideways never makes such a run, a turn to swipe does.
 * The list stops scrolling once the swipe takes over.
 *
 * Never by which of two lines the finger crosses first, one sideways and one up or down: a quick swipe with a slant is
 * past both at the first look at it, and was none (a thumb's from the details panel's left edge, 2026-12-28). A row's
 * own swipe goes by the same angle, but gives a steeper touch up for good (`isScroll`).
 */

/**
 * How far a touch goes sideways before a swipe takes it, where the list under it does not scroll alongside: a row's own
 * (`SIDE_START`) and the details panel's, both before such a list starts to scroll by itself...
 */
export const SIDE_START = 10;
/** ...and the open chats list's. */
export const LIST_START = 14;

/** How far up or down a touch on a row goes before it can be a scroll: before a list starts to scroll by itself. */
const SCROLL_START = 9;

/**
 * The details panel's swipe starts only this close to the screen's right edge: a swipe left across the middle of the
 * chat stays the chat's (the owner, 2026-12-04: "only triggered when I'm swiping left close to the edge").
 */
export const RIGHT_EDGE = 32;

/** How far it goes over the chat, whose scroll runs alongside; and up or down at a steeper angle, it is a scroll. */
export const SIDE_DECIDE = 20;

/** Sideways at least this many times its up-or-down travel: about 42° or flatter. */
export const SIDE_RATIO = 1.1;

/** A sideways run this long takes over a scroll... */
export const RUN_START = 60;

/** ...with less than this up or down since the run began (more starts the run again from there). */
export const RUN_DRIFT = 16;

/** A touch followed by a side swipe: where it started, where its current sideways run started, and whether it read as a scroll. */
export interface SwipeTrack {
  readonly startX: number;
  readonly startY: number;
  readonly runX: number;
  readonly runY: number;
  readonly scrolled: boolean;
}

export function trackFrom(x: number, y: number): SwipeTrack {
  "worklet";
  return { startX: x, startY: y, runX: x, runY: y, scrolled: false };
}

/**
 * A track before its touch is seen: `sideStep` starts it at the first point it gets. The touch-down event does not
 * always reach a side swipe (iOS, 2026-12-04: both swipes measured from (0, 0), so every touch read as a scroll at once).
 */
export function noTrack(): SwipeTrack {
  "worklet";
  return trackFrom(Number.NaN, Number.NaN);
}

/**
 * The touch moved to (`x`, `y`): the track after it, and whether the swipe takes over. `way` is the swipe's direction:
 * -1 for a swipe left (the panel in, the drawer out), 1 for a swipe right; `soon` how far it goes that way first (`SIDE_DECIDE`).
 */
export function sideStep(
  track: SwipeTrack,
  x: number,
  y: number,
  way: 1 | -1,
  soon?: number,
): { readonly track: SwipeTrack; readonly takeOver: boolean } {
  "worklet";
  if (Number.isNaN(track.startX)) return { track: trackFrom(x, y), takeOver: false };
  const sideways = (x - track.startX) * way;
  const upDown = Math.abs(y - track.startY);
  if (!track.scrolled && sideways >= (soon ?? SIDE_DECIDE) && sideways >= upDown * SIDE_RATIO)
    return { track, takeOver: true };
  const scrolled = track.scrolled || (upDown >= SIDE_DECIDE && sideways < upDown * SIDE_RATIO);
  // The run starts again where the touch went up or down too far, or back the other way.
  const restart = Math.abs(y - track.runY) >= RUN_DRIFT || (x - track.runX) * way < 0;
  const runX = restart ? x : track.runX;
  const runY = restart ? y : track.runY;
  const next = { startX: track.startX, startY: track.startY, runX, runY, scrolled };
  return { track: next, takeOver: scrolled && (x - runX) * way >= RUN_START };
}

/** The touch, now at (`x`, `y`), is steeper than a side swipe: a row leaves it to the list. */
export function isScroll({ startX, startY }: SwipeTrack, x: number, y: number): boolean {
  "worklet";
  const upDown = Math.abs(y - startY);
  return upDown >= SCROLL_START && Math.abs(x - startX) < upDown * SIDE_RATIO;
}
