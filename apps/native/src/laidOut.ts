/**
 * When the window's columns last changed (a column shown or hidden, a line dragged, the iPad turned): the boxes and bars
 * in them move on purpose then, which the jump watchers (`boxJumps.ts`, `viewJumps.ts`) and the chat's check of its
 * list's width leave out. Never on a phone, which has no columns.
 */
const SETTLES_MS = 700;
let at = Number.NEGATIVE_INFINITY;

export function columnsChanged(): void {
  at = performance.now();
}

export const laidOutLately = (): boolean => performance.now() - at < SETTLES_MS;

/** The iPad's turn moves what is watched this long before its new width is known here. */
const KNOWN_WITHIN_MS = 300;

/** Has a move told (`tell`, with when it was), unless the columns changed around it. */
export function unlessLaidOut(tell: (from: number) => void): void {
  if (laidOutLately()) return;
  const from = performance.now();
  setTimeout(() => {
    if (!laidOutLately()) tell(from);
  }, KNOWN_WITHIN_MS);
}
