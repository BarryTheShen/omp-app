/**
 * The slow-load and lost-send alarm (the owner, Dec 19: "if it doesn't load under how many seconds … average being very
 * high or 1 single event took way too long … it should be logged and sent to u", and "things that are sending … I send
 * smth but I don't see it popping up"). Every timed call (as a device saw it, or as the server handled it) and every
 * send a device watched come here; what crosses a line is an alert: written to the log each time, and told to the main
 * chat at most once per kind per hour (a lost send every time), with how many more came meanwhile.
 */

import type { DeviceEvent } from "@omp-app/contracts";
import { scrubText } from "./logging/scrub";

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
      /**
       * A chat open past the line until live, with its slowest step and how long that step took; `offlineMs`: how long
       * of it the device's link was down (0: up all along, or a device that does not tell).
       */
      readonly type: "open_slow";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
      readonly step: string;
      readonly stepMs: number;
      readonly offlineMs: number;
    }
  | {
      /** A chat open not live within the page's wait, with the last step it reached and how long the link was down. */
      readonly type: "open_stuck";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
      readonly reached: string;
      readonly offlineMs: number;
    }
  | {
      /**
       * A device lost its link to the server and got it back (the owner, Dec 19: "probes for constant connection
       * drops"). `kind` is why: `no-answer` (nothing came over it and a check got no answer), `closed` (the network or
       * the server closed it), `away` (the device was asleep or the page hidden; `ms` is then how long it took to be
       * back once it returned). `ms`: how long it was down; `quietMs`: how long nothing had come before it was given up.
       */
      readonly type: "link_drop";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
      readonly quietMs?: number;
      readonly closeCode?: number;
    }
  | {
      /** The device's window or page could not draw or take input for `ms`; `kind` is what it was doing most. */
      readonly type: "hitch";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
      /** What was going on meanwhile, as `scroll ×12, chat-update ×3`; "" for nothing the device saw. */
      readonly doing: string;
    }
  | {
      /**
       * Held for 2 s or more; `where` says where it was stuck (`at` the window thread's frames, the script, the step) or,
       * with none, what was going on (`during …`); "" for neither.
       */
      readonly type: "freeze";
      readonly kind: "freeze";
      readonly device: string;
      readonly ms: number;
      readonly where: string;
    }
  | {
      /** A scroll whose frames came unevenly: its longest gap, and how many of its frames came over 33 ms apart. */
      readonly type: "scroll_rough";
      readonly kind: "scroll";
      readonly device: string;
      readonly worstMs: number;
      readonly frames: number;
      readonly slowFrames: number;
    }
  | {
      /** Something the person saw waiting (`kind`: what, as the app names it) longer than the line, or left waiting. */
      readonly type: "wait_slow";
      readonly kind: string;
      readonly device: string;
      readonly ms: number;
    }
  | {
      /** Typing that showed late: the longest and mean time from a key to the frame that showed it. */
      readonly type: "typing_slow";
      readonly kind: "typing";
      readonly device: string;
      readonly worstMs: number;
      readonly meanMs: number;
      readonly keys: number;
    }
  | {
      /** The same spot clicked or tapped again and again (`kind`: the control), or a click that changed nothing. */
      readonly type: "rage_click" | "dead_click";
      readonly kind: string;
      readonly device: string;
    }
  | {
      /** The app ended unexpectedly, or a page threw (`kind`: the first line of what it said). */
      readonly type: "crash" | "page_error";
      readonly kind: string;
      readonly device: string;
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
  /** A window held this long is a lag spike; this long, a freeze. */
  readonly hitchMs: number;
  readonly freezeMs: number;
  /** A scroll with a gap between frames longer than this, or more than this share of its gaps over 33 ms, is rough. */
  readonly scrollGapMs: number;
  readonly scrollSlowShare: number;
  /** Typing whose slowest key took longer than this to show is slow. */
  readonly typingMs: number;
  /** A visible wait longer than this (the owner's "under a second") is an alert. */
  readonly waitMs: number;
}

