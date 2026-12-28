/**
 * Whether the screen shows a part of the chat where no row is drawn: its list was taken to another place than the one its
 * rows were drawn for. An iPad's chat stood empty so each time a column beside it closed, for 40 to 60 ms (the simulator,
 * Dec 28), and nothing told of it. Told with how much stood empty, once the rows are there. Under the reader's own finger
 * it is not told: a list flung fast shows its room before its rows.
 */

/** A part of the list, in points from its first row's top. */
export interface Stretch {
  readonly from: number;
  readonly to: number;
}

/** Less than this may be the space between two rows. */
const LEAST_PT = 40;

export class UndrawnRows {
  readonly #tell: (px: number, ms: number) => void;
  #drawn: Stretch | undefined;
  #shown: Stretch = { from: 0, to: 0 };
  #empty: { readonly px: number; readonly at: number } | null = null;

  constructor(tell: (px: number, ms: number) => void) {
    this.#tell = tell;
  }

  /** Rows were laid out: the ones in `drawn` show now. */
  laidOut(drawn: Stretch | undefined): void {
    this.#drawn = drawn;
    if (this.#empty === null || this.#missing() >= LEAST_PT) return;
    const { px, at } = this.#empty;
    this.#empty = null;
    this.#tell(px, performance.now() - at);
  }

  /** The list stands with `shown` on the screen, all its rows being `high`; `reader`: by the reader's own hand. */
  stands(shown: Stretch, high: number, reader: boolean): void {
    this.#shown = { from: Math.max(0, shown.from), to: Math.min(high, shown.to) };
    const px = this.#missing();
    if (reader) this.#empty = null;
    else if (px >= LEAST_PT)
      this.#empty = {
        px: Math.max(px, this.#empty?.px ?? 0),
        at: this.#empty?.at ?? performance.now(),
      };
  }

  #missing(): number {
    if (this.#drawn === undefined) return 0;
    const { from, to } = this.#shown;
    const there = Math.min(to, this.#drawn.to) - Math.max(from, this.#drawn.from);
    return Math.round(Math.max(0, to - from) - Math.max(0, there));
  }
}
