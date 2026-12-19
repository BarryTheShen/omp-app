/**
 * The slow-load and lost-send alarm (the owner, Dec 19: "if it doesn't load under how many seconds … average being very
 * high or 1 single event took way too long … it should be logged and sent to u", and "things that are sending … I send
 * smth but I don't see it popping up"). Every timed call (as a device saw it, or as the server handled it) and every
 * send a device watched come here; what crosses a line is an alert: written to the log each time, and told to the main
 * chat at most once per kind per hour (a lost send every time), with how many more came meanwhile.
 */

/** Calls of one kind, as one device or the server timed them over a stretch: how many, their total and the worst. */
export interface CallTimes {
  readonly kind: string;
  readonly n: number;
  readonly totalMs: number;
  readonly maxMs: number;
}

/** A send a device watched: how long until it showed (null: it never did within the device's wait). */
export interface SendTime {
  readonly kind: string;
  readonly ms: number | null;
}

export type Alert =
  | {
      readonly type: "slow_one";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
    }
  | {
      readonly type: "slow_average";
      readonly kind: string;
      readonly device: string;
      readonly averageMs: number;
      readonly count: number;
      readonly worstMs: number;
    }
  | {
      readonly type: "send_slow";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
    }
  | {
      readonly type: "send_lost";
      readonly kind: string;
      readonly device: string;
    }
  | {
      /** A chat open past the line until live, with its slowest step and how long that step took. */
      readonly type: "open_slow";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
      readonly step: string;
      readonly stepMs: number;
    }
  | {
      /** A chat open not live within the page's wait, with the last step it reached. */
      readonly type: "open_stuck";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
      readonly reached: string;
    };

export interface AlertLimits {
  /** One call slower than this is an alert. */
  readonly oneMs: number;
  /** A kind whose calls average more than this over `windowMs`, with at least `leastCount` calls, is an alert. */
  readonly averageMs: number;
  readonly leastCount: number;
  readonly windowMs: number;
  /** A send shown later than this is an alert. */
  readonly sendMs: number;
  /** A chat open live later than this is an alert. */
  readonly openMs: number;
}

export const ALERT_LIMITS: AlertLimits = {
  oneMs: 5_000,
  averageMs: 2_000,
  leastCount: 5,
  windowMs: 10 * 60_000,
  sendMs: 10_000,
  openMs: 10_000,
};

/**
 * Calls that wait by design (a shell command, a side question, a compaction, a live session's start), or carry no
 * load of their own (`prompt` answers once queued): never an alert.
 */
const WAITS_BY_DESIGN = new Set([
  "A0.chatSession.request:bash",
  "A0.chatSession.request:python",
  "A0.chatSession.request:btw",
  "A0.chatSession.request:compact",
  "A0.chatSession.request:handoff",
  "A0.chatSession.request:live_start",
  "A0.chatSession.request:prompt",
  "A0.app.reportTimes",
  // The link checks a device makes while its link is in doubt, and its own reports: they wait on the link they test.
  "A0.app.health",
  "A0.app.reportClientTrace",
]);

export interface AlertWatchOptions {
  readonly limits?: AlertLimits;
  readonly now?: () => number;
  /** Every alert, for the log and the 2-hour report. */
  readonly logged: (alert: Alert) => void;
}

export class AlertWatch {
  readonly #limits: AlertLimits;
  readonly #now: () => number;
  readonly #logged: (alert: Alert) => void;
  /** Recent calls per device and kind, for averages. */
  readonly #recent = new Map<string, { at: number; n: number; totalMs: number; maxMs: number }[]>();

  constructor(options: AlertWatchOptions) {
    this.#limits = options.limits ?? ALERT_LIMITS;
    this.#now = options.now ?? Date.now;
    this.#logged = options.logged;
  }

