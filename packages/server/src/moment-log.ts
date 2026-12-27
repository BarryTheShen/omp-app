/**
 * The slow moments kept in `moments/` (`moments.ts`), read back for the person's own look at them: how many came in a
 * minute of use, by day and by version, whose they were, and what happened around each. A day's file is read again only
 * when it grew; what is kept of it is its lines in brief, never the recordings.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  MomentBlame,
  MomentBlames,
  MomentsPart,
  MomentsRecentArgs,
  MomentsSummary,
  MomentsSummaryArgs,
  MomentTold,
} from "@omp-app/contracts";
import { amountOf, isLength, momentName } from "./moments";

/** Moments this close to each other are one to their person: a link that stalls holds up everything on it. */
const TOGETHER_MS = 10_000;
/** One goes on for at most this long: a bad half hour is not one moment. */
const LONGEST_MS = 60_000;
/** The kinds a summary names. */
const KINDS_SHOWN = 12;
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

/** What a summary needs of a line. */
export interface Brief {
  readonly at: number;
  readonly device: string;
  readonly app: string;
  readonly server: string | null;
  /** How long the app was used, for a `use` line. */
  readonly useMs?: number;
  /** What the person could notice, for a `moment` line. */
  readonly moment?: {
    readonly name: string;
    readonly unit: "ms" | "pt";
    readonly amount: number;
    /** How long it held them. */
    readonly ms: number;
    readonly blame: MomentBlame;
  };
}

type Line = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function parse(line: string): Line | null {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null ? (value as Line) : null;
  } catch {
    // A line cut short by a power loss.
    return null;
  }
}

/** Whether a line is a moment its person could notice. */
const isNoticed = (line: Line): boolean => line.ev === "moment" && line.noticed === true;

function whatOf(line: Line): { name: string; unit: "ms" | "pt"; amount: number } {
  const event = line as unknown as Parameters<typeof momentName>[0];
  return {
    // One kind whatever its details: "message box (chat, keyboard opening at 33) moved" is the message box that moved.
    name: momentName(event).replace(/ \((?!left\))[^()]*\)/g, ""),
    unit: isLength(event) ? "pt" : "ms",
    amount: amountOf(event),
  };
}

/** A line in brief; null for one that says nothing here. */
export function briefOf(line: Line): Brief | null {
  const at = Date.parse(text(line.t));
  if (!Number.isFinite(at)) return null;
  const who = {
    at,
    device: text(line.device),
    app: text(line.app),
    server: typeof line.server === "string" ? line.server : null,
  };
  if (line.ev === "use") return { ...who, useMs: Number(line.ms) || 0 };
  if (!isNoticed(line)) return null;
  const what = whatOf(line);
  return {
    ...who,
    moment: {
      ...what,
      ms: what.unit === "ms" ? what.amount : 0,
      blame: line.blame as MomentBlame,
    },
  };
}

const noBlames = (): MomentBlames => ({
  network: 0,
  server: 0,
  design: 0,
  app: 0,
  unexplained: 0,
});

interface Used {
  useMs: number;
  moments: number;
  blames: MomentBlames;
}
const unused = (): Used => ({ useMs: 0, moments: 0, blames: noBlames() });

/** Whether a line belongs to a day or a version. */
const isOf = (
  line: { readonly at: number; readonly app: string },
  part: MomentsPart,
  dayOf: (at: number) => string,
): boolean => ("day" in part ? dayOf(line.at) === part.day : line.app === part.app);

