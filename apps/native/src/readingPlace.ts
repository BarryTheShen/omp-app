/**
 * Whether the text being read moved by itself. While nobody moves the list, the row at the top of the screen stays where
 * it is, whatever lands above it or grows below it; once rows have changed and the list has settled, that row is looked
 * for again, and a move is told as a `jump`, with what the app did meanwhile (`recorder.ts`). The trace before this
 * worked from the list's whole height and took the keyboard, new text below and a landing's estimates for moves: of the
 * 11 it told on Dec 22, 3 were real. A list that follows the chat's end is watched for that end leaving the screen.
 *
 * How far the end is comes from the last scroll event, and a list that is put at its end as it opens sends none: on
 * every new simulator chat, and on the phone, the whole height of the rows was told as a jump (1,017 pt for a chat
 * without a message, 2026-12-24). So the list is sent to its end first: only one that went there was off it.
 */

export interface Place {
  readonly key: string;
  /** Where the row's top stands on the screen, in points from the list's own top. */
  readonly y: number;
  readonly height: number;
}

/** The list as it is now. */
export interface ReadList {
  /** The row at the top of the screen; null while none is laid out. */
  readonly top: () => Place | null;
  /** Where the row with this key stands; null when it is not in the list any more. */
  readonly of: (key: string) => number | null;
  /** How far the chat's end is below the screen's, in points. */
  readonly below: () => number;
  /** Has the list stand at the chat's end; one that stands there already does nothing. */
  readonly toEnd: () => void;
  /** The list did nothing for `toEnd`: it stood at the end, whatever `below` said. */
  readonly standsAtEnd: () => void;
  /** Whether the list follows the chat's end. */
  readonly following: () => boolean;
}

/** A landing's rows are measured over a few frames, and the list corrects itself meanwhile. */
const SETTLES_MS = 400;
/** Looked at once more: the list's own correction reaches this side a frame or two after it is drawn. */
const SURE_MS = 100;
/** About a line of text. */
const MOVED_PT = 24;

export class ReadingPlace {
  readonly #list: ReadList;
  readonly #tell: (what: string, px: number, from: number) => void;
  /** The row being read and where it stands; null while someone moves the list, or it follows the end. */
  #place: Place | null = null;
  #moving = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** `tell` takes what moved, how far, and when the rows began to change (`performance.now()`). */
  constructor(list: ReadList, tell: (what: string, px: number, from: number) => void) {
    this.#list = list;
    this.#tell = tell;
  }

  /** The row being read as the list last rested: rows that changed since are not counted yet. */
  get place(): Place | null {
    return this.#place;
  }

  /** Someone moves the list from now on: a finger, the keyboard coming up, the app going to a place it kept. */
  moves(): void {
    this.stop();
    this.#moving = true;
    this.#place = null;
  }

  /** The list rests where they left it. */
  rests(): void {
    this.#moving = false;
    this.#place = this.#list.following() ? null : this.#list.top();
  }

  /**
   * In the row `key`, above what is read of it, something grew by `by`: the list goes along with it, so the tops of that
   * row and of those over it move and the text being read does not. Every figure a reader passed on the way up was told as
   * a move of its own growth.
   */
  grew(key: string, by: number): void {
    const place = this.#place;
    if (place === null) return;
    const same = key === place.key;
    if (!same && (this.#list.of(key) ?? Number.NEGATIVE_INFINITY) < place.y) return;
    this.#place = { ...place, y: place.y - by, height: same ? place.height + by : place.height };
  }

  /** Rows landed, grew, shrank or went. */
  changed(): void {
    if (this.#moving || this.#timer !== undefined) return;
    const from = performance.now();
    this.#timer = setTimeout(() => this.#look(from, null), SETTLES_MS);
  }

  stop(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** `before` is how far off it was at the last look. */
  #look(from: number, before: number | null): void {
    this.#timer = undefined;
    const following = this.#list.following();
    const px = following ? this.#list.below() : this.#moved();
    if (px > MOVED_PT) {
      // Told once it stands: iOS glides the list to its top for a tap on the clock, and says so only at the end.
      if (before === null || Math.abs(px - before) > 1) {
        this.#timer = setTimeout(() => this.#look(from, px), SURE_MS);
        return;
      }
      if (following) {
        this.#list.toEnd();
        this.#timer = setTimeout(() => this.#lookAtEnd(from, px), SURE_MS);
      } else this.#tell("the text being read", Math.round(px), from);
    }
    this.#place = following ? null : this.#list.top();
  }

  /** The list was sent to its end, which it said was `px` below. */
  #lookAtEnd(from: number, px: number): void {
    this.#timer = undefined;
    if (!this.#list.following()) return;
    if (this.#list.below() > MOVED_PT) this.#list.standsAtEnd();
    else this.#tell("the chat's end", Math.round(px), from);
  }

  /** How far the text being read is from where it was. */
  #moved(): number {
    const was = this.#place;
    const y = was === null ? null : this.#list.of(was.key);
    if (was === null || y === null) return 0;
    return Math.abs(y - was.y);
  }
}
