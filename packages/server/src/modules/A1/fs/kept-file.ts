import { copyFile, readFile, rename } from "node:fs/promises";
import { writeFileAtomic } from "./atomic-file";

/**
 * What the app keeps in a JSON file it reads whole at its start and writes whole at each change; `none` when there is no
 * file. One that cannot be read, or that `read` cannot make out, is moved aside (`<name>.unreadable-<time>`) before that is
 * thrown: the app then starts with nothing, and its next save would have written over all of it.
 */
export async function readKept<T>(path: string, none: T, read: (saved: unknown) => T): Promise<T> {
  try {
    return read(JSON.parse(await readFile(path, "utf8")));
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "ENOENT") return none;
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
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "ENOENT")
      return { entries: [], damaged: false };
    throw failure;
  }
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

/** Writes what `readKept` reads: whole or not at all, also when the computer loses its power. */
export async function writeKept(path: string, saved: object): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(saved, null, 2)}\n`);
}