/** The lines of some days as a summary of one device's app, its kinds those of a day or a version (the last day's). */
export function summarize(
  lines: readonly Brief[],
  asked: string | undefined,
  dayOf: (at: number) => string,
  part?: MomentsPart,
): MomentsSummary {
  const used = new Map<string, number>();
  for (const line of lines) used.set(line.device, (used.get(line.device) ?? 0) + (line.useMs ?? 0));
  const devices = [...used]
    .map(([device, useMs]) => ({ device, useMs }))
    .sort((a, b) => b.useMs - a.useMs);
  const device = devices.find((each) => each.device === asked)?.device ?? devices[0]?.device;
  if (device === undefined)
    return { devices, device: null, days: [], versions: [], of: null, kinds: [] };

  const own = lines.filter((line) => line.device === device).sort((a, b) => a.at - b.at);
  const of = part ?? { day: dayOf(own.at(-1)?.at ?? 0) };
  const days = new Map<string, Used>();
  const versions = new Map<string, Used & { server: string | null; from: number }>();
  const kinds = new Map<string, { unit: "ms" | "pt"; amounts: number[]; blames: MomentBlames }>();
  /** Where a line counts: its day and its version. */
  const places = (line: Brief): Used[] => {
    const name = dayOf(line.at);
    const day = days.get(name) ?? unused();
    days.set(name, day);
    const version = versions.get(line.app) ?? { ...unused(), server: line.server, from: line.at };
    versions.set(line.app, version);
    return [day, version];
  };
  /** The moments that are one to their person, whose the longest of them was. */
  let together: { from: number; until: number; ms: number; blame: MomentBlame; at: Used[] } | null =
    null;
  const count = (): void => {
    for (const place of together?.at ?? []) {
      place.moments += 1;
      place.blames[together?.blame ?? "unexplained"] += 1;
    }
    together = null;
  };
  for (const line of own) {
    const at = places(line);
    if (line.useMs !== undefined) for (const place of at) place.useMs += line.useMs;
    const { moment } = line;
    if (moment === undefined) continue;
    if (isOf(line, of, dayOf)) {
      const kind = kinds.get(moment.name) ?? { unit: moment.unit, amounts: [], blames: noBlames() };
      kinds.set(moment.name, kind);
      kind.amounts.push(moment.amount);
      kind.blames[moment.blame] += 1;
    }
    if (
      together !== null &&
      (line.at > together.until + TOGETHER_MS || line.at > together.from + LONGEST_MS)
    )
      count();
    together ??= { from: line.at, until: line.at, ms: -1, blame: moment.blame, at };
    together.until = Math.max(together.until, line.at + moment.ms);
    if (moment.ms > together.ms) {
      together.ms = moment.ms;
      together.blame = moment.blame;
    }
  }
  count();
  return {
    devices,
    device,
    days: [...days].map(([day, each]) => ({ day, ...each })),
    versions: [...versions].map(([app, each]) => ({ app, ...each })),
    of,
    kinds: [...kinds]
      .map(([name, { unit, amounts, blames }]) => {
        const sorted = amounts.sort((a, b) => a - b);
        return {
          name,
          count: sorted.length,
          unit,
          typical: sorted[(sorted.length - 1) >> 1] ?? 0,
          worst: sorted.at(-1) ?? 0,
          blames,
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, KINDS_SHOWN),
  };
}

/** The day an instant is on, in a time zone; in the server's own for none, or for one it does not know. */
export function dayIn(timeZone: string | undefined): (at: number) => string {
  const parts = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  let format: Intl.DateTimeFormat;
  try {
    // Canada's English writes a day as ISO does.
    format = new Intl.DateTimeFormat("en-CA", { ...parts, timeZone });
  } catch {
    format = new Intl.DateTimeFormat("en-CA", parts);
  }
  return (at) => format.format(at);
}

export class MomentLog {
  readonly #dir: string;
  readonly #now: () => number;
  /** Each day's file in brief, as of its size when it was read. */
  readonly #days = new Map<string, { size: number; lines: readonly Brief[] }>();

  constructor(options: { readonly dir: string; readonly now?: () => number }) {
    this.#dir = options.dir;
    this.#now = options.now ?? Date.now;
  }

  /** The days' files, oldest first. */
  async #files(): Promise<string[]> {
    const names = await readdir(this.#dir).catch(() => []);
    return names.filter((name) => DAY_FILE.test(name)).sort();
  }

  async #brief(name: string): Promise<readonly Brief[]> {
    const path = join(this.#dir, name);
    const size = (await stat(path).catch(() => null))?.size ?? 0;
    const kept = this.#days.get(name);
    if (kept?.size === size) return kept.lines;
    const lines = (await readFile(path, "utf8").catch(() => "")).split("\n").flatMap((line) => {
      const parsed = parse(line);
      return (parsed === null ? null : briefOf(parsed)) ?? [];
    });
    this.#days.set(name, { size, lines });
    return lines;
  }

  async summary({ device, days, timeZone, of }: MomentsSummaryArgs): Promise<MomentsSummary> {
    const dayOf = dayIn(timeZone);
    const first = dayOf(this.#now() - (days - 1) * 86_400_000);
    // The files are named by UTC's day: the person's first day may begin in the file before.
    const from = new Date(this.#now() - days * 86_400_000).toISOString().slice(0, 10);
    const lines: Brief[] = [];
    for (const name of await this.#files())
      if (name.slice(0, 10) >= from)
        for (const line of await this.#brief(name)) if (dayOf(line.at) >= first) lines.push(line);
    return summarize(lines, device, dayOf, of);
  }

  async recent({ device, name, of, timeZone, limit }: MomentsRecentArgs): Promise<MomentTold[]> {
    const dayOf = dayIn(timeZone);
    const found: MomentTold[] = [];
    for (const file of (await this.#files()).reverse()) {
      const lines = (await readFile(join(this.#dir, file), "utf8").catch(() => "")).split("\n");
      for (const line of lines.reverse()) {
        const told = parse(line);
        if (told === null || !isNoticed(told) || told.device !== device) continue;
        const what = whatOf(told);
        if (name !== undefined && what.name !== name) continue;
        const when = { at: Date.parse(text(told.t)), app: text(told.app) };
        if (of !== undefined && !isOf(when, of, dayOf)) continue;
        found.push({
          ...when,
          ...what,
          ...(typeof told.screen === "string" ? { screen: told.screen } : {}),
          ...(typeof told.chat === "string" ? { chat: told.chat } : {}),
          blame: told.blame as MomentBlame,
          why: text(told.why),
          ...(typeof told.path === "string" ? { path: told.path } : {}),
          steps: (told.steps ?? []) as MomentTold["steps"],
        });
        if (found.length === limit) return found;
      }
    }
    return found;
  }
}
