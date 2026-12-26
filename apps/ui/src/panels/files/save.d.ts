import type { FileHash, FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { type FilesClient } from "./transfer";
export type SaveResult = {
    readonly kind: "saved";
    readonly hash: FileHash;
}
/** The file changed on disk since it was opened (or is there now, when it was not). */
 | {
    readonly kind: "conflict";
};
/** Saves `text`; `expectedHash` null for a file that must not exist yet (one deleted on disk meanwhile). */
export declare function saveText(files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath, text: string, expectedHash: FileHash | null): Promise<SaveResult>;
/** The four ways out of "This file changed since you opened it". */
export type ConflictChoice = "compare" | "overwrite" | "copy" | "discard";
export type ConflictOutcome = 
/** Overwrite: the person's text is on disk now. */
{
    readonly kind: "overwritten";
    readonly hash: FileHash;
}
/** Save as copy: the person's text went to a copy beside it; the open file is the disk's again. */
 | {
    readonly kind: "copied";
    readonly copy: WorkspaceRelativePath;
    readonly diskText: string;
    readonly diskHash: FileHash | null;
}
/** Discard mine: the disk's text replaces the person's. */
 | {
    readonly kind: "discarded";
    readonly diskText: string;
    readonly diskHash: FileHash | null;
}
/** Compare: the disk's text and hash, for a merge saved against that hash. */
 | {
    readonly kind: "compare";
    readonly diskText: string;
    readonly diskHash: FileHash | null;
};
export declare function resolveConflict(choice: ConflictChoice, files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath, mine: string, now?: Date): Promise<ConflictOutcome>;