export const ALERT_LIMITS: AlertLimits = {
  oneMs: 5_000,
  averageMs: 2_000,
  leastCount: 5,
  windowMs: 10 * 60_000,
  sendMs: 10_000,
  openMs: 10_000,
  hitchMs: 200,
  freezeMs: 2_000,
  scrollGapMs: 100,
  scrollSlowShare: 0.25,
  typingMs: 150,
  waitMs: 1_000,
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
  "A0.app.reportEvents",
  // The link checks a device makes while its link is in doubt, and its own reports: they wait on the link they test.
  "A0.app.health",
  "A0.app.reportClientTrace",
]);

/**
 * One chat open a device timed, slow or not: when its rows were on screen (`drawnMs`) and when it was live (`liveMs`),
 * from the open's start, and whether the device showed a copy it kept before the server's answer (`kept`).
 */
export interface OpenTime {
  readonly drawnMs?: number;
  readonly liveMs?: number;
  readonly kept: boolean;
}

export interface AlertWatchOptions {
  readonly limits?: AlertLimits;
  readonly now?: () => number;
  /** Every alert, for the log and the hourly report. */
  readonly logged: (alert: Alert) => void;
  /** Every chat open a device timed, for the report's open times. */
  readonly timed?: (device: string, open: OpenTime) => void;
}

export class AlertWatch {
  readonly #limits: AlertLimits;
  readonly #now: () => number;
  readonly #logged: (alert: Alert) => void;
  readonly #timed: ((device: string, open: OpenTime) => void) | undefined;
  /** Recent calls per device and kind, for averages. */
  readonly #recent = new Map<string, { at: number; n: number; totalMs: number; maxMs: number }[]>();

