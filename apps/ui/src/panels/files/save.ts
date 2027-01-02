import type { FileHash, FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { baseName, childPath, conflictCopyName, parentOf } from "./names";
import { type FilesClient, failureCode, readFileBytes, uploadBytes } from "./transfer";

/**
 * Saving an open text file (#2782): a save carries the hash the file had when it was opened, so a file changed on disk
 * since then is never overwritten silently: both texts show, and the person settles which stays.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type SaveResult =
  | { readonly kind: "saved"; readonly hash: FileHash }
  /** The file changed on disk since it was opened (or is there now, when it was not). */
  | { readonly kind: "conflict" };

/** Saves `text`; `expectedHash` null for a file that must not exist yet (one deleted on disk meanwhile). */
export async function saveText(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  text: string,
  expectedHash: FileHash | null,
): Promise<SaveResult> {
  try {
    return {
      kind: "saved",
      hash: await uploadBytes(files, folder, path, encoder.encode(text), { expectedHash }),
    };
  } catch (failure) {
    if (failureCode(failure) === "conflict") return { kind: "conflict" };
    throw failure;
  }
}

/** A file that changed since it was opened: the disk's text, and the hash a save over it carries. */
export interface OnDisk {
  readonly diskText: string;
  /** Null when the file is gone. */
  readonly diskHash: FileHash | null;
}

/** The disk's text and hash now; empty and null when the file is gone. */
export async function onDisk(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<OnDisk> {
  try {
    const { hash } = await files.stat({ folder, path });
    const { bytes } = await readFileBytes(files, folder, path);
    return { diskText: decoder.decode(bytes), diskHash: hash };
  } catch (failure) {
    if (failureCode(failure) === "not_found") return { diskText: "", diskHash: null };
    throw failure;
  }
}

/** Saves `text` in a dated copy beside the file, and says where. */
export async function saveCopy(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  text: string,
  now: Date = new Date(),
): Promise<WorkspaceRelativePath> {
  const copy = childPath(
    parentOf(path),
    conflictCopyName(baseName(path), now),
  ) as WorkspaceRelativePath;
  await uploadBytes(files, folder, copy, encoder.encode(text), { expectedHash: null });
  return copy;
}
