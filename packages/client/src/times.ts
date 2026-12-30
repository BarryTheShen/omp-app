/**
 * What a device tells the server of its own use, once a minute, or as the app leaves the front: each call's time from its
 * frame going out to its answer, by kind, and each send's time until it showed (`A0.app.reportTimes`); and what the
 * person noticed or could have, with what the app did around it, how long they used the app, and its traces
 * (`A0.app.reportEvents`). One request each, not one for every slow call: on a bad link the reports themselves were the
 * app's most frequent request (Dec 22). The server decides what is an alert. A server that refuses a report (one from
 * before it) is not asked again.
 */

import type { ClientTraceReport, DeviceEvent } from "@omp-app/contracts";

const REPORT_EVERY_MS = 60_000;
/** After a freeze or a crash: the app may not last the minute. */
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
/** Smoothness events a device sends a minute at most (`A0.app.reportEvents`); the rest of a bad minute is dropped. */
const MOST_EVENTS_A_MINUTE = 60;
/** Recorded steps one report carries, about 30 KB: a worse minute's later moments go without theirs. */
const MOST_STEPS_A_REPORT = 400;
const MOST_TRACES_A_REPORT = 60;
/** Events kept while the link keeps losing their report; past that the oldest go. */
const MOST_EVENTS_KEPT = 5 * MOST_EVENTS_A_MINUTE;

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

/** What `A0.app.reportEvents` carries (`EventsReport`); an older server takes only the device and its events. */
export interface EventsReportBody {
  readonly device: string;
  readonly events: readonly DeviceEvent[];
  readonly app?: string;
  readonly useMs?: number;
  readonly traces?: readonly ClientTraceReport[];
}

export interface EventsReporter {
  /** The app's version and update, told with each report. */
  readonly app?: string;
  readonly send: (report: EventsReportBody) => Promise<unknown>;
  /** Whether the server takes recordings, use time and traces (`host.moments`): asked once the link is open. */
  readonly takesMoments: () => Promise<boolean>;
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
  readonly #reporter: EventsReporter | undefined;
  #events: DeviceEvent[] = [];
  #steps = 0;
  #traces: ClientTraceReport[] = [];
  #useMs = 0;
  /** When the app left the front; undefined while it is there. */
  #awaySince: number | undefined;
  #eventsRefused = false;
  #eventsMinute = 0;
  #eventsThisMinute = 0;

