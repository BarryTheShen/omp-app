/**
 * What was changed in a file and not saved, kept on the phone by its folder and path until it is saved or let go: iOS
 * ends the app without asking, and so does a restart for an update. Opening the file again brings it back.
 */
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { figureKey } from "@omp-app/visuals";
import { Directory, File, Paths } from "expo-file-system";
import { deleteWhole, readWhole, writeWhole } from "./wholeFile";

export interface FileEdit {
  readonly text: string;
  /** The version it was changed from (its hash): a save replaces no other. */
  readonly base: string | null;
  /** When it was changed last (epoch ms). */
  readonly at: number;
}
interface Kept extends FileEdit {
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
}

const edits = () => new Directory(Paths.document, "file-edits");
/** A path is longer than a file's name may be: a short key of it, and the path itself inside. */
const fileOf = (folder: FolderPath, path: WorkspaceRelativePath): File =>
  new File(edits(), `${figureKey("svg", `${folder}\n${path}`)}.json`);

/** One after the other: a write goes on after its call, and what is dropped must not come back by one. */
let last: Promise<unknown> = Promise.resolve();
function next<T>(step: () => T | Promise<T>): Promise<T> {
  const done = last.then(step);
  last = done.catch(() => undefined);
  return done;
}

export const keepEdit = (
  folder: FolderPath,
  path: WorkspaceRelativePath,
  edit: Omit<FileEdit, "at">,
): Promise<void> =>
  next(async () => {
    const directory = edits();
    if (!directory.exists) directory.create({ intermediates: true });
    const kept: Kept = { folder, path, ...edit, at: Date.now() };
    await writeWhole(fileOf(folder, path), JSON.stringify(kept));
  });

export const dropEdit = (folder: FolderPath, path: WorkspaceRelativePath): Promise<void> =>
  next(() => deleteWhole(fileOf(folder, path)));

export const keptEdit = (
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<FileEdit | null> =>
  next(() => {
    const text = readWhole(fileOf(folder, path));
    if (text === null) return null;
    const kept = JSON.parse(text) as Kept;
    return kept.folder === folder && kept.path === path ? kept : null;
  }).catch(() => null);

/**
 * What the box a file is edited in holds once the file was read again. With nothing changed in it, what was read: the
 * older text left there would go over an agent's change, as a save of the version read last. `"typed"`: it stays, with
 * the version it was changed from.
 */
export function boxAfterRead(
  box: { readonly draft: string | null; readonly dirty: boolean },
  read: string | null,
): "typed" | { readonly draft: string | null } {
  if (box.draft === null) return { draft: null };
  return box.dirty ? "typed" : { draft: read };
}

/** The screens with something unsaved: the app is not started again by itself under them. */
const unsaved = new Set<object>();
export function markUnsaved(screen: object): () => void {
  unsaved.add(screen);
  return () => void unsaved.delete(screen);
}
export const hasUnsaved = (): boolean => unsaved.size > 0;
