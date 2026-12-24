/**
 * How often something whose answer the link lost is asked for again: at most `most` times, and once `withinMs` is over
 * only `LATE_TRIES` more. Each try calls `begin`, which says whether it is the last.
 *
 * Counted from the tries themselves, not from the clock at a failure: a laptop closed right after Send woke with the
 * half hour over, the first failure ended it, and the box said "Not sent" of a message omp had answered (2026-12-24).
 */
const LATE_TRIES = 5;

export class Tries {
  readonly #most: number;
  readonly #withinMs: number;
  readonly #clock: () => number;
  readonly #started: number;
  #begun = 0;
  #late = 0;

  constructor(most: number, withinMs: number, clock: () => number = Date.now) {
    this.#most = most;
    this.#withinMs = withinMs;
    this.#clock = clock;
    this.#started = clock();
  }

  /** A try begins: whether it is the last. */
  begin(): boolean {
    this.#begun += 1;
    if (this.#clock() - this.#started >= this.#withinMs) this.#late += 1;
    return this.#begun >= this.#most || this.#late >= LATE_TRIES;
  }
}
