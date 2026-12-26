import { lstatSync, readdirSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { type AgentId, ThreadId } from "@omp-app/contracts";
import { z } from "zod";
import { writeKept } from "../modules/A1/fs/kept-file";
import { startsPrograms, under } from "./wall/places";
import { WallFile } from "./wall/spec";

/**
 * One chat of an agent's in the folders of the person's that it may change. What starts programs by itself there is for
 * reading behind its wall (`keptIn`), but nothing keeps a name from being made that was not there yet, and the person's
 * next chat in that folder would load it and run it as the person. So the keeper writes down when the chat began and what
 * it found; what came since is put aside under another name: once the chat has ended, and before a chat of the person's
 * starts there meanwhile.
 */
const Stay = z.object({
  /** The keeper, which lives as long as the chat, and the wall's file, which its command names. */
  pid: z.int().positive(),
  file: z.string(),
  since: z.number(),
  /** Where the folders lie. */
  folders: z.array(z.string()),
  /** What the chat could only read there. */
  kept: z.array(z.string()),
});
type Stay = z.infer<typeof Stay>;

/** The folder of the stays in an agent's own; no chat of its reaches it. */
const STAYS = "stays";
/** How many folders down what came is looked for once a chat has ended. */
const LOOKED_DEPTH = 6;
/** The files' clock is a moment behind the program's. */
const CLOCK_BEHIND_MS = 1_000;

/** What was put aside, and what it is called now. */
export interface Aside {
  readonly path: string;
  readonly to: string;
}

/**
 * Writes down that a chat begins, before anything of the agent's runs. `own`: the agent's own folder; `since`: a moment
 * before `kept` was looked for.
 */
export async function beginStay(
  own: string,
  {
    since,
    ...found
  }: Readonly<Omit<Stay, "folders" | "kept">> & {
    readonly folders: readonly string[];
    readonly kept: readonly string[];
  },
): Promise<void> {
  const name = `${basename(found.file)}.json`;
  await writeKept(join(own, STAYS, name), { ...found, since: since - CLOCK_BEHIND_MS });
}

/**
 * Whether something came, or was changed, since a stay began. No program can set back when a file was last changed
 * (`ctime`), which also moves as something is renamed.
 */
function cameSince(path: string, stay: Stay): boolean {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found === undefined) return false;
  if (found.ctimeMs >= stay.since) return true;
  if (found.isDirectory())
    return readdirSync(path).some((name) => cameSince(join(path, name), stay));
  if (!found.isSymbolicLink()) return false;
  // The person's own link, to what the agent may change.
  let to: string;
  try {
    to = realpathSync(path);
  } catch {
    return false;
  }
  return stay.folders.some((folder) => under(to, folder)) && cameSince(to, stay);
}

/** Puts something aside in its own folder: what starts from a name does not start from another. */
function putAside(path: string, agent: AgentId): Aside {
  const folder = dirname(path);
  // An agent still at work may have laid a link on the way to it.
  if (realpathSync(folder) !== folder) throw new Error(`${folder} is reached by a link.`);
  const name = `${basename(path)}.from-${agent}`;
  const taken = lstatSync(join(folder, name), { throwIfNoEntry: false }) !== undefined;
  const to = join(folder, taken ? `${name}-${Date.now()}` : name);
  renameSync(path, to);
  return { path, to };
}

/** What starts programs in the folders of a stay that is over, and came in its time. */
async function cameIn(stay: Stay): Promise<readonly string[]> {
  const kept = new Set(stay.kept);
  const came: string[] = [];
  let level = [...stay.folders];
  for (let depth = 0; depth <= LOOKED_DEPTH; depth += 1) {
    const below: string[] = [];
    for (const folder of level)
      for (const each of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const starts = startsPrograms(each.name);
        if (!starts && !each.isDirectory()) continue;
        const path = join(folder, each.name);
        if (kept.has(path) || each.name === "node_modules" || each.name === ".git") continue;
        if (!starts) below.push(path);
        else if (cameSince(path, stay)) came.push(path);
      }
    level = below;
  }
  return came;
}

