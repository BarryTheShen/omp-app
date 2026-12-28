/** Reanimated's word for a keyboard that is all the way up (`KeyboardState.OPEN`). */
const OPEN = 2;

/** Whether the keyboard is said to be up and to have no height, both at once. */
export function saysNothing(state: number, height: number): boolean {
  "worklet";
  return state === OPEN && height <= 0;
}

/**
 * The keyboard's height to go by. As the app comes back to the front with the keyboard up, iOS shows it anew and says so
 * before it stands in its window: Reanimated then tells "open, 0 points" and 8 to 20 ms later "open, 328", and the
 * message box fell the whole way down behind the keyboard and leapt back up (294 pt; the owner's phone, eight times on
 * Dec 23 and 24). Such a word counts for nothing while it is new: the height stays what it `was`. One that stays
 * (`stays`: a keyboard of its own took the place of the one on the glass) is true.
 */
export function trueHeight(state: number, height: number, was: number, stays: boolean): number {
  "worklet";
  return saysNothing(state, height) && !stays ? was : height;
}

/** Whether the keyboard, up at `height`, has all the room a panel in its place had: nothing is left of the `panel`. */
export function tookPlace(state: number, height: number, panel: number): boolean {
  "worklet";
  return state === OPEN && height > 0 && panel <= 0;
}

/**
 * The height as a part that may be covered takes it. Covered, it goes down with the keyboard that was its own, and never
 * up: a chat went up and down, its whole list laid out in every frame, for each word typed in the thread over it.
 */
export function heightUnder(covered: boolean, now: number, was: number): number {
  "worklet";
  return covered ? Math.min(now, was) : now;
}

/** A finger that went less far down than this is not pulling: it scrolls a line, or its tap slipped. */
const PULL_PT = 20;

/** Whether a finger that came down at `from` and is at `now` has pulled the text onto the box that begins at `edge`. */
export function pulledOnto(edge: number, from: number, now: number): boolean {
  "worklet";
  return now >= edge && now - from >= PULL_PT;
}

/** Whether a finger that moved this far swipes down, and not to a side. */
export const pulledDown = (dx: number, dy: number): boolean =>
  dy >= PULL_PT && dy > 2 * Math.abs(dx);