  constructor(options: AlertWatchOptions) {
    this.#limits = options.limits ?? ALERT_LIMITS;
    this.#now = options.now ?? Date.now;
    this.#logged = options.logged;
    this.#timed = options.timed;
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

  /**
   * What `device` saw of its own smoothness (`A0.app.reportEvents`, or the desktop app's probe lines, `probeEvents`):
   * lag spikes, freezes, scrolls, typing, rage and dead clicks, crashes.
   */
  events(device: string, events: readonly DeviceEvent[]): void {
    const limits = this.#limits;
    for (const event of events) {
      const ms = Math.round(event.ms ?? 0);
      switch (event.type) {
        case "hitch":
        case "freeze": {
          if (event.type === "freeze" || ms >= limits.freezeMs) {
            const stuck = Array.isArray(event.where)
              ? event.where.slice(0, 4).join(" < ")
              : (event.where ?? "");
            const doing = doingText(event.doing);
            const where = stuck !== "" ? `at ${stuck}` : doing !== "" ? `during ${doing}` : "";
            this.#alert({ type: "freeze", kind: "freeze", device, ms, where });
          } else if (ms >= limits.hitchMs)
            this.#alert({
              type: "hitch",
              kind: mostDone(event.doing),
              device,
              ms,
              doing: doingText(event.doing),
            });
          break;
        }
        case "scroll": {
          const frames = event.frames ?? 0;
          const worstMs = Math.round(event.worstMs ?? 0);
          const slowFrames = event.slowFrames ?? 0;
          if (
            frames > 0 &&
            (worstMs > limits.scrollGapMs || slowFrames / frames > limits.scrollSlowShare)
          )
            this.#alert({
              type: "scroll_rough",
              kind: "scroll",
              device,
              worstMs,
              frames,
              slowFrames,
            });
          break;
        }
        case "typing": {
          const worstMs = Math.round(event.worstMs ?? 0);
          if (worstMs > limits.typingMs)
            this.#alert({
              type: "typing_slow",
              kind: "typing",
              device,
              worstMs,
              meanMs: Math.round(event.meanMs ?? 0),
              keys: event.keys ?? 0,
            });
          break;
        }
        case "rage-click":
        case "dead-click":
          this.#alert({
            type: event.type === "rage-click" ? "rage_click" : "dead_click",
            kind: event.name || "an unnamed spot",
            device,
          });
          break;
        case "crash":
          this.#alert({ type: "crash", kind: event.name || "ended unexpectedly", device });
          break;
        case "wait":
          if (ms > limits.waitMs)
            this.#alert({ type: "wait_slow", kind: event.name || "something", device, ms });
          break;
      }
    }
  }

  /** A page's or app's error report (`reportClientError`): a crash when the app says it ended unexpectedly. */
  clientError(device: string, message: string): void {
    // Scrubbed before it is cut: the report goes into a chat, and so to its model's provider.
    const first = scrubText(message.split("\n")[0]?.slice(0, 4_000) ?? "").slice(0, 160);
    this.#alert({
      type: /ended unexpectedly/i.test(first) ? "crash" : "page_error",
      kind: first,
      device,
    });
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
    const offlineMs = Math.round(marks.offline_ms ?? 0);
    if (stuck) {
      const reached = steps.at(-1)?.[0].replace(/_ms$/, "") ?? "nothing";
      this.#alert({
        type: "open_stuck",
        kind: "chat open",
        device,
        ms: Math.round(marks.waited_ms ?? 0),
        reached,
        offlineMs,
      });
      return;
    }
    const live = marks.live_ms === undefined ? undefined : marks.live_ms - waited;
    this.#timed?.(device, {
      ...(marks.drawn_ms === undefined ? {} : { drawnMs: Math.max(0, marks.drawn_ms - waited) }),
      ...(live === undefined ? {} : { liveMs: live }),
      kept: marks.kept_window_ms !== undefined,
    });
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
      offlineMs,
    });
  }

  /**
   * A link a device lost and got back (its `link` trace, sent once the new link is up): why (`no-answer`, `closed`,
   * `away`, …), how long it was down (`outage_ms`; after being away, `to_welcome_ms`, the time to be back once it
   * returned, as the away time itself is no drop), how long nothing had come before (`quiet_ms`), the close code.
   */
  linked(device: string, cause: string, marks: Readonly<Record<string, number>>): void {
    const ms = cause === "away" ? (marks.to_welcome_ms ?? 0) : (marks.outage_ms ?? 0);
    this.#alert({
      type: "link_drop",
      kind: cause,
      device,
      ms: Math.round(ms),
      ...(marks.quiet_ms === undefined || cause === "away"
        ? {}
        : { quietMs: Math.round(marks.quiet_ms) }),
      ...(marks.close_code === undefined ? {} : { closeCode: marks.close_code }),
    });
  }

  #alert(alert: Alert): void {
    // What was pressed is named by its label, which can hold words of the person's.
    this.#logged({ ...alert, kind: scrubText(alert.kind) } as Alert);
  }
}

/** The kind done most in `doing` (`scroll`, `chat-update`, …), or `idle` when the device saw nothing going on. */
function mostDone(doing: Readonly<Record<string, number>> | undefined): string {
  const most = Object.entries(doing ?? {}).sort((a, b) => b[1] - a[1])[0];
  return most === undefined ? "idle" : most[0];
}