  /** Calls timed by `device` (`server` for the server's own handling). */
  calls(device: string, times: readonly CallTimes[]): void {
    const now = this.#now();
    for (const time of times) {
      if (time.n <= 0 || WAITS_BY_DESIGN.has(time.kind)) continue;
      if (time.maxMs > this.#limits.oneMs)
        this.#alert({ type: "slow_one", kind: time.kind, device, ms: Math.round(time.maxMs) });
      const key = `${device}\n${time.kind}`;
      const kept = (this.#recent.get(key) ?? []).filter(
        (one) => now - one.at <= this.#limits.windowMs,
      );
      // One entry a minute: the server reports each of its own calls alone.
      const last = kept.at(-1);
      if (last !== undefined && now - last.at < 60_000) {
        last.n += time.n;
        last.totalMs += time.totalMs;
        last.maxMs = Math.max(last.maxMs, time.maxMs);
      } else kept.push({ at: now, n: time.n, totalMs: time.totalMs, maxMs: time.maxMs });
      this.#recent.set(key, kept);
      const count = kept.reduce((sum, one) => sum + one.n, 0);
      const total = kept.reduce((sum, one) => sum + one.totalMs, 0);
      if (count >= this.#limits.leastCount && total / count > this.#limits.averageMs) {
        this.#alert({
          type: "slow_average",
          kind: time.kind,
          device,
          averageMs: Math.round(total / count),
          count,
          worstMs: Math.round(Math.max(...kept.map((one) => one.maxMs))),
        });
        // Those calls were told of: the next average counts only calls after them.
        this.#recent.set(key, []);
      }
    }
  }

  /** Sends `device` watched until they showed (or never did). */
  sends(device: string, times: readonly SendTime[]): void {
    for (const time of times) {
      if (time.ms === null) this.#alert({ type: "send_lost", kind: time.kind, device });
      else if (time.ms > this.#limits.sendMs)
        this.#alert({ type: "send_slow", kind: time.kind, device, ms: Math.round(time.ms) });
    }
  }

  /**
   * A chat open a device timed (its `chat-open` trace: each step's end, in ms from the open's start), or one that was
   * not live within its wait (`stuck`, the steps it reached and `waited_ms`).
   */
  opened(device: string, marks: Readonly<Record<string, number>>, stuck: boolean): void {
    // A pane made long before its open began (a window asleep or hidden for hours: its copy shown after 8,942 s) is
    // timed from its first step; a page shows its copy within a second of a real open.
    const first = Math.min(
      ...Object.entries(marks)
        .filter(([name]) => OPEN_STEPS.has(name))
        .map(([, at]) => at),
    );
    const waited = Number.isFinite(first) && first > OPEN_WAITED_BEFORE_MS ? first : 0;
    const steps = Object.entries(marks)
      .filter(([name]) => OPEN_STEPS.has(name))
      .map(([name, at]): [string, number] => [name, at - waited])
      .sort((a, b) => a[1] - b[1]);
    if (stuck) {
      const reached = steps.at(-1)?.[0].replace(/_ms$/, "") ?? "nothing";
      this.#alert({
        type: "open_stuck",
        kind: "chat open",
        device,
        ms: Math.round(marks.waited_ms ?? 0),
        reached,
      });
      return;
    }
    const live = marks.live_ms === undefined ? undefined : marks.live_ms - waited;
    if (live === undefined || live <= this.#limits.openMs) return;
    let step = "live";
    let stepMs = 0;
    let before = 0;
    for (const [name, at] of steps) {
      if (at - before > stepMs) {
        stepMs = at - before;
        step = name.replace(/_ms$/, "");
      }
      before = Math.max(before, at);
    }
    this.#alert({
      type: "open_slow",
      kind: "chat open",
      device,
      ms: Math.round(live),
      step,
      stepMs: Math.round(stepMs),
    });
  }

  #alert(alert: Alert): void {
    this.#logged(alert);
  }
}

/** A first step later than this means the page waited before it began to open (asleep, hidden). */
const OPEN_WAITED_BEFORE_MS = 60_000;

/** The steps of a chat open as a page marks them (`chat-open` traces), in the order they usually end. */
const OPEN_STEPS = new Set([
  "kept_window_ms",
  "file_window_ms",
  "open_ms",
  "event_options_ms",
  "ask_dialog_ms",
  "state_ms",
  "subscribed_ms",
  "live_ms",
]);

