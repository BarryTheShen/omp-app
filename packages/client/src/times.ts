/**
 * A device's side of the slow-load and lost-send alarm: each call's time from its frame going out to its answer, by
 * kind, and each send's time until it showed, collected and handed to the server (`A0.app.reportTimes`) once a minute,
 * or within a second of a call or send past the alarm's line, so a bad moment is told while it lasts. The server
 * decides what is an alert. A server that refuses the report (one from before it) is not asked again.
 */

/** A call slower than this, or a send, is reported within a second rather than with the minute's report. */
export const REPORT_AT_ONCE_MS = 5_000;
const REPORT_EVERY_MS = 60_000;
const REPORT_SOON_MS = 1_000;
/** Kinds a report carries at most; the rest wait for the next one. */
const MOST_KINDS = 400;
/**
 * The device's own clock is ticked this often; a tick this much later than the one before means the device slept or
 * the page was frozen between them, and a call that spanned that gap is not counted: a laptop shut with a request out
 * reported it as taking 40,870 s (11 h 21 min) on waking (the owner's desktop window, 2026-12-19).
 */
const TICK_MS = 5_000;
const ASLEEP_GAP_MS = 30_000;
/** The sleeps kept to check calls against: a call never spans more than a few. */
const MOST_SLEEPS = 8;

export interface TimesReportBody {
  readonly device: string;
  readonly calls: readonly {
    readonly kind: string;
    readonly n: number;
    readonly totalMs: number;
    readonly maxMs: number;
  }[];
  readonly sends: readonly { readonly kind: string; readonly ms: number | null }[];
}

export interface TimesTimers {
  readonly setTimeout: (run: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export class CallTimes {
  readonly #device: string;
  readonly #send: (report: TimesReportBody) => Promise<unknown>;
  readonly #timers: TimesTimers;
  readonly #calls = new Map<string, { n: number; totalMs: number; maxMs: number }>();
  #sends: { kind: string; ms: number | null }[] = [];
  #timer: unknown;
  #due = Number.POSITIVE_INFINITY;
  #refused = false;
  #now: () => number;
  #lastTick: number;
  /** The gaps the device slept through, `[from, until]`, newest last. */
  #sleeps: [number, number][] = [];

  constructor(
    device: string,
    send: (report: TimesReportBody) => Promise<unknown>,
    timers: TimesTimers,
    now: () => number = Date.now,
  ) {
    this.#device = device;
    this.#send = send;
    this.#timers = timers;
    this.#now = now;
    this.#lastTick = now();
    this.#tick();
  }

  #tick(): void {
    this.#noteSleep();
    this.#timers.setTimeout(() => this.#tick(), TICK_MS);
  }

  /** Records the gap since the last tick when it was a sleep, and moves the tick on. */
  #noteSleep(): void {
    const now = this.#now();
    if (now - this.#lastTick > ASLEEP_GAP_MS) {
      this.#sleeps.push([this.#lastTick, now]);
      if (this.#sleeps.length > MOST_SLEEPS) this.#sleeps.shift();
    }
    this.#lastTick = now;
  }

  /** Whether the device slept at some moment of the last `ms` (a call that ended now and took that long). */
  sleptWithin(ms: number): boolean {
    this.#noteSleep();
    const start = this.#now() - ms;
    return this.#sleeps.some(([, until]) => until > start);
  }

  call(kind: string, ms: number): void {
    if (this.#refused || this.sleptWithin(ms)) return;
    const kept = this.#calls.get(kind);
    if (kept === undefined) this.#calls.set(kind, { n: 1, totalMs: ms, maxMs: ms });
    else {
      kept.n += 1;
      kept.totalMs += ms;
      kept.maxMs = Math.max(kept.maxMs, ms);
    }
    this.#schedule(ms > REPORT_AT_ONCE_MS ? REPORT_SOON_MS : REPORT_EVERY_MS);
  }

  /** A send watched until it showed (`ms`), or that never did within its wait (null). */
  send(kind: string, ms: number | null): void {
    if (this.#refused || (ms !== null && this.sleptWithin(ms))) return;
    this.#sends.push({ kind, ms });
    this.#schedule(REPORT_SOON_MS);
  }

  #schedule(inMs: number): void {
    const due = this.#now() + inMs;
    if (due >= this.#due) return;
    if (this.#timer !== undefined) this.#timers.clearTimeout(this.#timer);
    this.#due = due;
    this.#timer = this.#timers.setTimeout(() => this.#flush(), inMs);
  }

  #flush(): void {
    this.#timer = undefined;
    this.#due = Number.POSITIVE_INFINITY;
    const entries = [...this.#calls].slice(0, MOST_KINDS);
    for (const [kind] of entries) this.#calls.delete(kind);
    const sends = this.#sends.slice(0, 100);
    this.#sends = this.#sends.slice(100);
    if (entries.length === 0 && sends.length === 0) return;
    const report: TimesReportBody = {
      device: this.#device,
      calls: entries.map(([kind, kept]) => ({
        kind,
        n: kept.n,
        totalMs: Math.round(kept.totalMs),
        maxMs: Math.round(kept.maxMs),
      })),
      sends: sends.map((one) => ({
        kind: one.kind,
        ms: one.ms === null ? null : Math.round(one.ms),
      })),
    };
    this.#send(report).catch((failure: unknown) => {
      // An older server has no such method: it is not asked again, and nothing more is kept.
      if (isUnknownMethod(failure)) {
        this.#refused = true;
        this.#calls.clear();
        this.#sends = [];
      }
    });
    if (this.#calls.size > 0 || this.#sends.length > 0) this.#schedule(REPORT_EVERY_MS);
  }
}

function isUnknownMethod(failure: unknown): boolean {
  const error = (failure as { appError?: { code?: string; message?: string } } | null)?.appError;
  return error?.code === "not_found" && /Unknown method/.test(error.message ?? "");
}
