import { readFileSync } from "node:fs";

/** What a program holds in memory, in MB. */
export interface ProgramMemory {
  readonly own: number;
  /** The most it ever held. */
  readonly highest: number;
  /** What it and all it starts may hold; undefined where nothing keeps them to a limit. */
  readonly limit: number | undefined;
}

const read = (path: string): string => readFileSync(path, "utf8");

/** An agent's chat runs behind a wall, a program around it that holds next to nothing itself: the one within counts. */
function withinWall(pid: number): number {
  let at = pid;
  while (read(`/proc/${at}/comm`).trim() === "bwrap") {
    const child = Number.parseInt(read(`/proc/${at}/task/${at}/children`), 10);
    if (!(child > 0)) break;
    at = child;
  }
  return at;
}

/** A running program's memory as the kernel counts it; undefined where that can't be read (it ended, or this is no Linux). */
export function programMemory(pid: number): ProgramMemory | undefined {
  try {
    const at = withinWall(pid);
    const status = read(`/proc/${at}/status`);
    const field = (name: string): number =>
      Math.round(Number(new RegExp(`^${name}:\\s+(\\d+) kB$`, "m").exec(status)?.[1]) / 1024);
    const group = /^0::(\S+)$/m.exec(read(`/proc/${at}/cgroup`))?.[1];
    // "max" where there is none.
    const limit =
      group === undefined ? Number.NaN : Number(read(`/sys/fs/cgroup${group}/memory.max`));
    const memory = {
      own: field("VmRSS"),
      highest: field("VmHWM"),
      limit: Number.isNaN(limit) ? undefined : Math.round(limit / 1_048_576),
    };
    return Number.isNaN(memory.own) ? undefined : memory;
  } catch {
    return undefined;
  }
}
