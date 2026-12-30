/**
 * Whether the screen shows a part of the chat where no row is drawn: its list was taken to another place than the one its
 * rows were drawn for. An iPad's chat stood empty so each time a column beside it closed, for 40 to 60 ms (the simulator,
 * Dec 28), and nothing told of it. Told with how much stood empty, once the rows are there, and whether the reader had moved
 * the list: one flung fast shows its room before its rows, which is a wait and no fault. Not when the rows came before the
 * screen could show it, nor as the iPad is turned, whose picture iOS draws over the list meanwhile.
 */

/** A part of the list, in points from its first row's top. */
export interface Stretch {
  readonly from: number;
  readonly to: number;
}

/** Less than this may be the space between two rows. */
const LEAST_PT = 40;
/**
 * Two pictures of the screen: rows that come sooner were never missed. The list's place comes from iOS and its rows from
 * the app, each with its own delay: 22 ms were told once where the simulator's film has no empty picture (Dec 28).
 */
const LEAST_MS = 34;
/** iOS's own way from one width of the window to the next. */
const TURNS_MS = 1_000;

/** Who took the list there: the reader (a finger, or a tap on the clock), the app, or the app on a long way (`jump`). */
export type Hand = "reader" | "app" | "jump";

export class UndrawnRows {
  readonly #tell: (px: number, ms: number, reader: boolean) => void;
  #drawn: Stretch | undefined;
  #shown: Stretch = { from: 0, to: 0 };
  #empty: { readonly px: number; readonly at: number; readonly reader: boolean } | null = null;
  #turnsUntil = 0;

  constructor(tell: (px: number, ms: number, reader: boolean) => void) {
    this.#tell = tell;
  }

  /** Rows were laid out: the ones in `drawn` show now. */
  laidOut(drawn: Stretch | undefined): void {
    this.#drawn = drawn;
    if (this.#missing() < LEAST_PT) this.#filled();
  }

  /** The window has another width: it was turned, or given another part of the screen. */
  turned(): void {
    this.#turnsUntil = performance.now() + TURNS_MS;
  }

  /** The list stands with `shown` on the screen, all its rows being `high`. */
  stands(shown: Stretch, high: number, by: Hand): void {
    this.#shown = { from: Math.max(0, shown.from), to: Math.min(high, shown.to) };
    const px = this.#missing();
    if (by === "jump" || performance.now() < this.#turnsUntil) this.#empty = null;
    else if (px < LEAST_PT) this.#filled();
    else
      this.#empty = {
        px: Math.max(px, this.#empty?.px ?? 0),
        at: this.#empty?.at ?? performance.now(),
        reader: by === "reader" || this.#empty?.reader === true,
      };
  }

  /** Rows show wherever the list stands. */
  #filled(): void {
    if (this.#empty === null) return;
    const { px, at, reader } = this.#empty;
    this.#empty = null;
    const ms = performance.now() - at;
    if (ms >= LEAST_MS) this.#tell(px, ms, reader);
  }

  #missing(): number {
    if (this.#drawn === undefined) return 0;
    const { from, to } = this.#shown;
    const there = Math.min(to, this.#drawn.to) - Math.max(from, this.#drawn.from);
    return Math.round(Math.max(0, to - from) - Math.max(0, there));
  }
}