const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/** How often the main chat gets the report of what is new (the owner: "a report every 2hrs or smth for new information"). */
export const REPORT_EVERY_MS = 2 * 60 * 60_000;

/**
 * The alarm's report: every alert is kept (each is in the log already), and once every {@link REPORT_EVERY_MS} the alerts
 * since the last report go out as one text; none, no report. Alerts one at a time flooded the chat (Dec 19).
 */
export class AlertReport {
  #held: Alert[] = [];

  add(alert: Alert): void {
    this.#held.push(alert);
  }

  /** The report of the alerts held, which are then let go; null when there are none. */
  take(sinceMs: number): string | null {
    const held = this.#held;
    this.#held = [];
    return held.length === 0 ? null : reportText(held, sinceMs);
  }
}

/** The alerts of a stretch in a few lines: lost sends and stuck opens first, then slow ones by device, worst first. */
export function reportText(alerts: readonly Alert[], sinceMs: number): string {
  const lines: string[] = [];
  const lost = alerts.filter((one) => one.type === "send_lost" || one.type === "open_stuck");
  for (const [text, n] of countBy(lost.map(alertText)))
    lines.push(`- ${text}${n > 1 ? ` (×${n})` : ""}`);
  const byDevice = new Map<string, Alert[]>();
  for (const one of alerts)
    if (one.type !== "send_lost" && one.type !== "open_stuck")
      byDevice.set(one.device, [...(byDevice.get(one.device) ?? []), one]);
  for (const [device, some] of byDevice) {
    const where = device === "server" ? "the server itself" : device;
    const worst = (one: Alert): number =>
      one.type === "slow_average" ? one.worstMs : "ms" in one ? one.ms : 0;
    const kinds = new Map<string, number>();
    for (const one of some) kinds.set(one.kind, Math.max(kinds.get(one.kind) ?? 0, worst(one)));
    const top = [...kinds]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([kind, ms]) => `${kind} ${seconds(ms)}`)
      .join(", ");
    const opens = some.filter((one) => one.type === "open_slow");
    lines.push(
      `- ${where}: ${some.length} slow (${kinds.size} kinds; worst ${top}${kinds.size > 5 ? ", …" : ""})${opens.length > 0 ? `; ${opens.length} slow chat opens` : ""}.`,
    );
  }
  const hours = Math.max(1, Math.round(sinceMs / 3_600_000));
  return [
    `Slow-load report, last ${hours} h (${alerts.length} alerts; each is an \`alert\` line in the server log):`,
    ...lines,
  ].join("\n");
}

function countBy(texts: readonly string[]): Map<string, number> {
  const counted = new Map<string, number>();
  for (const text of texts) counted.set(text, (counted.get(text) ?? 0) + 1);
  return counted;
}

/** An alert in words. */
export function alertText(alert: Alert): string {
  const where = alert.device === "server" ? "on the server itself" : `on ${alert.device}`;
  const line = (() => {
    switch (alert.type) {
      case "slow_one":
        return `Slow: ${alert.kind} took ${seconds(alert.ms)} ${where}.`;
      case "slow_average":
        return `Slow on average: ${alert.kind} averaged ${seconds(alert.averageMs)} over its last ${alert.count} calls ${where} (worst ${seconds(alert.worstMs)}).`;
      case "send_slow":
        return `Send slow to show: a ${alert.kind} took ${seconds(alert.ms)} to appear ${where}.`;
      case "send_lost":
        return `Send never showed: a ${alert.kind} sent ${where} did not appear within its wait.`;
      case "open_slow":
        return `Slow chat open: ${seconds(alert.ms)} until live ${where}; the slowest step was ${alert.step} (${seconds(alert.stepMs)}).`;
      case "open_stuck":
        return `Chat open stuck: not live after ${seconds(alert.ms)} ${where}; the last step it reached was ${alert.reached}.`;
    }
  })();
  return line;
}
