/**
 * Where the folders of a wall lie. `bwrap` follows links at both ends of a mount, and an agent can lay one where the wall
 * of its next chat mounts something: the person's own files would come in by it. So every way is gone here part by part,
 * and before anything of the agent's runs behind a wall, what stands there is compared with what was meant.
 */
import { type Dirent, lstatSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { AppFailure } from "@omp-app/contracts";

export const under = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder === "/" ? folder : `${folder}/`);

/** The parts of a path, or of what is left of one. */
const partsOf = (path: string): string[] => path.split("/").filter((part) => part !== "");

const isLink = (path: string): boolean | null =>
  lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? null;

/** How many links one way may have, as Linux counts them. */
const LINKS_MAX = 40;

/**
 * Finds where a path the person named is without its links; null when it is nowhere. Their own links it follows. One that
 * lies in a folder an agent may change (`changed`) may be the agent's, and leads nowhere: it is refused.
 */
export function waysPast(changed: readonly string[]): (path: string) => string | null {
  const folders = changed.flatMap((folder) => {
    try {
      return [realpathSync(folder)];
    } catch {
      return [];
    }
  });
  return (path) => {
    let at = "/";
    let links = 0;
    const parts = partsOf(path);
    for (let part = parts.shift(); part !== undefined; part = parts.shift()) {
      if (part === ".") continue;
      const next = part === ".." ? dirname(at) : join(at, part);
      const link = isLink(next);
      if (link === null) return null;
      if (!link) {
        at = next;
        continue;
      }
      if (folders.some((folder) => under(next, folder)))
        throw new AppFailure({
          code: "conflict",
          message: `${next} is a link on the way to ${path}, in a folder that an agent can change. Check where it leads, and enter that location on the agent's page.`,
          retryable: false,
        });
      links += 1;
      if (links > LINKS_MAX) return null;
      const to = readlinkSync(next);
      if (to.startsWith("/")) at = "/";
      parts.unshift(...partsOf(to));
    }
    return at;
  };
}

/** What an agent may change behind its wall: its place there, and where it lies; null: in no file of the computer's. */
export type Changeable = readonly [at: string, from: string | null];

/** The first link on the way to a place behind the wall, where what was mounted so far leaves it to the agent. */
export function linkBefore(place: string, changeable: readonly Changeable[]): string | null {
  const [over, from] = changeable.findLast(([at]) => under(place, at)) ?? [];
  if (over === undefined || from === undefined || from === null) return null;
  let at = from;
  for (const part of partsOf(place.slice(over.length))) {
    at = join(at, part);
    const link = isLink(at);
    if (link === null) return null;
    if (link) return at;
  }
  return null;
}

/** Whether an agent may change something at this place, in it or around it, by where each lies. */
export function isChanged(folder: string, changed: readonly string[]): boolean {
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  const at = real(folder);
  return changed.map(real).some((each) => under(at, each) || under(each, at));
}

/**
 * What a chat's program goes by in a folder as a chat opens there, or works on a file: its own settings, extensions,
 * hooks, tools and servers, of omp and of pi, and those of the other agents omp reads (its `discovery/`), language servers
 * and debuggers (`lsp.json`), and `.env`, which can send the person's login to another address (`ANTHROPIC_BASE_URL`).
 */
const STARTED_FROM =
  /^(?:\.(?:omp|pi|claude|codex|opencode|agents?|env)|\.?mcp\.json|opencode\.jsonc?|\.?(?:lsp|dap)\.(?:json|ya?ml))$/;
export const startsPrograms = (name: string): boolean => STARTED_FROM.test(name);

/** How many folders down from one an agent may change these are looked for: one deeper is as any file there. */
const KEPT_DEPTH = 3;

/**
 * What runs programs by itself in a folder and those below it, for reading only behind a wall: what git keeps, of a
 * repository, a work copy (`.git` is a file there) and a submodule, and what omp starts programs from. A folder that is
 * nothing but a repository, or whose `.git` is a link, counts whole.
 */
export function keptIn(folder: string, further = KEPT_DEPTH): readonly string[] {
  let found: readonly Dirent[];
  try {
    found = readdirSync(folder, { withFileTypes: true });
  } catch {
    // A file, or a folder that is closed to the person and so to the agent.
    return [];
  }
  const named = (name: string) => found.find((each) => each.name === name);
  const git = named(".git");
  if (git?.isSymbolicLink() || ["HEAD", "objects", "refs"].every(named)) return [folder];
  // One that is a link has no place of its own to hold on to.
  const started = found.filter((each) => startsPrograms(each.name) && !each.isSymbolicLink());
  const below = found.filter(
    (each) =>
      each.isDirectory() && each !== git && !started.includes(each) && each.name !== "node_modules",
  );
  return [
    ...(git === undefined ? [] : [join(folder, ".git")]),
    ...started.map(({ name }) => join(folder, name)),
    ...(further === 0 ? [] : below.flatMap(({ name }) => keptIn(join(folder, name), further - 1))),
  ];
}

/**
 * `kept`, which an agent may only read, in a folder it may change, each after the folders on the way to it. Those become
 * mounts of their own: a folder that is none could be moved away, and another laid in its place.
 */
export function pinned(
  folder: string,
  kept: readonly string[],
): readonly (readonly [path: string, kept: boolean])[] {
  const found = new Map<string, boolean>();
  for (const each of kept) {
    if (kept.some((other) => other !== each && under(each, other))) continue;
    found.set(each, true);
    for (let at = dirname(each); at !== folder && under(at, folder); at = dirname(at))
      found.set(at, false);
  }
  return [...found].sort(([one], [other]) => (one < other ? -1 : 1));
}

/** A folder on the disk: the disk's number, and the folder's path in it. */
type Place = string;
/** What is to stand at each place of the person's behind a wall. */
export type Meant = Readonly<Record<string, Place>>;

/** What stands at each mount point (`/proc/<pid>/mountinfo`): the last one mounted there. */
function mountsIn(info: string): ReadonlyMap<string, readonly [disk: string, folder: string]> {
  const read = (field: string) =>
    field.replace(/\\([0-7]{3})/g, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 8)),
    );
  return new Map(
    info.split("\n").flatMap((line) => {
      const [, , disk, folder, point] = line.split(" ");
      return disk === undefined || folder === undefined || point === undefined
        ? []
        : [[read(point), [disk, read(folder)]] as const];
    }),
  );
}

/** Tells a path without links as a mount of it will be told behind a wall. */
export function placesIn(info: string): (path: string) => Place {
  const mounts = mountsIn(info);
  return (path) => {
    for (let at = path; ; at = dirname(at)) {
      const mount = mounts.get(at);
      if (mount !== undefined) return `${mount[0]} ${join(mount[1], path.slice(at.length))}`;
      if (at === dirname(at)) throw new Error(`Nothing is mounted at ${path}.`);
    }
  };
}

/** The first place where something else stands than what was meant; null when all is right. */
export function notAsMeant(meant: Meant, info: string): string | null {
  const mounts = mountsIn(info);
  const wrong = Object.entries(meant).find(([at, place]) => mounts.get(at)?.join(" ") !== place);
  return wrong?.[0] ?? null;
}