/** `doing` in words, most first: `scroll ×12, chat-update ×3`. */
function doingText(doing: Readonly<Record<string, number>> | undefined): string {
  return Object.entries(doing ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(([kind, n]) => `${kind} ×${n}`)
    .join(", ");
}

/**
 * The desktop app's probe lines that are events (`[omp.probe] stall {…}` and the like), as `DeviceEvent`s. A freeze is
 * told once: its line again at 10 s (`again`) and the stall when it ended (`told`) are left out.
 */
export function probeEvents(log: string): DeviceEvent[] {
  const events: DeviceEvent[] = [];
  for (const match of log.matchAll(
    /\[omp\.probe\] (stall|freeze|scroll|typing|rage-click|dead-click|crash) (\{.*\})$/gm,
  )) {
    let fields: Record<string, unknown>;
    try {
      fields = JSON.parse(match[2] ?? "{}") as Record<string, unknown>;
    } catch {
      continue;
    }
    if (fields.again === true || fields.told === true) continue;
    const kind = match[1] === "stall" ? "hitch" : (match[1] as DeviceEvent["type"]);
    events.push({ ...(fields as DeviceEvent), type: kind });
  }
  return events;
}

/**
 * The desktop app's probe lines for a lost link and a chat open (`[omp.probe] link {…}`, `chat-open {…}`,
 * `chat-open-stuck {…}`): what the pages send as `link` and `chat-open` traces, with the same fields, so the alarm
 * reads them alike. Numbers only; a link's `cause` is its own.
 */
export function probeTraces(log: string): {
  readonly links: readonly { readonly cause: string; readonly marks: Record<string, number> }[];
  readonly opens: readonly { readonly marks: Record<string, number>; readonly stuck: boolean }[];
} {
  const links: { cause: string; marks: Record<string, number> }[] = [];
  const opens: { marks: Record<string, number>; stuck: boolean }[] = [];
  for (const match of log.matchAll(/\[omp\.probe\] (link|chat-open|chat-open-stuck) (\{.*\})$/gm)) {
    let fields: Record<string, unknown>;
    try {
      fields = JSON.parse(match[2] ?? "{}") as Record<string, unknown>;
    } catch {
      continue;
    }
    const marks: Record<string, number> = {};
    for (const [name, value] of Object.entries(fields))
      if (typeof value === "number" && Number.isFinite(value)) marks[name] = value;
    if (match[1] === "link") {
      if (typeof fields.cause === "string") links.push({ cause: fields.cause, marks });
    } else opens.push({ marks, stuck: match[1] === "chat-open-stuck" });
  }
  return { links, opens };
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

/**
 * How often the main chat gets the report of what is new (the owner: "a report every 2hrs or smth for new information";
 * every hour since 2026-12-20: "u should make the 2 hr timer 1 hr").
 */
export const REPORT_EVERY_MS = 60 * 60_000;

/**
 * The alarm's report: every alert is kept (each is in the log already), and once every {@link REPORT_EVERY_MS} the alerts
 * since the last report go out as one text; none, no report. Alerts one at a time flooded the chat (Dec 19).
 */
export class AlertReport {
  #held: Alert[] = [];
  #opens = new Map<string, OpenTime[]>();

  add(alert: Alert): void {
    this.#held.push(alert);
  }

  /** A chat open a device timed: the report tells each device's open times, fast ones too. */
  opened(device: string, open: OpenTime): void {
    this.#opens.set(device, [...(this.#opens.get(device) ?? []), open]);
  }

  /** The report of the alerts and open times held, which are then let go; null when there are none. */
  take(sinceMs: number): string | null {
    const held = this.#held;
    const opens = this.#opens;
    this.#held = [];
    this.#opens = new Map();
    return held.length === 0 && opens.size === 0 ? null : reportText(held, sinceMs, opens);
  }
}

/** The value `share` of the way up `values` (0.5 the median), sorted or not. */
function quantile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
}

/** One device's open times in one line: how many, the median and 90th of on screen and live, how many from a kept copy. */
function openTimesText(opens: readonly OpenTime[]): string {
  const parts = [`${opens.length} ${opens.length === 1 ? "open" : "opens"}`];
  const spread = (values: readonly number[]): string =>
    `median ${seconds(quantile(values, 0.5))}, 90 % ${seconds(quantile(values, 0.9))}`;
  const drawn = opens.flatMap((one) => (one.drawnMs === undefined ? [] : [one.drawnMs]));
  if (drawn.length > 0) parts.push(`on screen ${spread(drawn)}`);
  const live = opens.flatMap((one) => (one.liveMs === undefined ? [] : [one.liveMs]));
  if (live.length > 0) parts.push(`live ${spread(live)}`);
  const kept = opens.filter((one) => one.kept).length;
  parts.push(`${kept} from a kept copy`);
  return parts.join("; ");
}

/** Alerts told one by one at the top: what was lost or broke. */
const ONE_BY_ONE = new Set<Alert["type"]>(["send_lost", "crash", "page_error"]);
/** Visible waits past the line, told as one line per device: what waited, how often, the median and the worst. */
const WAITS = new Set<Alert["type"]>(["wait_slow"]);
/** Alerts told as each device's chat opens and connection, one line each. */
const OPENS = new Set<Alert["type"]>(["open_slow", "open_stuck"]);
/** Alerts about how smooth a device was, told as one line per device. */
const SMOOTHNESS = new Set<Alert["type"]>([
  "hitch",
  "freeze",
  "scroll_rough",
  "typing_slow",
  "rage_click",
  "dead_click",
]);

/**
 * The alerts of a stretch in a few lines: lost sends, crashes and page errors first, then each device's connection
 * drops and slow or stuck chat opens, then slow calls by device, worst first, then each device's smoothness (lag spikes
 * and what was going on, freezes and where, rough scrolling, slow typing, rage and dead clicks).
 */
export function reportText(
  alerts: readonly Alert[],
  sinceMs: number,
  openTimes: ReadonlyMap<string, readonly OpenTime[]> = new Map(),
): string {
  const lines: string[] = [];
  for (const [device, some] of openTimes)
    lines.push(`- ${device} open times: ${openTimesText(some)}.`);
  const lost = alerts.filter((one) => ONE_BY_ONE.has(one.type));
  for (const [text, n] of countBy(lost.map(alertText)))
    lines.push(`- ${text}${n > 1 ? ` (×${n})` : ""}`);
  const links = groupByDevice(alerts.filter((one) => one.type === "link_drop"));
  for (const [device, some] of links) lines.push(`- ${device} connection: ${linkText(some)}.`);
  const opens = groupByDevice(alerts.filter((one) => OPENS.has(one.type)));
  for (const [device, some] of opens) lines.push(`- ${device} chat opens: ${opensText(some)}.`);
  const waits = groupByDevice(alerts.filter((one) => WAITS.has(one.type)));
  for (const [device, some] of waits) lines.push(`- ${device} waits: ${waitsText(some)}.`);
  const byDevice = new Map<string, Alert[]>();
  for (const one of alerts)
    if (
      !ONE_BY_ONE.has(one.type) &&
      !SMOOTHNESS.has(one.type) &&
      !OPENS.has(one.type) &&
      !WAITS.has(one.type) &&
      one.type !== "link_drop"
    )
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
    lines.push(
      `- ${where}: ${some.length} slow (${kinds.size} ${kinds.size === 1 ? "kind" : "kinds"}; worst ${top}${kinds.size > 5 ? ", …" : ""}).`,
    );
  }
  const smooth = new Map<string, Alert[]>();
  for (const one of alerts)
    if (SMOOTHNESS.has(one.type)) smooth.set(one.device, [...(smooth.get(one.device) ?? []), one]);
  for (const [device, some] of smooth) lines.push(`- ${device}: ${smoothnessText(some)}.`);
  const hours = Math.max(1, Math.round(sinceMs / 3_600_000));
  return [
    `Slow-load report, last ${hours} h (${alerts.length} alerts; each is an \`alert\` line in the server log):`,
    ...lines,
  ].join("\n");
}

