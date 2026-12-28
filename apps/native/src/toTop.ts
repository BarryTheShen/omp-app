/**
 * Whether iOS may take a list to its top now, as it does for a tap on the clock.
 *
 * iPadOS 26.1 and later take a tap right under the clock for one on it as well, on a button too: half a second after a
 * chat's Details or a panel's cross was tapped, the chat was off to its top (the iPad, Dec 27 and 28: 670 to 7,823 pt).
 * So once a finger came down on a button there no list may, until that moment is over; on the bar between the buttons it
 * goes on doing what the clock does. A tap on the clock itself the app does not even hear of there (the simulator, 26.2).
 * Every list that can stand under a top bar asks here.
 */
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

/** iPadOS begins 0.4 s after the tap: a second one within that makes the window smaller. */
const BEGINS_WITHIN_MS = 1_000;
/** As far under the clock (points) as a tap may count for one on it: past a top bar and a panel's head. */
const UNDER = 100;

export class ToTop {
  /** How high the clock's strip is, from the window's top. */
  clock = 0;
  readonly #under: number;
  readonly #hearers = new Set<() => void>();
  #may = true;
  #over: ReturnType<typeof setTimeout> | undefined;

  /** `under`: how far under the clock iOS takes a tap for one on it. */
  constructor(under: number) {
    this.#under = under;
  }

  get may(): boolean {
    return this.#may;
  }

  /** Whether a tap this far under the window's top is one on the clock; `control`: on something that answers it. */
  onClock(y: number, control: boolean): boolean {
    return y <= this.clock || (y <= this.clock + this.#under && !control);
  }

  /** A finger came down there. */
  finger(y: number, control: boolean): void {
    if (this.#under === 0 || y > this.clock + this.#under) return;
    clearTimeout(this.#over);
    const clock = this.onClock(y, control);
    this.#set(clock);
    if (!clock) this.#over = setTimeout(() => this.#set(true), BEGINS_WITHIN_MS);
  }

  readonly hear = (hearer: () => void): (() => void) => {
    this.#hearers.add(hearer);
    return () => void this.#hearers.delete(hearer);
  };

  #set(may: boolean): void {
    if (may === this.#may) return;
    this.#may = may;
    (globalThis as { zz?: (...what: unknown[]) => void }).zz?.("may", may);
    for (const hearer of this.#hearers) hearer();
  }
}

export const toTop = new ToTop(
  Platform.OS === "ios" && Platform.isPad && Number.parseInt(Platform.Version, 10) >= 26
    ? UNDER
    : 0,
);

/** A list's `scrollsToTop`. */
export const useToTop = (): boolean => useSyncExternalStore(toTop.hear, () => toTop.may);
