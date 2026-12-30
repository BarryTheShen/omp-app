/**
 * Whether a list moves by its reader's hand: from the finger that pulls it until it comes to rest, its momentum included,
 * and from a tap on the clock, for which the app takes it to its top (`wayToTop.ts`), until it is there.
 *
 * iOS tells of a momentum's end after each scroll of the app's own, too (React Native's `scrollToOffset` without an
 * animation). A chat goes to its end that way with each line of a reply: one sent just before a finger began to pull was
 * told after that, and taken for the reader's rest at the end. So the next line put them back there while they scrolled
 * up (the iPad simulator, Dec 27: 317 pt). With a finger pulling, such an end is never the reader's; on the way to the top
 * only the one at the top is.
 */

import type { NativeScrollEvent } from "react-native";

/** A drag let go slower than this (points a millisecond) rests where it is; a faster one goes on as a flick. */
const FLICK = 0.01;
/** A list this near its place (points) is there. */
const THERE = 1;

/** What iOS tells as a finger lets go of a list. */
export type LetGo = Pick<
  NativeScrollEvent,
  "velocity" | "contentOffset" | "contentSize" | "layoutMeasurement"
>;

export class ReaderHand {
  #pulls = false;
  #moves = false;
  /** Where the app takes it, for a tap on the clock. */
  #goal: number | null = null;

  /** The list moves by the reader's hand, or goes on from it. */
  get moves(): boolean {
    return this.#moves;
  }

  /** The list is on its way to its top, for a tap on the clock. */
  get toTop(): boolean {
    return this.#goal !== null;
  }

  /** The clock was tapped: the app takes the list to `goal`. */
  tapsClock(goal: number): void {
    this.#pulls = false;
    this.#moves = true;
    this.#goal = goal;
  }

  /** A finger pulls the list. */
  pulls(): void {
    this.#pulls = true;
    this.#moves = true;
    this.#goal = null;
  }

  /**
   * The finger let go. Whether the list rests there: one pulled over its end springs back, which iOS tells the end of as of
   * a momentum's.
   */
  letGo({ velocity, contentOffset, contentSize, layoutMeasurement }: LetGo): boolean {
    this.#pulls = false;
    const lowest = Math.max(0, contentSize.height - layoutMeasurement.height);
    const past = contentOffset.y < -THERE || contentOffset.y > lowest + THERE;
    if (past || Math.abs(velocity?.y ?? 0) >= FLICK) return false;
    this.#moves = false;
    return true;
  }

  /** A momentum ended, with the list at `y`. Whether it was the reader's, whose list rests now. */
  momentumEnded(y: number): boolean {
    if (this.#pulls || !this.#moves) return false;
    if (this.#goal !== null && Math.abs(y - this.#goal) > THERE) return false;
    this.rests();
    return true;
  }

  /** The list was taken elsewhere, away from any finger: it rests. */
  rests(): void {
    this.#pulls = false;
    this.#moves = false;
    this.#goal = null;
  }
}
