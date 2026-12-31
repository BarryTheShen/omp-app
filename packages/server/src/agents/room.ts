import { statfs } from "node:fs/promises";

const GB = 1e9;
/** With less than this free no job begins, or than this share of a small disk. */
const TO_BEGIN = 10 * GB;
const TO_BEGIN_SHARE = 0.05;
/** How much an agent's folder and its chats may grow in one job; past it, the person says whether the job goes on. */
const JOB_ADDS = 10 * GB;
/** What a chat may keep in its folder for sockets: that lies in the computer's memory, a small place all chats need. */
const IN_MEMORY = 0.1 * GB;
/** How often a folder is measured while a job works: that looks at every file in it. */
const MEASURED_EVERY_MS = 5 * 60_000;
const MEASURED_WITHIN_MS = 60_000;

export interface Disk {
  readonly bytes: number;
  /** What a program of the person's may still take of it. */
  readonly free: number;
}

export interface DiskRoomDeps {
  /** The folder the agents' own are in. */
  readonly folder: string;
  readonly now: () => number;
  readonly disk?: (folder: string) => Promise<Disk>;
  /** The bytes of all that is in some folders; null when they cannot be told. */
  readonly measure?: (folders: readonly string[]) => Promise<number | null>;
}

/** A job at work, and where it writes. */
interface AtWork {
  readonly id: string;
  /** The agent's own folder, and omp's of its chats. */
  readonly folders: readonly string[];
  /** Its chat's folder for sockets, in memory; null: it has none. */
  readonly memory: string | null;
}

/** What a job's folders held when it began, or when the person had it go on, and when they were measured last. */
interface Measured {
  /** Null while they could not be measured. */
  readonly began: number | null;
  readonly at: number;
}

const gb = (bytes: number): string => `${(bytes / GB).toFixed(1).replace(/\.0$/, "")} GB`;

export async function diskOf(folder: string): Promise<Disk> {
  const { blocks, bavail, bsize } = await statfs(folder);
  return { bytes: blocks * bsize, free: bavail * bsize };
}

/** A program of its own counts, after everything else: a folder may hold a hundred thousand files. */
export async function bytesIn(folders: readonly string[]): Promise<number | null> {
  try {
    const counting = Bun.spawn(["nice", "-n", "19", "du", "-skxc", ...folders], {
      stdout: "pipe",
      stderr: "ignore",
      timeout: MEASURED_WITHIN_MS,
    });
    // A file that goes meanwhile, or a folder not made yet, makes it end with an error; the sum is there all the same.
    const said = /^(\d+)\s+total$/m.exec(await new Response(counting.stdout).text())?.[1];
    return said === undefined ? null : Number(said) * 1024;
  } catch {
    return null;
  }
}

/** Keeps the agents from filling the disk, which everything else on the computer needs too. */
export class DiskRoom {
  readonly #deps: Required<DiskRoomDeps>;
  /** By job. */
  #measured: ReadonlyMap<string, Measured> = new Map();

  constructor(deps: DiskRoomDeps) {
    this.#deps = { disk: diskOf, measure: bytesIn, ...deps };
  }

  /** Why no job may begin now; null: it may. */
  async short(): Promise<string | null> {
    const left = await this.#left();
    return left === null || left.free >= left.toBegin
      ? null
      : `The disk has only ${gb(left.free)} left. It begins once ${gb(left.toBegin)} are free.`;
  }

  /** Which jobs at work must stop for what they take of the disk, and why. */
  async tooMuch(working: readonly AtWork[]): Promise<ReadonlyMap<string, string>> {
    const why = new Map<string, string>();
    const measured = new Map<string, Measured>();
    if (working.length > 0) {
      const left = await this.#left();
      const short = left !== null && left.free < left.toBegin / 2;
      for (const { id, folders, memory } of working) {
        const last = this.#measured.get(id);
        const inMemory = memory === null ? null : await this.#deps.measure([memory]);
        if (short) why.set(id, `The disk has only ${gb(left.free)} left.`);
        else if (inMemory !== null && inMemory > IN_MEMORY)
          why.set(
            id,
            `It keeps ${gb(inMemory)} in the computer's memory, in its folder for sockets, and ${gb(IN_MEMORY)} is the most.`,
          );
        else if (last !== undefined && this.#deps.now() - last.at < MEASURED_EVERY_MS)
          measured.set(id, last);
        else {
          const bytes = await this.#deps.measure(folders);
          const began = last?.began ?? bytes;
          // One that could not be told is looked at again as late as any: counting it takes the disk a minute.
          if (bytes === null || began === null || bytes - began <= JOB_ADDS)
            measured.set(id, { began, at: this.#deps.now() });
          else
            why.set(
              id,
              `Its folder grew by ${gb(bytes - began)} in this job, and ${gb(JOB_ADDS)} is the most.`,
            );
        }
      }
    }
    this.#measured = measured;
    return why;
  }

  /** What is free, and what a job needs to begin; null when the disk does not say. */
  async #left(): Promise<{ readonly free: number; readonly toBegin: number } | null> {
    const disk = await this.#deps.disk(this.#deps.folder).catch(() => null);
    return disk && { free: disk.free, toBegin: Math.min(TO_BEGIN, disk.bytes * TO_BEGIN_SHARE) };
  }
}
