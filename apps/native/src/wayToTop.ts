/**
 * A long list's way to its top, for a tap on the clock (`ClockTap.tsx`).
 *
 * iOS's own glide takes half a second however far it is, and goes through a long chat faster than the app draws it: rows
 * were drawn for where iOS had told of last, and the chat stood empty from the tap until it came to rest, for 0.5 to 0.9
 * seconds (the simulator's film, Dec 30: each of the five times in 40 minutes). So the app takes the list there itself. It
 * goes on up through what is drawn, the rows at the top are drawn meanwhile, and once they are there it glides to them
 * from a screen below.
 */
import type { FlashListRef } from "@shopify/flash-list";

/** From further away than this many screens, all but the last screen of the way is left out. */
const FAR = 1.5;
/** The last of the way (iOS's glide for an app, 0.3 seconds) is over by then, and was told of. */
const GLIDES_MS = 1_000;
/** Nearer than this (points) the list is there. */
const THERE = 1;

/** What it needs of the list. */
type ListToTop = Pick<
  FlashListRef<unknown>,
  | "drawTop"
  | "leaveTop"
  | "getAbsoluteLastScrollOffset"
  | "getDrawnStretch"
  | "getFirstItemOffset"
  | "getWindowSize"
>;

export class WayToTop {
  readonly #list: () => ListToTop | null;
  readonly #scroll: (y: number, animated: boolean) => void;
  readonly #ended: () => void;
  /** The last of the way, for when the rows at the top are drawn; `from`: where it begins, unless where the list is. */
  #last: { readonly goal: number; readonly from: number | undefined } | null = null;
  #over: ReturnType<typeof setTimeout> | undefined;

  /** `ended`: nothing told of its end, which is over by now. */
  constructor(
    list: () => ListToTop | null,
    scroll: (y: number, animated: boolean) => void,
    ended: () => void,
  ) {
    this.#list = list;
    this.#scroll = scroll;
    this.#ended = ended;
  }

  told: ((marks: Record<string, number>, words: string) => void) | undefined;
  #began = 0;

  /** The list is to go to `goal`, which is its top or what is to be read first there. */
  begins(goal: number): void {
    this.#began = performance.now();
    this.stops();
    const list = this.#list();
    const at = list?.getAbsoluteLastScrollOffset() ?? goal;
    if (list === null || Math.abs(at - goal) <= THERE) {
      this.#ended();
      return;
    }
    const screen = list.getWindowSize().height;
    const from = at > goal + FAR * screen ? goal + screen : undefined;
    this.#last = { goal, from };
    const drawn = list.getDrawnStretch();
    const drawnFrom = drawn === undefined ? at : list.getFirstItemOffset() + drawn.from;
    this.#scroll(Math.max(goal, Math.min(at, drawnFrom)), true);
    const draws = list.drawTop(from);
    this.told?.({ at, goal, from: from ?? -1, drawn_from: drawnFrom }, `begins-${draws}`);
    if (!draws) this.laidOut();
  }

  /** The list laid its rows out. */
  laidOut(): void {
    if (this.#last === null) return;
    const { goal, from } = this.#last;
    this.#last = null;
    if (from !== undefined) this.#scroll(from, false);
    this.#scroll(goal, true);
    this.told?.({ ms: performance.now() - this.#began }, "laid");
    this.#over = setTimeout(() => {
      this.told?.({ ms: performance.now() - this.#began }, "untold");
      this.#ended();
    }, GLIDES_MS);
  }

  /** It is over, or something else takes the list. */
  stops(): void {
    clearTimeout(this.#over);
    this.#last = null;
    this.#list()?.leaveTop();
  }
}
