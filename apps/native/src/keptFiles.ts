/**
 * The folders and files this phone showed last, kept past a launch (`lastSeenFiles`): one opened again stands there at
 * once, on a dead line as well, while the server is asked whether it changed.
 */
import {
  type FolderPath,
  WorkspaceFileOpenResult,
  WorkspaceListResult,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { checkedBy, lastSeenOf } from "../../ui/src/lastSeen";

/** Longer lists are read again: each one is written whole whenever it changes. */
const MOST_ENTRIES = 500;
/** In characters. Pictures and longer texts are read again. */
const LONGEST_TEXT = 64 * 1024;

const lists = lastSeenOf("folder", 60, checkedBy(WorkspaceListResult));
const files = lastSeenOf("file", 40, checkedBy(WorkspaceFileOpenResult));
const listOf = (folder: FolderPath, dir: string, showIgnored: boolean) =>
  lists(`${showIgnored ? "all" : "shown"}:${folder}:${dir}`);
const fileOf = (folder: FolderPath, path: WorkspaceRelativePath) => files(`${folder}:${path}`);

/** What was in `dir` of the chat's folder ("" for that itself) as it was shown last. */
export const keptList = (
  folder: FolderPath,
  dir: string,
  showIgnored: boolean,
): WorkspaceListResult | null => listOf(folder, dir, showIgnored).get() ?? null;

export function keepList(
  folder: FolderPath,
  dir: string,
  showIgnored: boolean,
  list: WorkspaceListResult,
): void {
  if (list.entries.length <= MOST_ENTRIES) listOf(folder, dir, showIgnored).set(list);
}

/** A text file as it was shown last. */
export function keptFile(
  folder: FolderPath,
  path: WorkspaceRelativePath,
): WorkspaceFileOpenResult | null {
  const file = fileOf(folder, path).get();
  return file?.text === undefined ? null : file;
}

/** Keeps a short text; of any other file, and of one that is gone (`null`), nothing stays. */
export function keepFile(
  folder: FolderPath,
  path: WorkspaceRelativePath,
  file: WorkspaceFileOpenResult | null,
): void {
  if (file?.text !== undefined && file.text.length <= LONGEST_TEXT) {
    fileOf(folder, path).set(file);
    return;
  }
  const before = keptFile(folder, path);
  if (before !== null) fileOf(folder, path).set({ stat: before.stat });
}
