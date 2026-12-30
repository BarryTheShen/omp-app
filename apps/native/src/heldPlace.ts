/**
 * Holds the chat's list at one place while its rows are laid out: where the chat was left, as it opens, or the text being
 * read, while the chat takes another size. A row counts with a guessed height until it is drawn, and the list moves by
 * itself meanwhile (to its end as it first loads, and by what the guesses were off): so it is looked at every other
 * frame and put back, until it has stood there for a moment. A finger ends it.
 *
 * Where the list stands is its own count, and that is ahead of the screen: while iOS is at work on something else, the
 * scrolls it is asked for wait, and all that is laid out meanwhile comes at once, before the first of them. One to where the
 * place was some layouts ago then took the list elsewhere for good, 1,600 points off (the iPad's simulator, 2026-12-30).
 * So the place is asked for anew each time it has moved, which makes the last scroll the right one, and it is only let go
 * of once iOS has answered one.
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
  /** Where the screen's top is, by the list's own count; null while there is no list. */
  readonly top: () => number | null;
  /** The furthest down the screen's top can be. */
  readonly lowest: () => number;
  /** A row's top and height; `measured` once it was drawn. */
  readonly layout: (
    row: number,
  ) => { readonly y: number; readonly height: number; readonly measured: boolean } | null;
  /** Has iOS take the list there. `answers`: it says where the list is after (`told`), also when it stands there already. */
  readonly scrollTo: (y: number, answers: boolean) => void;
  /** Its end in view, for a reader who follows it: what is held while no place is. */
  readonly toEnd: () => void;
}

/** Two frames. */
const LOOK_MS = 32;
/** Nothing laid out and nothing out of place for this long: it stands. */
const STANDS_MS = 500;
/** The longest a place is held, and the longest with iOS yet to answer. */
const [MOST_MS, UNANSWERED_MS] = [3_000, 10_000];
/** A scroll iOS has not answered for so long is asked for again. */
const AGAIN_MS = 100;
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
  #from = 0;
  /** Where the list was asked to go last. */
  #asked: number | null = null;
  /** When iOS was asked to answer, and where it said the list is since. */
  #last: { readonly at: number; top: number | null } | null = null;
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
    this.#from = this.#busyAt = Date.now();
    this.#asked = this.#last = null;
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

  /** iOS says where the screen's top is. */
  told(top: number): void {
    if (this.#last !== null) this.#last.top = top;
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
    const held = now - this.#from;
    const quiet = now - this.#busyAt >= STANDS_MS || held >= MOST_MS;
    if (!quiet || (off === 0 && held < UNANSWERED_MS && !this.#answered(now))) {
      this.#timer = setTimeout(() => this.#look(), LOOK_MS);
      return;
    }
    this.letGo();
    this.#rested(off ?? 0);
  }

  /** Whether iOS has answered that the list is at the place; asks it to. */
  #answered(now: number): boolean {
    const y = this.#goal()?.y;
    // (The end is asked for at each look.)
    if (y === undefined) return true;
    const top = this.#last?.top ?? null;
    if (top !== null && Math.abs(this.#off(top, y)) <= 1) return true;
    if (this.#last === null || top !== null || now - this.#last.at >= AGAIN_MS) {
      this.#last = { at: now, top: null };
      this.#list.scrollTo(y, true);
    }
    return false;
  }

  /** (Near the chat's end the list goes no further down than its last row.) */
  #off(top: number, y: number): number {
    return Math.round(top - Math.min(y, this.#list.lowest()));
  }

  /** Where the place is now; null while its row is not laid out, and for the end. */
  #goal(): { readonly y: number; readonly measured: boolean } | null {
    const place = this.#place;
    const row = place?.row() ?? -1;
    const layout = row < 0 ? null : this.#list.layout(row);
    if (place === null || layout === null) return null;
    return { y: layout.y + place.into(layout.height), measured: layout.measured };
  }

  /** Puts the list at the place, and says how far off it was; null while its row is not laid out. */
  #put(): number | null {
    if (this.#place === null) {
      this.#list.toEnd();
      return 0;
    }
    const goal = this.#goal();
    const top = this.#list.top();
    if (goal === null || top === null) return null;
    const off = this.#off(top, goal.y);
    const away = Math.abs(off) > 1;
    if (away || this.#asked === null || Math.abs(goal.y - this.#asked) > 1) {
      this.#asked = goal.y;
      this.#list.scrollTo(goal.y, false);
    }
    if (away) {
      this.#there = 0;
      return off;
    }
    if (!goal.measured) return null;
    this.#there++;
    if (this.#there === THERE) this.#hasArrived();
    return 0;
  }
}
