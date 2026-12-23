/**
 * Whether the text being read moved by itself. While nobody moves the list, the row at the top of the screen stays where
 * it is, whatever lands above it or grows below it; once rows have changed and the list has settled, that row is looked
 * for again, and a move is told as a `jump`, with what the app did meanwhile (`recorder.ts`). The trace before this
 * worked from the list's whole height and took the keyboard, new text below and a landing's estimates for moves: of the
 * 11 it told on Dec 22, 3 were real. A list that follows the chat's end is watched for that end leaving the screen.
 */

export interface Place {
  readonly key: string;
  /** Where the row's top stands on the screen, in points from the list's own top. */
  readonly y: number;
}

/** The list as it is now. */
export interface ReadList {
  /** The row at the top of the screen; null while none is laid out. */
  readonly top: () => Place | null;
  /** Where the row with this key stands; null when it is not in the list any more. */
  readonly of: (key: string) => number | null;
  /** How far the chat's end is below the screen's, in points. */
  readonly below: () => number;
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
    const moved = this.#moved();
    // Told once it stands: iOS glides the list to its top for a tap on the clock, and says so only at the end.
    if (moved !== null && (before === null || Math.abs(moved.px - before) > 1)) {
      this.#timer = setTimeout(() => this.#look(from, moved.px), SURE_MS);
      return;
    }
    if (moved !== null) this.#tell(moved.what, Math.round(moved.px), from);
    this.#place = this.#list.following() ? null : this.#list.top();
  }

  /** What is not where it was, and how far off; null when all is in its place. */
  #moved(): { readonly what: string; readonly px: number } | null {
    if (this.#list.following()) {
      const px = this.#list.below();
      return px > MOVED_PT ? { what: "the chat's end", px } : null;
    }
    const was = this.#place;
    const y = was === null ? null : this.#list.of(was.key);
    if (was === null || y === null) return null;
    const px = Math.abs(y - was.y);
    return px > MOVED_PT ? { what: "the text being read", px } : null;
  }
}
