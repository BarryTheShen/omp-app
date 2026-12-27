/**
 * The moments a person could notice in their apps, as the apps tell them (`A0.app.reportEvents`): a wait they saw, a hold,
 * a rough scroll, text that moved by itself, each with what the app did around it and whose it was (`verdict.ts`); and how
 * long they used each app, so a day of heavy use reads as such and not as a bad one (the owner, Dec 22: "alerts/min of
 * use because alerts will happen if im using it more"). One JSON object a line, a file a day, in the state folder's
 * `moments/` (never sent anywhere); files older than {@link KEEP_DAYS} days are removed at start. The hourly report is
 * made from them for apps that keep a recording; older ones are told as before (`alerts.ts`).
 *
 * Lines (`ev`), each with the device, its app's version and the server's:
 * - `moment`: `t` when it began, what it was (`type`, `name`, `ms`, `px`), the screen
 *   and chat, `noticed` (past its line, and someone there to see it), `blame`, `why`, `parts`, `path` (how the device
 *   reached this computer over Tailscale then: `direct`, `relay tok`, `peer relay`), and its `steps`.
 * - `use`: how long the app was used since its last report (`ms`).
 */
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type DeviceEvent, type EventsReport, pastLine } from "@omp-app/contracts";
import { scrubText } from "./logging/scrub";
import { type Blame, type CallOf, noticed, type Verdict, verdictOf } from "./verdict";

const KEEP_DAYS = 60;

/** Who told it: its kind (`iphone`), which one (its paired key's start, or none), and its app's version. */
export interface Teller {
  readonly device: string;
  readonly id: string | null;
  readonly app?: string;
}

interface Told {
  readonly teller: Teller;
  readonly event: DeviceEvent;
  readonly verdict: Verdict;
}

/** What the server knows of the app's link itself, to tell whose a moment was. */
export interface LinkFacts {
  readonly answer: CallOf;
  /** How the device reached this computer at a time; undefined when that is not known. */
  readonly path: (at: number) => string | undefined;
}

export interface MomentsOptions {
  readonly dir: string;
  /** This server's version, on every line: a page names its own build by a file's name, which says nothing to a person. */
  readonly server?: string;
  readonly now?: () => number;
  /** Writes the lines (tests); the day's file by default. */
  readonly write?: (file: string, text: string) => Promise<void>;
}

const keyOf = (teller: Teller): string => `${teller.device}\n${teller.id ?? ""}`;

export class Moments {
  readonly #dir: string;
  readonly #server: string | undefined;
  readonly #now: () => number;
  readonly #write: (file: string, text: string) => Promise<void>;
  #writing: Promise<unknown>;
  /** The devices whose app keeps a recording: what they time besides (`reportTimes`) is no alarm of its own. */
  readonly #known = new Set<string>();
  #held: Told[] = [];
  /** Use since the last hourly report, by device. */
  #used = new Map<string, { teller: Teller; ms: number }>();

  constructor(options: MomentsOptions) {
    this.#dir = options.dir;
    this.#server = options.server;
    this.#now = options.now ?? Date.now;
    this.#write = options.write ?? ((file, text) => appendFile(file, text, { mode: 0o600 }));
    this.#writing =
      options.write === undefined ? this.#prepare().catch(() => undefined) : Promise.resolve();
  }