/** One device's visible waits in one line, by what waited, the most waited first: how often, median, worst. */
function waitsText(alerts: readonly Alert[]): string {
  const byKind = new Map<string, number[]>();
  for (const one of alerts)
    if (one.type === "wait_slow") byKind.set(one.kind, [...(byKind.get(one.kind) ?? []), one.ms]);
  return [...byKind]
    .sort((a, b) => b[1].length - a[1].length || Math.max(...b[1]) - Math.max(...a[1]))
    .slice(0, 6)
    .map(([kind, all]) => {
      const sorted = [...all].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      return `${kind} ×${all.length} (median ${seconds(median)}, worst ${seconds(sorted.at(-1) ?? 0)})`;
    })
    .join("; ");
}

function groupByDevice(alerts: readonly Alert[]): Map<string, Alert[]> {
  const grouped = new Map<string, Alert[]>();
  for (const one of alerts) grouped.set(one.device, [...(grouped.get(one.device) ?? []), one]);
  return grouped;
}

/**
 * One device's lost links in one line: drops by cause (how long nothing came before a check gave up; the close codes),
 * the time down in all and the worst, then the returns from being away and how long the slowest took.
 */
function linkText(alerts: readonly Alert[]): string {
  const drops = alerts.flatMap((one) => (one.type === "link_drop" ? [one] : []));
  const parts: string[] = [];
  const lost = drops.filter((one) => one.kind !== "away");
  if (lost.length > 0) {
    const causes = [...countBy(lost.map((one) => one.kind))]
      .sort((a, b) => b[1] - a[1])
      .map(([cause, n]) => {
        const some = lost.filter((one) => one.kind === cause);
        const quiet = Math.max(0, ...some.map((one) => one.quietMs ?? 0));
        const codes = [
          ...new Set(some.flatMap((one) => (one.closeCode === undefined ? [] : [one.closeCode]))),
        ];
        const why =
          cause === "no-answer"
            ? quiet > 0
              ? `: nothing came for up to ${seconds(quiet)}, then no answer`
              : ""
            : codes.length > 0
              ? `: code ${codes.join(", ")}`
              : "";
        return `${cause} ×${n}${why}`;
      })
      .join("; ");
    const down = lost.reduce((sum, one) => sum + one.ms, 0);
    const worst = Math.max(...lost.map((one) => one.ms));
    parts.push(
      `${lost.length} ${lost.length === 1 ? "drop" : "drops"} (${causes}); down ${seconds(down)} in all, worst ${seconds(worst)}`,
    );
  }
  const back = drops.filter((one) => one.kind === "away");
  if (back.length > 0)
    parts.push(
      `${back.length} back from away (slowest ${seconds(Math.max(...back.map((one) => one.ms)))} to reconnect)`,
    );
  return parts.join("; ");
}

