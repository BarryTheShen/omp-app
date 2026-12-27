/**
 * Whether a list moves by its reader's hand: from the finger that pulls it until it comes to rest, its momentum included.
 *
 * iOS tells of a momentum's end after each scroll of the app's own, too (React Native's `scrollToOffset` without an
 * animation). A chat goes to its end that way with each line of a reply: one sent just before a finger began to pull was
 * told after that, and taken for the reader's rest at the end. So the next line put them back there while they scrolled
 * up (the iPad simulator, Dec 27: 317 pt). With a finger pulling, such an end is never the reader's.
 */

/** A drag let go slower than this (points a millisecond) rests where it is; a faster one goes on as a flick. */
const FLICK = 0.01;

export class ReaderHand {
  #pulls = false;
  #moves = false;

  /** The list moves by the reader's hand, or goes on from it. */
  get moves(): boolean {
    return this.#moves;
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
  }
}