  async #prepare(): Promise<void> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const oldest = new Date(this.#now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    for (const name of await readdir(this.#dir))
      if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && name.slice(0, 10) < oldest)
        await rm(join(this.#dir, name), { force: true });
  }

  /** Whether this kind of device tells its moments with a recording. */
  knows(device: string): boolean {
    return this.#known.has(device);
  }

  /** A device's report: its moments, each with whose it was, and how long it was used. */
  add(report: EventsReport, id: string | null, link: LinkFacts): void {
    this.#known.add(report.device);
    const teller: Teller = {
      device: report.device,
      id,
      ...(report.app === undefined ? {} : { app: report.app }),
    };
    const lines: Record<string, unknown>[] = [];
    if (report.useMs !== undefined && report.useMs > 0) {
      const key = keyOf(teller);
      const used = this.#used.get(key);
      this.#used.set(key, { teller, ms: (used?.ms ?? 0) + report.useMs });
      lines.push({
        t: this.#time(undefined),
        ev: "use",
        ...teller,
        server: this.#server,
        ms: report.useMs,
      });
    }
    for (const event of report.events) {
      if (!pastLine(event)) continue;
      const path = link.path(event.at ?? this.#now());
      const found = verdictOf(event, link.answer);
      // The network's own: which way it went is the next thing asked.
      const verdict =
        found.blame !== "network" || path === undefined
          ? found
          : { ...found, why: `${found.why} (${path})` };
      const seen = noticed(event);
      if (seen) this.#held.push({ teller, event, verdict });
      const { steps, at, ...what } = event;
      lines.push({
        t: this.#time(at),
        ev: "moment",
        ...teller,
        server: this.#server,
        ...what,
        noticed: seen,
        ...verdict,
        path,
        steps,
      });
    }
    if (lines.length === 0) return;
    const file = join(this.#dir, `${new Date(this.#now()).toISOString().slice(0, 10)}.jsonl`);
    // A step names what was pressed by its label, which can hold words of the person's.
    const text = `${lines.map((line) => scrubText(JSON.stringify(line))).join("\n")}\n`;
    this.#writing = this.#writing.then(() => this.#write(file, text)).catch(() => undefined);
  }

  #time(at: number | undefined): string {
    return new Date(at ?? this.#now()).toISOString();
  }

  /** Resolves once every line told so far is written. */
  written(): Promise<unknown> {
    return this.#writing;
  }

  /** What each app's person could notice since the last time it was asked, a few lines each; then let go. */
  take(): string[] {
    const held = this.#held;
    const used = this.#used;
    this.#held = [];
    this.#used = new Map();
    const tellers = new Map<string, Teller>();
    for (const { teller } of used.values()) tellers.set(keyOf(teller), teller);
    for (const { teller } of held) tellers.set(keyOf(teller), teller);
    return [...tellers].flatMap(([key, teller]) => {
      const some = held.filter((one) => keyOf(one.teller) === key);
      // An app used with nothing to tell of it is how it should be: no line.
      return some.length === 0 ? [] : [tellerText(teller, some, used.get(key)?.ms ?? 0)];
    });
  }
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms < 9_950 ? 1 : 0)} s`;

/** What a moment was, in the words the report counts it by. */
export function momentName(event: DeviceEvent): string {
  switch (event.type) {
    case "wait":
      return event.name ?? "a wait";
    case "jump":
      return `${event.name ?? "something"} moved`;
    case "misfit":
      return event.name ?? "something does not fit";
    case "hitch":
      return "held";
    case "freeze":
      return "frozen";
    case "scroll":
      return "rough scroll";
    case "typing":
      return "slow typing";
    case "rage-click":
      return "tapped again and again";
    case "dead-click":
      return "a click that did nothing";
    case "crash":
      return "ended unexpectedly";
  }
}

/** Whether how much of it there was is a length on the screen, not a time. */
export const isLength = (event: DeviceEvent): boolean =>
  event.type === "jump" || event.type === "misfit";

/** How much of it there was: how long, or how far. */
export const amountOf = (event: DeviceEvent): number =>
  isLength(event)
    ? (event.px ?? 0)
    : event.type === "scroll" || event.type === "typing"
      ? (event.worstMs ?? 0)
      : (event.ms ?? 0);
const sizeText = (kb: number): string =>
  kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(kb < 10_240 ? 1 : 0)} MB`;
const amountText = (event: DeviceEvent): string =>
  isLength(event)
    ? `${amountOf(event)} pt`
    : `${seconds(amountOf(event))}${event.kb === undefined ? "" : ` for ${sizeText(event.kb)}`}`;

function counted(blames: readonly Blame[]): string {
  const by = new Map<Blame, number>();
  for (const blame of blames) by.set(blame, (by.get(blame) ?? 0) + 1);
  const words: Record<Blame, string> = {
    network: "network",
    server: "server",
    design: "our design",
    app: "app",
    unexplained: "unexplained",
  };
  return [...by]
    .sort((a, b) => b[1] - a[1])
    .map(([blame, n]) => `${words[blame]} ${n}`)
    .join(", ");
}

/** One app's moments: how many a minute of use and whose, then each kind, the most frequent first, with its worst. */
function tellerText(teller: Teller, told: readonly Told[], useMs: number): string {
  const minutes = useMs / 60_000;
  const rate = minutes < 1 ? "" : `, ${(told.length / minutes).toFixed(1)} a minute`;
  const used = useMs === 0 ? "" : `${Math.max(1, Math.round(minutes))} min of use, `;
  const kinds = new Map<string, Told[]>();
  for (const one of told) {
    const name = momentName(one.event);
    kinds.set(name, [...(kinds.get(name) ?? []), one]);
  }
  const lines = [...kinds]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8)
    .map(([name, some]) => {
      const worst = some.reduce((a, b) => (amountOf(b.event) > amountOf(a.event) ? b : a));
      const chats = new Set(some.flatMap((one) => one.event.chat ?? []));
      const where = chats.size === 1 ? `, all in chat ${[...chats][0]}` : "";
      return `  - ${name} ×${some.length} (${counted(some.map((one) => one.verdict.blame))}${where}); worst ${amountText(worst.event)}: ${worst.verdict.why}`;
    });
  return [
    `- ${teller.device}${teller.app === undefined ? "" : ` (${teller.app})`}: ${used}${told.length} ${told.length === 1 ? "moment" : "moments"}${rate}. ${counted(told.map((one) => one.verdict.blame))}.`,
    ...lines,
  ].join("\n");
}

/** The hourly report of what people could notice (`Moments.take`); null when that is nothing. */
export function momentsReport(tellers: readonly string[]): string | null {
  if (tellers.length === 0) return null;
  return [
    "What you could notice in the apps, last 1 h (each is a line in `moments/` beside the server log, with its recording):",
    ...tellers,
  ].join("\n");
}
