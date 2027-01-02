/**
 * The guard's time. What it gives ends at a time of day, which the person is told; but a clock that is set back (by a
 * time server, or by an agent with sudo) would give more than they allowed. So the time here follows the computer's
 * clock, and never runs behind the time that really passed, sleep included (`/proc/uptime` is `CLOCK_BOOTTIME`).
 */
import { readFileSync } from "node:fs";

const sinceBoot = (): number => Number.parseFloat(readFileSync("/proc/uptime", "utf8")) * 1_000;

export class SteadyClock {
  readonly #clock: () => number;
  readonly #sinceBoot: () => number;
  #bootedAt = 0;

  constructor(clock: () => number = Date.now, boot: () => number = sinceBoot) {
    this.#clock = clock;
    this.#sinceBoot = boot;
    this.follow();
  }

  /** From here on the computer's clock as it is now: only while nothing has an end. */
  follow(): void {
    this.#bootedAt = this.#clock() - this.#sinceBoot();
  }

  now(): number {
    return Math.max(this.#clock(), this.#bootedAt + this.#sinceBoot());
  }
}
