import type { LineName } from "../../../packages/server/test/bad-line/bad-line";

/** The longest each step may take, in ms. */
export interface Limits {
  /** Until the app shows that it took a click, whatever the line. */
  readonly reacts: number;
  /** The first time: the content comes over the line. */
  readonly first: number;
  /** Every other time: what it showed last stands there at once, and what is newer comes after it. */
  readonly again: number;
  /** The same after the page was loaded again. */
  readonly afterReload: number;
  /** The page itself, from its reload until its chats are there and can be written in. */
  readonly start: number;
  /** What was sent is with the server, and answered. */
  readonly sent: number;
}

const AT_ONCE = { reacts: 400, again: 500, afterReload: 800 } as const;

export const LIMITS: Readonly<Record<LineName, Limits>> = {
  good: { ...AT_ONCE, first: 2_000, start: 4_000, sent: 3_000 },
  weak: { ...AT_ONCE, first: 3_000, start: 6_000, sent: 5_000 },
  evening: { ...AT_ONCE, first: 8_000, start: 12_000, sent: 12_000 },
  "drops out": { ...AT_ONCE, first: 20_000, start: 25_000, sent: 25_000 },
};
