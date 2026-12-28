/**
 * Whether iOS may take a list to its top now, as it does for a tap on the clock.
 *
 * iPadOS 26.1 and later take a tap on a button right under the clock for one on the clock as well: half a second after a
 * chat's Details or a panel's cross was tapped, the chat was off to its top (the iPad, Dec 27 and 28: 670 to 7,823 pt).
 * So once a finger came down there no list may, until that moment is over. Every list that can stand under a top bar asks
 * here.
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
  readonly #always: boolean;
  readonly #hearers = new Set<() => void>();
  #may = true;
  #over: ReturnType<typeof setTimeout> | undefined;

  /** `always`: iOS itself tells a tap on the clock from one under it. */
  constructor(always: boolean) {
    this.#always = always;
  }

  get may(): boolean {
    return this.#may;
  }

  /** A finger came down this far under the window's top. */
  finger(y: number): void {
    if (this.#always || y > this.clock + UNDER) return;
    clearTimeout(this.#over);
    const onClock = y <= this.clock;
    this.#set(onClock);
    if (!onClock) this.#over = setTimeout(() => this.#set(true), BEGINS_WITHIN_MS);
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
  !(Platform.OS === "ios" && Platform.isPad && Number.parseInt(Platform.Version, 10) >= 26),
);

/** A list's `scrollsToTop`. */
export const useToTop = (): boolean => useSyncExternalStore(toTop.hear, () => toTop.may);
