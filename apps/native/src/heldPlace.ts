/**
 * Holds the chat's list at one place while its rows are laid out: where the chat was left, as it opens, or the text being
 * read, while the chat takes another size. A row counts with a guessed height until it is drawn, and the list moves by
 * itself meanwhile (to its end as it first loads, and by what the guesses were off): so it is looked at every other
 * frame and put back, until it has stood there for a moment. A finger ends it.
 *
 * One place at a time, the first one taken. The iPad's columns came in while a chat was on its way to where it was left:
 * the row at the top by then was taken for the one being read, and the chat opened six questions further up
 * (2026-12-23).
 */

/** A place in the list. */
export interface Place {
  /** Its row's index now: rows read in above move it; -1 while it is in none. */
  readonly row: () => number;
  /** How far down into the row the screen's top is, when the row is this high. */
  readonly into: (height: number) => number;
}

/** The list as it is now, in its own points. */
export interface HeldList {
  /** Where the screen's top is; null while there is no list. */
  readonly top: () => number | null;
  /** The furthest down the screen's top can be. */
  readonly lowest: () => number;
  /** A row's top and height; `measured` once it was drawn. */
  readonly layout: (
    row: number,
  ) => { readonly y: number; readonly height: number; readonly measured: boolean } | null;
  readonly scrollTo: (y: number) => void;
  /** Its end in view, for a reader who follows it: what is held while no place is. */
  readonly toEnd: () => void;
}

/** Two frames. */
const LOOK_MS = 32;
/** Nothing laid out and nothing out of place for this long: it stands. */
const STANDS_MS = 500;
/** The longest a place is held. */
const MOST_MS = 3_000;
/**
 * The list stands at a place when so many looks in a row found it there: the scroll that took it there is told before the
 * one that takes it away again.
 */
const THERE = 2;

export class HeldPlace {
  readonly #list: HeldList;
  /** Hears that the place was let go of by itself, and how far off it the list was at the last look. */
  readonly #rested: (off: number) => void;
  #place: Place | null = null;
  #arrived: (() => void) | null = null;
  /** How many looks in a row found the list at the place, with nothing laid out in between. */
  #there = 0;
  #busyAt = 0;
  #until = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(list: HeldList, rested: (off: number) => void) {
    this.#list = list;
    this.#rested = rested;
  }

  /** Whether a place is held: the row at the top of the screen meanwhile is not the one being read. */
  get held(): boolean {
    return this.#place !== null;
  }

  /** The place to hold, unless one is held already; `arrived` as for `whenThere`. */
  keep(place: Place, arrived?: () => void): void {
    if (this.#place === null) {
      this.#place = place;
      this.#there = 0;
    }
    if (arrived !== undefined) this.whenThere(arrived);
  }

  /**
   * Calls `arrived` once the list stands at the place held, or it is let go of, so a list out of sight until then never
   * stays so; at once when no place is held.
   */
  whenThere(arrived: () => void): void {
    if (this.#place === null || this.#there >= THERE) arrived();
    else this.#arrived ??= arrived;
  }

  /** Holds the kept place, or the end, from now until the list stands still. */
  hold(): void {
    this.#stop();
    this.#busyAt = Date.now();
    this.#until = this.#busyAt + MOST_MS;
    this.#look();
  }

  /** Rows were laid out: more of them may be. */
  laidOut(): void {
    if (this.#timer !== undefined) this.#busyAt = Date.now();
    this.#there = 0;
  }

  /**
   * Rows were laid out and do not show yet: the text being read goes to its place along with them, not at the next look,
   * two frames on. A chat that opens is out of sight until it stands at its place, and it does not stand while its rows
   * are laid out.
   */
  laid(): void {
    this.#there = 0;
    if (this.#timer === undefined || this.#place === null || this.#arrived !== null) return;
    this.#put();
    this.#busyAt = Date.now();
  }

  letGo(): void {
    this.#stop();
    this.#place = null;
    this.#hasArrived();
  }

  #hasArrived(): void {
    const arrived = this.#arrived;
    this.#arrived = null;
    arrived?.();
  }

  #stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #look(): void {
    const off = this.#put();
    const now = Date.now();
    if (off !== 0) this.#busyAt = now;
    if (now - this.#busyAt < STANDS_MS && now < this.#until) {
      this.#timer = setTimeout(() => this.#look(), LOOK_MS);
      return;
    }
    this.letGo();
    this.#rested(off ?? 0);
  }

  /** Puts the list at the place, and says how far off it was; null while its row is not laid out. */
  #put(): number | null {
    if (this.#place === null) {
      this.#list.toEnd();
      return 0;
    }
    const row = this.#place.row();
    const layout = row < 0 ? null : this.#list.layout(row);
    const top = this.#list.top();
    if (layout === null || top === null) return null;
    const y = layout.y + this.#place.into(layout.height);
    // (Near the chat's end the list goes no further down than its last row.)
    const off = Math.round(top - Math.min(y, this.#list.lowest()));
    if (Math.abs(off) > 1) {
      this.#there = 0;
      this.#list.scrollTo(y);
      return off;
    }
    if (!layout.measured) return null;
    this.#there++;
    if (this.#there === THERE) this.#hasArrived();
    return 0;
  }
}
