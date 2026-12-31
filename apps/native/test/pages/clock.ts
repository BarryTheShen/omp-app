/**
 * The time of a course: nothing waits for real, and a course goes the same way each time. Timers and the clock are the
 * course's own from `begin` to `end`; what is read from the disk is waited for.
 */
import { setSystemTime } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { Disk } from "./server";

/** Whose code runs: a page's timers, its messages and what it keeps are its own, though all pages run in one process. */
export const whose = new AsyncLocalStorage<string>();

interface Timer {
  readonly id: number;
  at: number;
  readonly every: number | null;
  readonly owner: string | undefined;
  readonly run: () => void;
}

const real = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
};
const realNow = Object.getOwnPropertyDescriptor(performance, "now");
/** What is due within the same few milliseconds happens at once: a third of the time for the same faults. */
const GRAIN_MS = 4;
const START = Date.UTC(2026, 0, 5, 8);

const breath = () => new Promise<void>((resolve) => setImmediate(resolve));

export class Clock {
  now = START;
  /** What still reads from the disk: the course waits for it. */
  reading = 0;
  /** The servers' own files: waited for as well. */
  readonly disk = new Disk();
  /** Called whenever the pages may have been drawn. */
  onBreath: () => void = () => undefined;
  #last = 0;
  readonly #timers = new Map<number, Timer>();
  /** Those that are over: nothing they still wait for comes. */
  readonly #over = new Set<string>();

  begin(): void {
    const set = (run: () => void, ms = 0, every: number | null = null) => {
      this.#last += 1;
      const id = this.#last;
      const owner = whose.getStore();
      const own = owner === undefined ? run : () => whose.run(owner, run);
      if (owner === undefined || !this.#over.has(owner))
        this.#timers.set(id, {
          id,
          owner,
          at: Math.ceil((this.now + Math.max(ms, 1)) / GRAIN_MS) * GRAIN_MS,
          every,
          run: own,
        });
      const handle = { id, unref: () => handle, ref: () => handle, hasRef: () => false };
      return handle;
    };
    const clear = (handle: { readonly id?: number } | null | undefined) => {
      if (handle?.id !== undefined) this.#timers.delete(handle.id);
    };
    Object.assign(globalThis, {
      setTimeout: (run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
        set(() => run(...args), ms),
      setInterval: (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) =>
        set(() => run(...args), ms, ms),
      requestAnimationFrame: (run: (at: number) => void) => set(() => run(this.now), 16),
      cancelAnimationFrame: clear,
      clearTimeout: clear,
      clearInterval: clear,
    });
    Object.defineProperty(performance, "now", {
      configurable: true,
      writable: true,
      value: () => this.now - START,
    });
    setSystemTime(this.now);
  }

  end(): void {
    Object.assign(globalThis, real);
    if (realNow === undefined) delete (performance as { now?: unknown }).now;
    else Object.defineProperty(performance, "now", realNow);
    setSystemTime();
    this.#timers.clear();
  }

  /** Whatever still waits for its time will not come. */
  clears(): void {
    this.disk.clears();
    this.onBreath = () => undefined;
    this.#timers.clear();
    this.#over.clear();
    // The next course begins at the same moment, and goes the same way whichever came before it.
    this.now = START;
    setSystemTime(START);
  }

  /** A page's device ended it: no timer of it runs any more. */
  leaves(owner: string): void {
    this.#over.add(owner);
    for (const { id, owner: of } of [...this.#timers.values()])
      if (of === owner) this.#timers.delete(id);
  }

  /** Until nothing goes on any more without time passing. */
  async rests(): Promise<void> {
    for (let still = 0; still < 2; ) {
      await breath();
      await this.disk.rests();
      this.onBreath();
      still = this.reading > 0 || !this.disk.isRead ? 0 : still + 1;
    }
  }

  /** `ms` go by, and what is due in them happens. */
  async passes(ms: number): Promise<void> {
    const until = this.now + ms;
    await this.rests();
    for (;;) {
      let next: Timer | undefined;
      for (const timer of this.#timers.values())
        if (timer.at <= until && (next === undefined || timer.at < next.at)) next = timer;
      if (next === undefined) break;
      if (next.at > this.now) {
        this.now = next.at;
        setSystemTime(this.now);
      }
      // All that is due at the same moment happens in one go, as a page takes what came together: one after the other, and
      // what waits for the first of them goes on before the next. With all of them at once, the news behind an answer
      // was heard before it, which no browser does.
      const due = [...this.#timers.values()].filter(({ at }) => at <= this.now);
      for (const [index, timer] of due.entries()) {
        if (this.#timers.get(timer.id) !== timer) continue;
        if (index > 0) await breath();
        if (timer.every === null) this.#timers.delete(timer.id);
        else timer.at = this.now + Math.max(GRAIN_MS, timer.every);
        timer.run();
      }
      await this.rests();
    }
    this.now = until;
    setSystemTime(this.now);
  }
}

/** Numbers from 0 to 1, the same ones for the same seed. */
export function numbers(seed: number): () => number {
  let state = seed * 2_654_435_761;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