/**
 * One device's slow and stuck chat opens in one line: the worst, the steps they waited on, where stuck opens stopped,
 * and how many had the link down while they opened.
 */
function opensText(alerts: readonly Alert[]): string {
  const parts: string[] = [];
  const slow = alerts.flatMap((one) => (one.type === "open_slow" ? [one] : []));
  if (slow.length > 0) {
    const steps = [...countBy(slow.map((one) => one.step))]
      .sort((a, b) => b[1] - a[1])
      .map(([step, n]) => `${step} ×${n}`)
      .join(", ");
    parts.push(
      `${slow.length} slow (worst ${seconds(Math.max(...slow.map((one) => one.ms)))}; waited on ${steps})`,
    );
  }
  const stuck = alerts.flatMap((one) => (one.type === "open_stuck" ? [one] : []));
  if (stuck.length > 0) {
    const reached = [...countBy(stuck.map((one) => one.reached))]
      .sort((a, b) => b[1] - a[1])
      .map(([step, n]) => `${step} ×${n}`)
      .join(", ");
    parts.push(`${stuck.length} stuck (last step reached: ${reached})`);
  }
  const offline = alerts.filter(
    (one) => (one.type === "open_slow" || one.type === "open_stuck") && one.offlineMs > 0,
  );
  if (offline.length > 0) parts.push(`${offline.length} of them with the link down meanwhile`);
  return parts.join("; ");
}

