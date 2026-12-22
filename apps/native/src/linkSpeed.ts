/**
 * How fast the phone's link to the server carries a chat's history, from the window reads it made: their size over
 * their time (a pessimistic speed, as the time includes the server and anything queued in front). On the owner's
 * slow link it was about 3.5 KB/s (2026-12-22); a chat open read about 512 KB there (its window, a fill and a
 * read ahead), so a new chat's open waited a minute behind it. A slow link reads smaller windows and nothing ahead.
 */

/** Below this the link counts as slow. */
export const SLOW_KB_PER_S = 30;
/** How many recent reads decide. */
const SAMPLES = 5;
/** A read smaller than this says little about the link's speed (its time is the round trip). */
const LEAST_BYTES = 16 * 1024;

export class LinkSpeed {
  readonly #samples: number[] = [];

  /** One window read: how many bytes came and how long it took. */
  note(bytes: number, ms: number): void {
    if (bytes < LEAST_BYTES || ms <= 0) return;
    this.#samples.push(bytes / 1024 / (ms / 1000));
    if (this.#samples.length > SAMPLES) this.#samples.shift();
  }

  /** The median of the recent reads in KB/s; undefined before any. */
  get kbPerSecond(): number | undefined {
    if (this.#samples.length === 0) return undefined;
    const sorted = [...this.#samples].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  /** Whether the recent reads came slower than `SLOW_KB_PER_S`. Not known yet: not slow. */
  get slow(): boolean {
    const speed = this.kbPerSecond;
    return speed !== undefined && speed < SLOW_KB_PER_S;
  }

  /** `fast` on a link not known to be slow, `slow` on one that is. */
  pick(fast: number, slow: number): number {
    return this.slow ? slow : fast;
  }
}

/** The phone's one link: every chat's reads go over it. */
export const linkSpeed = new LinkSpeed();
