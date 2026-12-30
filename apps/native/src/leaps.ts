/**
 * Whether the text leaps under the reader's own finger. Rows drawn for the first time above what is read get heights of
 * their own, and the list goes along by as much, so that what is read stays under the finger. Where it did not, the text
 * was about 1,900 pt further on from one picture to the next (the simulator's film, Dec 30), and nothing told of it: the
 * other watches (`readingPlace.ts`, `undrawnRows.ts`) look while nobody moves the list. Fed with each scroll event, but not
 * with those of a tap on the clock: that glide ends at the top whatever the rows on its way are measured to be.
 */

/** Rows that grew by less are hard to tell from a quick finger. */
const LEAST_PT = 80;
/** How far a quick finger takes the list in a millisecond: after a while without an event it may have gone all that way. */
const QUICK_PT = 5;

/** The list at a scroll event: the row at the top of the screen, how far under the first one it begins, the list's place. */
export interface AtTop {
  readonly index: number;
  readonly key: string;
  readonly y: number;
  readonly offset: number;
  /** When it was heard (`performance.now()`). */
  readonly time: number;
}

export class Leaps {
  #was: AtTop | null = null;
  /** The finger's own way from one event to the next. */
  #pace = 0;

  /** The row that was at the top of the screen at the last event. */
  get was(): AtTop | null {
    return this.#was;
  }

  /** The list went on to `now`; `y`: where the row that was at the top begins by now. How far the text leapt, if it did. */
  scrolled(now: AtTop, y: number | undefined): number | null {
    const was = this.#was;
    this.#was = now;
    if (was === null || y === undefined) {
      this.#pace = 0;
      return null;
    }
    const grew = y - was.y;
    const went = now.offset - was.offset;
    // How much quicker or slower the finger would have become: with the list gone along, and without.
    const along = Math.abs(went - grew - this.#pace);
    const alone = Math.abs(went - this.#pace);
    // A flick changes its own pace by a hundred points between two events: only a clear one is told.
    const least = Math.max(LEAST_PT, Math.abs(this.#pace), QUICK_PT * (now.time - was.time));
    const leapt = 2 * alone < along && Math.abs(grew) >= least;
    this.#pace = along <= alone ? went - grew : went;
    return leapt ? Math.round(Math.abs(grew)) : null;
  }

  /** The list rests, or something else moves it. */
  rests(): void {
    this.#was = null;
    this.#pace = 0;
  }
}
