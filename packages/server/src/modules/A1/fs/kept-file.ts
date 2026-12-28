import { copyFile, readFile, rename } from "node:fs/promises";
import type { z } from "zod";
import { writeFileAtomic } from "./atomic-file";

/** The waits before a read that failed is tried again: too many files open, or a busy disk, passes. */
const AGAIN_MS = [50, 100, 200, 400, 800];

/** A kept file's text; null when there is no file. */
async function readText(path: string): Promise<string | null> {
  for (let tries = 0; ; tries++) {
    try {
      return await readFile(path, "utf8");
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "ENOENT") return null;
      const wait = AGAIN_MS[tries];
      if (wait === undefined) throw failure;
      await Bun.sleep(wait);
    }
  }
}

/**
 * What the app keeps in a JSON file it reads whole at its start and writes whole at each change; `none` when there is no
 * file. One that `read` cannot make out, or that still cannot be read after a few tries, is moved aside
 * (`<name>.unreadable-<time>`) before that is thrown: the app then starts with nothing, and its next save would have
 * written over all of it.
 */
export async function readKept<T>(path: string, none: T, read: (saved: unknown) => T): Promise<T> {
  try {
    const text = await readText(path);
    return text === null ? none : read(JSON.parse(text));
  } catch (failure) {
    await rename(path, `${path}.unreadable-${Date.now()}`).catch(() => undefined);
    throw failure;
  }
}

/**
 * The entries of `list` in such a file, each made out on its own by `read`: one this version does not know (it went back to
 * an older release) loses itself, not all of them. The file as it was then stays beside it, as the next save writes only
 * the entries read; `damaged` says so.
 */
export async function readKeptList<T>(
  path: string,
  list: string,
  read: (entry: unknown) => T | undefined,
): Promise<{ readonly entries: readonly T[]; readonly damaged: boolean }> {
  const text = await readText(path);
  if (text === null) return { entries: [], damaged: false };
  let saved: unknown;
  try {
    saved = (JSON.parse(text) as Record<string, unknown> | null)?.[list];
  } catch {
    saved = undefined;
  }
  const all = Array.isArray(saved) ? saved : [];
  const entries = all.map(read).filter((entry) => entry !== undefined);
  const damaged = !Array.isArray(saved) || entries.length < all.length;
  if (damaged) await copyFile(path, `${path}.unreadable-${Date.now()}`);
  return { entries, damaged };
}

/**
 * The entries of a kept list or record (then with their names; a list's have their place), each made out on its own by
 * `schema`, with what it does not know still in it. Those it cannot make out are `unread`: whoever writes the file writes
 * them with it, so nothing a newer version kept is lost by a while on an older one.
 */
export interface KeptEntries<T> {
  readonly read: readonly (readonly [string, T])[];
  readonly unread: readonly (readonly [string, unknown])[];
}

export function entriesOf<T>(saved: object, schema: z.ZodType<T>): KeptEntries<T> {
  const read: [string, T][] = [];
  const unread: [string, unknown][] = [];
  for (const [name, entry] of Object.entries(saved)) {
    const { success, data } = schema.safeParse(entry);
    if (!success) unread.push([name, entry]);
    else read.push([name, typeof data === "object" ? { ...entry, ...data } : data]);
  }
  return { read, unread };
}

/**
 * The entries of a file that is such a list or record; null when there is no file, or one that is neither, which is moved
 * aside as `readKept` does.
 */
export async function readKeptEntries<T>(
  path: string,
  kind: "list" | "record",
  schema: z.ZodType<T>,
): Promise<KeptEntries<T> | null> {
  return readKept(path, null, (saved) => {
    if (typeof saved !== "object" || saved === null || Array.isArray(saved) !== (kind === "list"))
      throw new TypeError(`not a ${kind}`);
    return entriesOf(saved, schema);
  }).catch(() => null);
}

/** Writes what `readKept` reads: whole or not at all, also when the computer loses its power. */
export async function writeKept(path: string, saved: object): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(saved, null, 2)}\n`);
}
