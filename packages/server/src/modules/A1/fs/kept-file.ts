import { readFile, rename } from "node:fs/promises";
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

/** Writes what `readKept` reads: whole or not at all, also when the computer loses its power. */
export async function writeKept(path: string, saved: object): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(saved, null, 2)}\n`);
}