/** One device's smoothness alerts in one line. */
function smoothnessText(alerts: readonly Alert[]): string {
  const parts: string[] = [];
  const hitches = alerts.flatMap((one) => (one.type === "hitch" ? [one] : []));
  if (hitches.length > 0) {
    const causes = [...countBy(hitches.map((one) => one.kind))]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([kind, n]) => `${kind} ×${n}`)
      .join(", ");
    const worst = Math.max(...hitches.map((one) => one.ms));
    parts.push(`${hitches.length} lag spikes (worst ${seconds(worst)}; during ${causes})`);
  }
  const freezes = alerts.flatMap((one) => (one.type === "freeze" ? [one] : []));
  if (freezes.length > 0) {
    const worst = freezes.reduce((a, b) => (b.ms > a.ms ? b : a));
    parts.push(
      `${freezes.length} freezes ≥ 2 s (worst ${seconds(worst.ms)}${worst.where === "" ? "" : `, ${worst.where}`})`,
    );
  }
  const scrolls = alerts.flatMap((one) => (one.type === "scroll_rough" ? [one] : []));
  if (scrolls.length > 0)
    parts.push(
      `${scrolls.length} rough scrolls (worst frame gap ${Math.max(...scrolls.map((one) => one.worstMs))} ms)`,
    );
  const typing = alerts.flatMap((one) => (one.type === "typing_slow" ? [one] : []));
  if (typing.length > 0)
    parts.push(
      `${typing.length} slow typing runs (worst key ${Math.max(...typing.map((one) => one.worstMs))} ms)`,
    );
  for (const type of ["rage_click", "dead_click"] as const) {
    const clicks = alerts.filter((one) => one.type === type);
    if (clicks.length === 0) continue;
    const named = [...countBy(clicks.map((one) => one.kind))]
      .slice(0, 3)
      .map(([kind, n]) => `${kind}${n > 1 ? ` ×${n}` : ""}`)
      .join(", ");
    parts.push(`${clicks.length} ${type === "rage_click" ? "rage" : "dead"} clicks (${named})`);
  }
  return parts.join("; ");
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
        return `Send never showed: a ${alert.kind.replace(/ (no connection|no answer|refused)$/, " ($1)")} sent ${where} did not appear within its wait.`;
      case "open_slow":
        return `Slow chat open: ${seconds(alert.ms)} until live ${where}; the slowest step was ${alert.step} (${seconds(alert.stepMs)})${alert.offlineMs > 0 ? `; the link was down ${seconds(alert.offlineMs)} of it` : ""}.`;
      case "open_stuck":
        return `Chat open stuck: not live after ${seconds(alert.ms)} ${where}; the last step it reached was ${alert.reached}${alert.offlineMs > 0 ? `; the link was down ${seconds(alert.offlineMs)} of it` : ""}.`;
      case "link_drop":
        return alert.kind === "away"
          ? `Back from away ${where}: ${seconds(alert.ms)} to reconnect.`
          : `Connection dropped ${where} (${alert.kind}${alert.quietMs === undefined ? "" : `, nothing came for ${seconds(alert.quietMs)}`}${alert.closeCode === undefined ? "" : `, code ${alert.closeCode}`}): down ${seconds(alert.ms)}.`;
      case "hitch":
        return `Lag spike: held ${seconds(alert.ms)} ${where}${alert.doing === "" ? "" : ` during ${alert.doing}`}.`;
      case "freeze":
        return `Freeze: held ${seconds(alert.ms)} ${where}${alert.where === "" ? "" : `, ${alert.where}`}.`;
      case "scroll_rough":
        return `Rough scroll ${where}: frames up to ${alert.worstMs} ms apart, ${alert.slowFrames} of ${alert.frames} over 33 ms.`;
      case "typing_slow":
        return `Slow typing ${where}: a key took up to ${alert.worstMs} ms to show (mean ${alert.meanMs} ms, ${alert.keys} keys).`;
      case "wait_slow":
        return `Waited ${seconds(alert.ms)} for ${alert.kind} ${where}.`;
      case "rage_click":
        return `Rage click ${where} on ${alert.kind}.`;
      case "dead_click":
        return `Dead click ${where} on ${alert.kind}: nothing changed.`;
      case "crash":
        return `Crash ${where}: ${alert.kind}`;
      case "page_error":
        return `Page error ${where}: ${alert.kind}`;
    }
  })();
  return line;
}
