/** Reanimated's words for a keyboard that comes up, and for one that is all the way up (`KeyboardState`). */
const OPENING = 1;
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

/** How a part of the screen stands to the one keyboard there is. */
export const PLACE = {
  /** In front. */
  front: 0,
  /** It comes back: what lay over it goes, maybe with the keyboard. */
  back: 1,
  /** Something lies over it, or comes over it. */
  covered: 2,
  /** Nothing of it is seen any more. */
  hidden: 3,
} as const;

/**
 * Whether the keyboard, `now` this high, counts in full for a part of the screen; `did`: whether it did before. As a part
 * comes back, the keyboard that is still up belongs to what goes, and slides away with it: it counts again once it has
 * gone, or as one comes up. The Workbench's box stood a keyboard higher for a quarter of a second, and fell, each time a
 * thread that was being typed in went back (245 pt, the owner's phone, 2026-12-28).
 */
export function counts(place: number, state: number, now: number, did: boolean): boolean {
  "worklet";
  return place === PLACE.front || (place === PLACE.back && (did || now <= 0 || state === OPENING));
}

/**
 * The height as a part of the screen takes it. Where the keyboard does not count in full, it goes down with it and never
 * up: a chat went up and down, its whole list laid out in every frame, for each word typed in the thread over it.
 */
export function heightHere(place: number, inFull: boolean, now: number, was: number): number {
  "worklet";
  return place === PLACE.hidden ? 0 : inFull ? now : Math.min(now, was);
}

/**
 * The tallest a card over the message box may be: 55% of the `screen`, or half the room above the keyboard while that is
 * all the way up (`full`): a fixed 55% ran it under the top bar then. With the keyboard on its way (`up`) it is on its
 * way too: a card that kept to the half until the keyboard was gone grew by a twentieth of the screen in one step then,
 * and the text over it, just gone down, went up again.
 */
export function cardCap(screen: number, up: number, full: number): number {
  "worklet";
  const most = screen * 0.55;
  const over = (screen - Math.max(up, full)) * 0.5;
  return up <= 0 ? most : most + (over - most) * Math.min(1, up / full);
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