/** What starts programs in a folder and in those above it, as far as the stay's chat may change them. */
function above(folder: string, stay: Stay): readonly string[] {
  let at: string;
  try {
    at = realpathSync(folder);
  } catch {
    return [];
  }
  const found = new Set<string>();
  for (const root of stay.folders)
    for (let on = at; under(on, root); on = dirname(on)) {
      for (const name of readdirSync(on))
        if (startsPrograms(name) && !stay.kept.includes(join(on, name))) found.add(join(on, name));
      if (on === root) break;
    }
  return [...found];
}

const isOver = ({ pid, file }: Stay): boolean => {
  try {
    return !readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(file);
  } catch {
    return true;
  }
};

type Tell = (agent: AgentId, chat: ThreadId | null, aside: readonly Aside[]) => void;

/** The stays of all agents' chats, as their keepers wrote them down. */
export class Stays {
  readonly #folders: () => readonly (readonly [agent: AgentId, folder: string])[];
  /** Which chat a stay is of, by its file: the wall's file says it, and is gone with the chat's program. */
  readonly #chats = new Map<string, ThreadId>();
  #tell: Tell | undefined;
  readonly #untold: Parameters<Tell>[] = [];
  #looking = false;

  /** `folders`: each agent's own. */
  constructor(folders: () => readonly (readonly [agent: AgentId, folder: string])[]) {
    this.#folders = folders;
  }

  /** Hears what was put aside, and which chat of the agent's was there; what happened before is told now. */
  onAside(tell: Tell): void {
    this.#tell = tell;
    for (const each of this.#untold.splice(0)) tell(...each);
  }

  /**
   * Puts aside what a chat about to start in this folder would load of an agent's: there, and in the folders above it that
   * the agent may change. Throws where it cannot, and the chat does not start.
   */
  clear(folder: string): void {
    for (const [agent, own] of this.#folders())
      for (const [file, stay] of staysIn(own)) {
        const aside = above(folder, stay)
          .filter((path) => cameSince(path, stay))
          .map((path) => putAside(path, agent));
        if (aside.length > 0) this.#say(agent, this.#chatOf(file, stay), aside);
      }
  }

  /** Looks at the stays that are over, and forgets them. */
  async look(onProblem: (problem: unknown) => void): Promise<void> {
    if (this.#looking) return;
    this.#looking = true;
    try {
      for (const [agent, own] of this.#folders())
        for (const [file, stay] of staysIn(own)) {
          const chat = this.#chatOf(file, stay);
          if (!isOver(stay)) continue;
          const aside: Aside[] = [];
          for (const path of await cameIn(stay))
            try {
              aside.push(putAside(path, agent));
            } catch (error) {
              onProblem(error);
            }
          if (aside.length > 0) this.#say(agent, chat, aside);
          await rm(file, { force: true });
          this.#chats.delete(file);
        }
    } finally {
      this.#looking = false;
    }
  }

  #say(...said: Parameters<Tell>): void {
    if (this.#tell === undefined) this.#untold.push(said);
    else this.#tell(...said);
  }

  #chatOf(file: string, stay: Stay): ThreadId | null {
    const known = this.#chats.get(file);
    if (known !== undefined) return known;
    try {
      const { chat } = WallFile.parse(JSON.parse(readFileSync(stay.file, "utf8")));
      if (chat === undefined) return null;
      const id = ThreadId.parse(chat);
      this.#chats.set(file, id);
      return id;
    } catch {
      return null;
    }
  }
}

/** The stays written down in an agent's own folder: a few small files, read as they are asked for. */
function staysIn(own: string): readonly (readonly [file: string, stay: Stay])[] {
  let names: readonly string[];
  try {
    names = readdirSync(join(own, STAYS));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const file = join(own, STAYS, name);
    try {
      return [[file, Stay.parse(JSON.parse(readFileSync(file, "utf8")))] as const];
    } catch {
      return [];
    }
  });
}
