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
 *
 * Where the app does not hear of that tap (the simulator), a line can still be on its way to the end as iOS begins: its
 * scroll cuts the glide short, iOS tells of the list being at its top all the same, and the list was back at its end, or
 * followed omp no longer. Then the app takes it to its top itself. A finger that stops the glide is told the same way,
 * but no scroll of the app's own comes after it.
 */

/** A drag let go slower than this (points a millisecond) rests where it is; a faster one goes on as a flick. */
const FLICK = 0.01;
/**
 * The glide for a tap on the clock begins this soon after the finger came down on it, or not at all: iPadOS 26 waits for a
 * second tap first (464 ms on the iPad, Dec 28).
 */
export const GLIDES_WITHIN_MS = 800;
/** A list this near its top (points) is there. */
const AT_TOP = 1;

/** A list's scroll event, as far as it says whose scroll it is: React Native has the reader's own as false. */
export interface Scrolled {
  readonly contentOffset: { readonly y: number };
  readonly responderIgnoreScroll?: boolean;
}

export class ReaderHand {
  #pulls = false;
  #moves = false;
  /** iOS told of the list being at its top while it was not. */
  #cut = false;
  #goesOn = false;
  #toTop = false;
  #clockAt = Number.NEGATIVE_INFINITY;
  #y = 0;

  /** The list moves by the reader's hand, or goes on from it. */
  get moves(): boolean {
    return this.#moves || Date.now() - this.#clockAt < GLIDES_WITHIN_MS;
  }

  /** The list glides to its top, for a tap on the clock. */
  get toTop(): boolean {
    return this.#moves && this.#toTop;
  }

  /** A finger came down on the clock. */
  onClock(): void {
    this.#clockAt = Date.now();
  }

  /**
   * Each scroll event of the list. `begins`: iOS begins with it to glide the list to its top (it goes up, by the reader's
   * hand, and no finger pulls it). `cut short`: with this one, sent before that, the app itself ended the glide, and has
   * to take the list to its top now.
   */
  scrolls({
    contentOffset: { y },
    responderIgnoreScroll,
  }: Scrolled): "begins" | "cut short" | null {
    const up = this.#y - y;
    this.#y = y;
    const cut = this.#cut;
    this.#cut = false;
    if (this.#moves) return null;
    if (cut && up < 0 && responderIgnoreScroll !== false) {
      this.#moves = true;
      this.#toTop = true;
      this.#goesOn = true;
      return "cut short";
    }
    if (up <= 0 || responderIgnoreScroll !== false) return null;
    this.#moves = true;
    this.#toTop = true;
    return "begins";
  }

  /** iOS tells of the list being at its top, with the list at `y`: it rests, wherever that is. */
  glided(y: number): void {
    this.rests();
    this.#y = y;
    this.#cut = y > AT_TOP;
  }

  /** The app takes the list to its top, in iOS's place. */
  get goesOn(): boolean {
    return this.#goesOn;
  }

  /** A finger pulls the list. */
  pulls(): void {
    this.#pulls = true;
    this.#moves = true;
    this.#toTop = false;
    this.#cut = false;
    this.#goesOn = false;
  }

  /** The finger let go, the list at `velocity`. Whether it rests there. */
  letGo(velocity: number | undefined): boolean {
    this.#pulls = false;
    if (Math.abs(velocity ?? 0) >= FLICK) return false;
    this.#moves = false;
    return true;
  }

  /** A momentum ended, with the list at `y`. Whether it was the reader's, whose list rests now. */
  momentumEnded(y: number): boolean {
    if (this.#pulls || !this.#moves) return false;
    // That of the scroll that cut the glide short.
    if (this.#goesOn && y > AT_TOP) return false;
    this.#moves = false;
    this.#goesOn = false;
    return true;
  }

  /** The list was taken elsewhere, away from any finger: it rests. */
  rests(): void {
    this.#pulls = false;
    this.#moves = false;
    this.#goesOn = false;
    this.#clockAt = Number.NEGATIVE_INFINITY;
  }
}
