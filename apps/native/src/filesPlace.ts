/**
 * Where the Files tab stands in a folder, while the app runs: the folder on screen in it, and in a wide window the file
 * open under the list (`FilePane`). The chats of a folder share it, as they share its files: going from one of them to
 * another leaves the file where it was.
 */
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { useSyncExternalStore } from "react";

export interface FilesPlace {
  /** The folder on screen, in the chat's folder; "" for that folder itself. */
  readonly dir: string;
  /** The file open under the list, or null. */
  readonly open: WorkspaceRelativePath | null;
}

const TOP: FilesPlace = { dir: "", open: null };
const places = new Map<FolderPath, FilesPlace>();
const listeners = new Set<() => void>();

function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const filesPlace = (folder: FolderPath | null): FilesPlace =>
  (folder === null ? undefined : places.get(folder)) ?? TOP;

/** Goes to `to` in `folder`'s files; what it does not name stays. */
export function goInFiles(folder: FolderPath, to: Partial<FilesPlace>): void {
  places.set(folder, { ...filesPlace(folder), ...to });
  for (const each of listeners) each();
}

export function useFilesPlace(folder: FolderPath | null): FilesPlace {
  return useSyncExternalStore(listen, () => filesPlace(folder));
}
