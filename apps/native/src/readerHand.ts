/**
 * Whether a list moves by its reader's hand: from the finger that pulls it until it comes to rest, its momentum included,
 * and from a tap on the clock, for which iOS glides the list to its top, until it rests there.
 *
 * iOS tells of a momentum's end after each scroll of the app's own, too (React Native's `scrollToOffset` without an
 * animation). A chat goes to its end that way with each line of a reply: one sent just before a finger began to pull was
 * told after that, and taken for the reader's rest at the end. So the next line put them back there while they scrolled
 * up (the iPad simulator, Dec 27: 317 pt). With a finger pulling, such an end is never the reader's.
 *
 * A tap on the clock was nobody's hand for the app: the next line of a reply took the list back to its end in the middle of
 * the glide, and the text only flashed (the iPad, Dec 28). So nothing else moves the list from the finger's coming down on
 * the clock on, before iOS begins.
 */

/** A drag let go slower than this (points a millisecond) rests where it is; a faster one goes on as a flick. */
const FLICK = 0.01;
/**
 * The glide for a tap on the clock begins this soon after the finger came down on it, or not at all: iPadOS 26 waits 0.4 s
 * for a second tap first (464 ms on the iPad, Dec 28).
 */
export const GLIDES_WITHIN_MS = 800;

/** A list's scroll event, as far as it says whose scroll it is: React Native has the reader's own as false. */
export interface Scrolled {
  readonly contentOffset: { readonly y: number };
  readonly responderIgnoreScroll?: boolean;
}

export class ReaderHand {
  #pulls = false;
  #moves = false;
  #clockAt = Number.NEGATIVE_INFINITY;
  #y = 0;

  /** The list moves by the reader's hand, or goes on from it. */
  get moves(): boolean {
    return this.#moves || Date.now() - this.#clockAt < GLIDES_WITHIN_MS;
  }

  /** A finger came down on the clock. */
  onClock(): void {
    this.#clockAt = Date.now();
  }

  /**
   * Each scroll event of the list. Whether iOS begins with it to glide the list to its top: it goes up, by the reader's
   * hand, and no finger pulls it.
   */
  scrolls({ contentOffset: { y }, responderIgnoreScroll }: Scrolled): boolean {
    const up = this.#y - y;
    this.#y = y;
    if (this.#moves || up <= 0 || responderIgnoreScroll !== false) return false;
    this.#moves = true;
    return true;
  }

  /** A finger pulls the list. */
  pulls(): void {
    this.#pulls = true;
    this.#moves = true;
  }

  /** The finger let go, the list at `velocity`. Whether it rests there. */
  letGo(velocity: number | undefined): boolean {
    this.#pulls = false;
    if (Math.abs(velocity ?? 0) >= FLICK) return false;
    this.#moves = false;
    return true;
  }

  /** A momentum ended. Whether it was the reader's, whose list rests now. */
  momentumEnded(): boolean {
    if (this.#pulls || !this.#moves) return false;
    this.#moves = false;
    return true;
  }

  /** The list was taken elsewhere, away from any finger: it rests. */
  rests(): void {
    this.#pulls = false;
    this.#moves = false;
    this.#clockAt = Number.NEGATIVE_INFINITY;
  }
}
