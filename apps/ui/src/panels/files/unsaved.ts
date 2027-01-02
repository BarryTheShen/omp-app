import type { FileHash } from "@omp-app/contracts";
import { createStore, del, get, set } from "idb-keyval";

/**
 * Unsaved edits, per folder and path, kept every 2 seconds: they come back after a reload or a crash. A database of its
 * own: idb-keyval makes a store only when it makes the database, so two stores can't share one.
 */
const store = createStore("omp-app-files-unsaved", "unsaved");
const KEEP_MS = 2000;

export interface Unsaved {
  readonly text: string;
  readonly hash: FileHash | null;
}

/** What an open file's editor holds. */
export interface Edited {
  /**
   * The file is read whole and its kept edits were looked for: only then does an editor say anything of them. A file
   * still on its way over a slow line has none to show yet.
   */
  readonly known: boolean;
  readonly dirty: boolean;
  readonly mine: string;
  readonly baseHash: FileHash | null;
}

export const unsavedKey = (folder: string, path: string): string => `${folder}\0${path}`;

export const keptEdits = (key: string): Promise<Unsaved | undefined> =>
  get<Unsaved>(key, store).catch(() => undefined);

/** Keeps a text at once: the file shows it as unsaved when it is opened again. */
export const keepText = (key: string, unsaved: Unsaved): Promise<void> => set(key, unsaved, store);

export const forgetEdits = (key: string): Promise<void> => del(key, store).catch(() => undefined);

/** Files renamed or moved while open: where the edits of the view that still has the old name go. */
const moved = new Map<string, string>();

/**
 * The file was renamed or moved from here: what is typed in it goes along, and its viewer under the new name brings it
 * back. Left under the old name, it was gone from sight, and came back in the next file of that name.
 */
export function moveEdits(from: string, to: string): void {
  moved.set(from, to);
}

/**
 * Keeps what `now` says is typed, every 2 seconds and once more at the end, until the returned function is called. Edits
 * taken back by hand are forgotten. A view that nothing was typed in leaves the kept ones alone: they are another view's,
 * as a file open over the chat stands in the side panel too, and that one dropped them once the first was closed.
 */
export function keepEdits(key: string, now: () => Edited): () => void {
  let keeps = false;
  moved.delete(key);
  const keep = (): void => {
    const { known, dirty, mine, baseHash } = now();
    if (!known) return;
    const home = moved.get(key) ?? key;
    if (dirty)
      void set(home, { text: mine, hash: baseHash } satisfies Unsaved, store).catch(
        () => undefined,
      );
    if (keeps && (!dirty || home !== key)) void forgetEdits(key);
    keeps = dirty;
  };
  const timer = setInterval(keep, KEEP_MS);
  return () => {
    clearInterval(timer);
    keep();
  };
}