  constructor(
    device: string,
    send: (report: TimesReportBody) => Promise<unknown>,
    timers: TimesTimers,
    now: () => number = Date.now,
    reporter?: EventsReporter,
  ) {
    this.#device = device;
    this.#send = send;
    this.#timers = timers;
    this.#now = now;
    this.#reporter = reporter;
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

  /** Whether the device slept, or the app was away, at some moment of the last `ms` (a call that took that long). */
  sleptWithin(ms: number): boolean {
    this.#noteSleep();
    const start = this.#now() - ms;
    return this.#awaySince !== undefined || this.#sleeps.some(([, until]) => until > start);
  }

  /** The app left the front (what is kept goes at once: it may be ended there without a word) or came back to it. */
  inFront(inFront: boolean): void {
    if (inFront) {
      if (this.#awaySince === undefined) return;
      this.#sleeps.push([this.#awaySince, this.#now()]);
      if (this.#sleeps.length > MOST_SLEEPS) this.#sleeps.shift();
      this.#awaySince = undefined;
      return;
    }
    this.#awaySince ??= this.#now();
    if (this.#timer !== undefined) this.#timers.clearTimeout(this.#timer);
    this.#flush();
  }

  /** The person used the app for `ms` more. */
  used(ms: number): void {
    if (this.#reporter === undefined || this.#eventsRefused) return;
    this.#useMs += ms;
    this.#schedule(REPORT_EVERY_MS);
  }

  /** A trace for the server's log, sent with the minute's report; past 60 a report, dropped. */
  trace(report: ClientTraceReport): void {
    if (this.#traces.length >= MOST_TRACES_A_REPORT) return;
    this.#traces.push(report);
    this.#schedule(REPORT_EVERY_MS);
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
    this.#schedule(REPORT_EVERY_MS);
  }

  /**
   * A smoothness event the device saw (a lag spike, freeze, scroll, run of typing, rage or dead click, crash, something
   * that moved by itself), sent with the minute's report, a freeze within a second. One that spanned a sleep is no
   * event; past 60 in a minute, dropped.
   */
  event(event: DeviceEvent): void {
    if (this.#reporter === undefined || this.#eventsRefused) return;
    if (
      event.ms !== undefined &&
      (event.type === "hitch" || event.type === "freeze" || event.type === "wait") &&
      this.sleptWithin(event.ms)
    )
      return;
    const minute = Math.floor(this.#now() / 60_000);
    if (minute !== this.#eventsMinute) {
      this.#eventsMinute = minute;
      this.#eventsThisMinute = 0;
    }
    if (this.#eventsThisMinute >= MOST_EVENTS_A_MINUTE) return;
    this.#eventsThisMinute += 1;
    const steps = event.steps?.length ?? 0;
    if (this.#steps + steps > MOST_STEPS_A_REPORT) {
      const { steps: _, ...told } = event;
      this.#events.push(told);
    } else {
      this.#steps += steps;
      this.#events.push(event);
    }
    this.#schedule(
      event.type === "freeze" || event.type === "crash" ? REPORT_SOON_MS : REPORT_EVERY_MS,
    );
  }

  /** A send watched until it showed (`ms`), or that never did within its wait (null). */
  send(kind: string, ms: number | null): void {
    if (this.#refused || (ms !== null && this.sleptWithin(ms))) return;
    this.#sends.push({ kind, ms });
    this.#schedule(REPORT_EVERY_MS);
  }

  #schedule(inMs: number): void {
    const due = this.#now() + inMs;
    if (due >= this.#due) return;
    if (this.#timer !== undefined) this.#timers.clearTimeout(this.#timer);
    this.#due = due;
    this.#timer = this.#timers.setTimeout(() => this.#flush(), inMs);
  }

  /** What the person noticed and did, in one request; to a server from before the recordings, its events alone. */
  async #tell(
    reporter: EventsReporter,
    events: readonly DeviceEvent[],
    traces: readonly ClientTraceReport[],
    useMs: number,
  ): Promise<void> {
    const device = this.#device;
    if (await reporter.takesMoments()) {
      const app = reporter.app === undefined ? {} : { app: reporter.app };
      const misfits = events.filter((event) => event.type === "misfit");
      await reporter.send({
        device,
        events: misfits.length === 0 ? events : events.filter((event) => event.type !== "misfit"),
        ...app,
        useMs,
        ...(traces.length === 0 ? {} : { traces }),
      });
      // On their own: a server older than this kind refuses the whole report it is in.
      if (misfits.length > 0)
        await reporter.send({ device, events: misfits, ...app, useMs: 0 }).catch((failure) => {
          if (isLinkLost(failure)) throw failure;
        });
      return;
    }
    const plain = events.flatMap(plainEvent);
    if (plain.length > 0) await reporter.send({ device, events: plain });
  }

  #flush(): void {
    this.#timer = undefined;
    this.#due = Number.POSITIVE_INFINITY;
    const events = this.#events.slice(0, MOST_EVENTS_A_MINUTE);
    this.#events = this.#events.slice(MOST_EVENTS_A_MINUTE);
    const traces = this.#traces;
    const useMs = Math.round(this.#useMs);
    this.#traces = [];
    this.#useMs = 0;
    this.#steps = 0;
    if (this.#reporter !== undefined && (events.length > 0 || traces.length > 0 || useMs > 0))
      this.#tell(this.#reporter, events, traces, useMs).catch((failure: unknown) => {
        // An older server has no such method: events stop; the call and send times go on.
        if (isUnknownMethod(failure)) {
          this.#eventsRefused = true;
          this.#events = [];
        } else if (isLinkLost(failure)) {
          // What a bad line did to the person was lost with it, and the numbers said the line was better than it was.
          // The server drops what it was told already (`ports/A0/app.ts`): only the answer may have been lost.
          this.#events = [...events, ...this.#events].slice(-MOST_EVENTS_KEPT);
          for (const event of events) this.#steps += event.steps?.length ?? 0;
          this.#traces = [...traces, ...this.#traces].slice(-MOST_TRACES_A_REPORT);
          this.#useMs += useMs;
          this.#schedule(REPORT_EVERY_MS);
        }
      });
    const entries = [...this.#calls].slice(0, MOST_KINDS);
    for (const [kind] of entries) this.#calls.delete(kind);
    const sends = this.#sends.slice(0, 100);
    this.#sends = this.#sends.slice(100);
    if (entries.length === 0 && sends.length === 0) {
      if (this.#events.length > 0) this.#schedule(REPORT_EVERY_MS);
      return;
    }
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
    if (this.#calls.size > 0 || this.#sends.length > 0 || this.#events.length > 0)
      this.#schedule(REPORT_EVERY_MS);
  }
}

/** An event as a server from before the recordings takes it: none for a kind it does not know. */
function plainEvent(event: DeviceEvent): DeviceEvent[] {
  const { at: _at, chat: _chat, px: _px, steps: _steps, ...plain } = event;
  return plain.type === "jump" || plain.type === "misfit" ? [] : [plain];
}

interface Failed {
  readonly appError?: {
    readonly code?: string;
    readonly message?: string;
    readonly retryable?: boolean;
  };
}

function isUnknownMethod(failure: unknown): boolean {
  const error = (failure as Failed | null)?.appError;
  return error?.code === "not_found" && /Unknown method/.test(error.message ?? "");
}

/** The link closed before the answer; not a refusal, which would come again with the same report. */
function isLinkLost(failure: unknown): boolean {
  const error = (failure as Failed | null)?.appError;
  return error?.code === "unavailable" && error.retryable === true;
}
