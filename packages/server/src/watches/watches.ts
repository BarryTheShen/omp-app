import {
  FolderPath,
  firstLetters,
  WATCH_BAD_TOLD,
  WATCH_EVERY_MIN,
  Watch,
  type WatchCommand,
  type WorkThreadId,
} from "@omp-app/contracts";
import { z } from "zod";
import type { Logger } from "../logging/logger";
import { readKeptList, writeKept } from "../modules/A1/fs";
import { readEta } from "../threads/etas";
import { WorkThreadRefused } from "../threads/store";
import { programOf, type RunEnd, type Runs } from "./runs";
import { everyWords, overWords, troubledWords } from "./words";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** How often the watches are looked at. */
export const WATCHES_TICK_MS = 15 * SECOND;
/** The pause before a program that is kept starts again; doubled with each end with an error in a row. */
const PAUSE_MS = 10 * SECOND;
const PAUSE_MAX_MS = 10 * MINUTE;
/** A run this long was a good one, however it ended. */
const LONG_RUN_MS = 10 * MINUTE;
/** How long one that is over stays in the list. */
const SHOWN_MS = 3 * 24 * 60 * MINUTE;
const WATCHES_MAX = 100;
const COMMAND_SHOWN_MAX = 500;

/** A watch as the server keeps it: what the apps read, and what starting it takes. */
export const KeptWatch = Watch.extend({
  argv: z.array(z.string()).min(1),
  folder: FolderPath,
  path: z.string(),
  addedAt: z.number(),
});
export type KeptWatch = z.infer<typeof KeptWatch>;

/** What `omp-app watch` asks that cannot be, in words for whoever asked. */
export class WatchRefused extends Error {}

export interface WatchesDeps {
  /** The list on the disk. */
  readonly file: string;
  readonly runs: Runs;
  readonly now?: () => number;
  /** Says in a watch's thread how it stands, and to that thread's chat; `call`: once, however often it is asked. */
  readonly tell: (thread: WorkThreadId, text: string, call: string) => Promise<void>;
  readonly changed: () => void;
  readonly logger?: Logger;
}

/** An argument as one word of a shell line. */
const shellWord = (text: string): string =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

const pauseAfter = (bad: number): number =>
  Math.min(PAUSE_MAX_MS, PAUSE_MS * 2 ** Math.max(0, bad - 1));

/** `30s`, `10m`, `6h`, `2d` in milliseconds. */
function readEvery(written: string): number {
  const [, count, unit] = /^(\d+)\s*([smhd])$/.exec(written.trim()) ?? [];
  const units = { s: SECOND, m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE };
  const every = Number(count) * (units[unit as keyof typeof units] ?? Number.NaN);
  if (Number.isNaN(every))
    throw new WatchRefused("--every requires a value such as 30s, 10m, 6h or 2d.");
  if (every < WATCH_EVERY_MIN) throw new WatchRefused("--every requires at least ten seconds.");
  return every;
}

function readUntil(written: string, now: number): number | null {
  try {
    return readEta(written, now);
  } catch (error) {
    if (!(error instanceof WorkThreadRefused)) throw error;
    throw new WatchRefused(error.message.replace(/^eta:/, "--until:"));
  }
}

/**
 * The watches of this server. What becomes of one as its program ends:
 *
 * | | ends well | ends with an error |
 * |---|---|---|
 * | plain | over, told | over, told |
 * | `every` | over, told: it found what it looked for | runs again after `every` |
 * | `keep` | starts again after a pause | the same; the fifth in a row is told once |
 * | both | runs again after `every` | the same; the fifth in a row is told once |
 *
 * One whose program something else had stop, or that went with the computer, is started again. Everything happens one
 * after the other, and is on the disk before it is done: a server that ends in the middle goes on where it was.
 */
export class Watches {
  readonly #deps: WatchesDeps;
  readonly #now: () => number;
  #watches: readonly KeptWatch[] = [];
  #last: Promise<unknown> = Promise.resolve();
  #ticker: ReturnType<typeof setInterval> | undefined;

