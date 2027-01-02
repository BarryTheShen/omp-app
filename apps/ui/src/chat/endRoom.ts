/** A row's name in the list, as TanStack Virtual (web) and FlashList (the phone) have it. */
type Key = string | number | bigint;

/** A row of the list where it lies in it: the pixels from the list's start to the row's. */
export interface PlacedRow {
  readonly key: Key;
  readonly start: number;
}

/** A list as it shows: `view` pixels of it from `top` on, its rows ending at `end` with `room` under them. */
export interface Drawn {
  readonly room: number;
  readonly end: number;
  readonly top: number;
  readonly view: number;
  readonly rows: readonly PlacedRow[];
}

/**
 * The room under a chat's last row. A chat's end gets shorter as often as longer while omp works: a command's output shuts
 * again as it ends, "thinking…" gives way to a reply, a call moves out of its reply into a group. A list that follows its
 * end then moved every line above down and up again, several times a step (on film, Dec 27: 141 px up and 101 down within
 * half a second). So what the end loses stays as room that the next rows fill: under a reader who follows, a line only
 * goes up, as new ones come in.
 *
 * The room is worked out anew for each layout, from where the rows in view stood at the last draw (`drawn`): it is what
 * keeps the first of them that is still there as far above the foot of what the reader saw as it was, at least. So it
 * holds for one who has gone a little up from the end, too: a chat that ended above that foot took their lines down.
 */
export class EndRoom {
  #room = 0;
  #most = 0;
  /** The rows in view at the last draw, the one to go by first, each with how far under its top the view's foot was. */
  #seen: readonly { readonly key: Key; readonly toBottom: number }[] = [];

  /** The room for a layout that ends at `end` without it; `startOf`: where a row starts, undefined for one that is gone. */
  roomFor(end: number, startOf: (key: Key) => number | undefined): number {
    if (this.#seen.length === 0) return this.#room;
    for (const { key, toBottom } of this.#seen) {
      const start = startOf(key);
      if (start !== undefined) return Math.min(this.#most, Math.max(0, toBottom - (end - start)));
    }
    return 0;
  }

  /** The list shows, and the next layout goes by it. A view far from the end has no part in it: no room is left there. */
  drawn(at: Drawn): void {
    this.#most = Math.round(at.view / 2);
    // A chat shorter than the view ends above the view's bottom.
    const foot = Math.min(at.top + at.view, at.end + at.room);
    this.#room = Math.max(0, Math.round(foot - at.end));
    this.#seen = [];
    if (at.end - foot > this.#most) return;
    // A row that starts above the view may change in the part above it: it is gone by only with no other row in view.
    const inView = at.rows.filter((row) => row.start >= at.top && row.start < at.top + at.view);
    const across = at.rows.findLast((row) => row.start < at.top);
    this.#seen = [...inView, ...(across === undefined ? [] : [across])].map((row) => ({
      key: row.key,
      toBottom: Math.round(foot - row.start),
    }));
  }

  /** What is read in a row that starts over the view went `px` down in it: the foot of the view goes with it. */
  moved(row: Key, px: number): void {
    this.#seen = this.#seen.map((seen) =>
      seen.key === row ? { key: row, toBottom: seen.toBottom + px } : seen,
    );
  }

  /** The rows stand anew (another width wraps them again): nothing of the last draw holds. */
  clear(): void {
    this.#room = 0;
    this.#seen = [];
  }

  /** The view got `px` taller as new rows came in (a sent message empties its box): room for them, not lines going down. */
  take(px: number): void {
    const taken = Math.min(px, this.#most - this.#room);
    if (taken <= 0) return;
    this.#room += taken;
    this.#seen = this.#seen.map(({ key, toBottom }) => ({ key, toBottom: toBottom + taken }));
  }

  /** The view got `px` shorter: takes that off the room, as far as it goes, and says whether there was any. */
  give(px: number): boolean {
    const given = Math.min(px, this.#room);
    if (given <= 0) return false;
    this.#room -= given;
    this.#seen = this.#seen.map(({ key, toBottom }) => ({ key, toBottom: toBottom - given }));
    return true;
  }
}