  constructor(deps: WatchesDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  async start(): Promise<void> {
    await this.#serial(async () => {
      const { entries, damaged } = await readKeptList(
        this.#deps.file,
        "watches",
        (each) => KeptWatch.safeParse(each).data,
      );
      if (damaged) this.#deps.logger?.warn("watches.damaged", { path: this.#deps.file });
      this.#watches = entries;
    });
    this.#ticker = setInterval(() => void this.look(), WATCHES_TICK_MS);
    void this.look();
  }

  async close(): Promise<void> {
    clearInterval(this.#ticker);
    await this.#serial(() => this.#deps.runs.close());
  }

  /** The watches as the apps read them, in the order they were added. */
  list(): readonly Watch[] {
    return this.#watches.map((watch) => Watch.parse(watch));
  }

  /** Looks at each: what ended since the last look, what starts now, and what is over. */
  look(): Promise<void> {
    return this.#serial(async () => {
      if (this.#watches.length === 0) return;
      const runs = this.#watches.some(({ running }) => running)
        ? await this.#deps.runs.running()
        : new Set<string>();
      for (const watch of this.#watches)
        await this.#lookAt(watch, runs.has(watch.name)).catch((error: unknown) =>
          this.#deps.logger?.warn("watches.look_failed", {
            watch: watch.name,
            error: String(error),
          }),
        );
    }).catch((error: unknown) => {
      this.#deps.logger?.warn("watches.look_failed", { error: String(error) });
    });
  }

  /** Adds a watch and starts it. The same one again changes nothing but how long it goes on. */
  add(given: Extract<WatchCommand, { action: "add" }>): Promise<{ watch: Watch; new: boolean }> {
    return this.#serial(async () => {
      const { name, about, argv, folder, path, keep } = given;
      const now = this.#now();
      const said = {
        about,
        argv,
        folder,
        keep,
        thread: given.thread ?? null,
        every: given.every === undefined ? null : readEvery(given.every),
      };
      const until = given.until === undefined ? null : readUntil(given.until, now);
      const before = this.#watches.find((watch) => watch.name === name);
      if (before !== undefined && before.over === null && !given.replace) {
        const { argv, ...rest } = said;
        const same =
          Object.entries(rest).every(([key, value]) => before[key as keyof KeptWatch] === value) &&
          argv.join("\0") === before.argv.join("\0");
        if (!same)
          throw new WatchRefused(
            `A watch "${name}" already exists (${before.about}). Use another name, or add --replace.`,
          );
        const changed = { ...before, until };
        await this.#put(changed);
        return { watch: Watch.parse(changed), new: false };
      }
      if (programOf(argv, path, folder) === null)
        throw new WatchRefused(`There is no program "${argv[0]}" here.`);
      if (before === undefined && this.#watches.length >= WATCHES_MAX)
        throw new WatchRefused(
          `There are already ${WATCHES_MAX} watches, which is the maximum. Stop one first.`,
        );
      if (before?.running === true) await this.#halt(name);
      const line = argv.map(shellWord).join(" ");
      const watch: KeptWatch = {
        ...said,
        argv: [...argv],
        name,
        path,
        until,
        command:
          line.length <= COMMAND_SHOWN_MAX ? line : `${firstLetters(line, COMMAND_SHOWN_MAX - 1)}…`,
        running: false,
        startedAt: null,
        next: now,
        bad: 0,
        over: null,
        addedAt: now,
      };
      await this.#put(watch);
      await this.#run(watch);
      return { watch: Watch.parse(this.#watches.find((each) => each.name === name)), new: true };
    });
  }

  /** Stops a watch and takes it off the list; `heard`: its thread is told, as nobody there did it. */
  stop(name: string, heard: boolean): Promise<void> {
    return this.#serial(async () => {
      const watch = this.#watches.find((each) => each.name === name);
      if (watch === undefined) throw new WatchRefused(`There is no watch "${name}".`);
      if (watch.running) await this.#halt(name);
      await this.#drop(name);
      if (heard && watch.over === null)
        await this.#tell(watch, "over", overWords(watch, "stopped"));
    });
  }

  /** Stops its program for whoever asked, who hears why it goes on when it does. */
  async #halt(name: string): Promise<void> {
    await this.#deps.runs.stop(name).catch((error: unknown) => {
      throw new WatchRefused(error instanceof Error ? error.message : String(error));
    });
  }

  async #lookAt(watch: KeptWatch, runs: boolean): Promise<void> {
    const now = this.#now();
    if (watch.over !== null) {
      if (now - watch.over.at >= SHOWN_MS) await this.#drop(watch.name);
      return;
    }
    if (watch.until !== null && now >= watch.until) {
      if (watch.running) await this.#deps.runs.stop(watch.name);
      return this.#end(watch, { at: now, how: "time" });
    }
    if (!watch.running) {
      // Further off than it was ever set: the clock was put back since.
      const far = watch.every ?? PAUSE_MAX_MS;
      if (watch.next === null || now >= watch.next || watch.next - now > far)
        await this.#run(watch);
      return;
    }
    if (runs) return this.#deps.runs.trim(watch.name);
    const end = await this.#deps.runs.ended(watch.name);
    return end === null || end.asked ? this.#run(watch) : this.#ended(watch, end);
  }

  /** Starts its program: on the disk first, so that a server that ends just then looks for it. */
  async #run(watch: KeptWatch): Promise<void> {
    const at = this.#now();
    const started = { ...watch, running: true, startedAt: at, next: null };
    await this.#put(started);
    await this.#deps.runs.start(started).catch(async (error: unknown) => {
      // A busy systemd answers too late, and starts it all the same: taken for ended, nothing could stop it any more.
      const up = await this.#deps.runs.running().catch(() => null);
      if (up?.has(watch.name)) return;
      const how = `it did not start, ${error instanceof Error ? error.message : String(error)}`;
      return this.#ended(started, { at, well: false, how, itself: false, asked: false });
    });
  }

  /** What becomes of it as its program ended: the class's table. */
  async #ended(watch: KeptWatch, end: RunEnd): Promise<void> {
    const { every, keep } = watch;
    if (!keep && (every === null || end.well))
      return this.#end(watch, { at: end.at, how: end.well ? "well" : "badly" }, end.how);
    // One that looks until it finds something ends with an error each time it does not: only that it could not look counts.
    const counts = !end.well && (keep || !end.itself);
    const long = every === null && end.at - (watch.startedAt ?? end.at) >= LONG_RUN_MS;
    const bad = counts ? (long ? 1 : watch.bad + 1) : 0;
    const next = end.at + (every ?? pauseAfter(bad));
    if (bad === (keep ? WATCH_BAD_TOLD : 1)) {
      const again = everyWords(every ?? PAUSE_MAX_MS);
      await this.#tell(watch, "troubled", troubledWords(watch, end.how, again));
    }
    await this.#put({ ...watch, running: false, next, bad });
  }

  /** It is over: told first, once, and then on the disk. */
  async #end(watch: KeptWatch, over: NonNullable<Watch["over"]>, how?: string): Promise<void> {
    await this.#tell(watch, "over", overWords(watch, over.how, how, over.at));
    await this.#deps.runs.trim(watch.name);
    await this.#put({ ...watch, running: false, next: null, over });
  }

  /** `what`: a run that ended in trouble may be the last one too, and both are said. */
  async #tell(watch: KeptWatch, what: "troubled" | "over", words: string): Promise<void> {
    if (watch.thread === null) return;
    const lines = (await this.#deps.runs.says(watch.name)).trimEnd();
    const said =
      lines === "" ? "" : `\n\nLast lines of output:\n\n\`\`\`\`text\n${lines}\n\`\`\`\``;
    const call = `watch:${watch.name}:${watch.addedAt}:${watch.startedAt ?? 0}:${what}`;
    await this.#deps.tell(watch.thread, `${words}${said}`, call).catch((error: unknown) => {
      this.#deps.logger?.warn("watches.not_told", { watch: watch.name, error: String(error) });
    });
  }

  async #put(watch: KeptWatch): Promise<void> {
    const at = this.#watches.findIndex(({ name }) => name === watch.name);
    await this.#save(at === -1 ? [...this.#watches, watch] : this.#watches.with(at, watch));
  }

  async #drop(name: string): Promise<void> {
    await this.#save(this.#watches.filter((watch) => watch.name !== name));
    await this.#deps.runs.forget(name);
  }

  async #save(watches: readonly KeptWatch[]): Promise<void> {
    await writeKept(this.#deps.file, { watches });
    this.#watches = watches;
    this.#deps.changed();
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#last.then(work, work);
    this.#last = done.catch(() => undefined);
    return done;
  }
}
