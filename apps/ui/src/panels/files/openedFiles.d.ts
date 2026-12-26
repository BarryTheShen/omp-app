import type { AppClient } from "@omp-app/client";
import { type FolderPath, type WorkspaceFileOpenResult, type WorkspaceRelativePath } from "@omp-app/contracts";
/**
 * The small files of the chats' folders, whole: a file opens, and downloads, in one answer, and one that text on the
 * screen links to is here before it is tapped. The owner, from China (Dec 24): "Downloading a 3.4KB file took a bit too
 * long. These things prob can first be loaded and auto downloaded (and removed)": its text took 5.8 s to show, then its
 * download asked for all of it once more, over a new connection. Kept in memory only, the ones used last longest.
 */
/** A file's stat with what it holds; neither text nor bytes for a longer one, which is read by its parts. */
export type OpenedFile = WorkspaceFileOpenResult;
type Client = Pick<AppClient, "port" | "hasCapability" | "quietMs" | "callsWaiting">;
/** The bytes of a file that came whole; null for a longer one. */
export declare function bytesOf(file: OpenedFile): Uint8Array | null;
/** Whether the file came with what it holds. */
export declare const isWhole: (file: OpenedFile) => boolean;
export declare class OpenedFiles {
    #private;
    constructor(client: Client);
    /** The file as it last came, whole; null when it is not here. It may have changed since: `current` says. */
    kept(folder: FolderPath, path: WorkspaceRelativePath): OpenedFile | null;
    /** Whether `file` is still what the folder holds. */
    current(folder: FolderPath, path: WorkspaceRelativePath, file: Pick<OpenedFile, "stat">): Promise<boolean>;
    /** The file as it is now, in one round trip; its stat alone when it is longer than a chunk, or the server is older. */
    open(folder: FolderPath, path: WorkspaceRelativePath): Promise<OpenedFile>;
    /**
     * The file as it is now: whole when it is as small as those loaded ahead, else its stat. One that is here already and
     * did not change costs its stat alone.
     */
    look(folder: FolderPath, path: WorkspaceRelativePath): Promise<OpenedFile>;
    /** The file was written from here, or is gone. */
    drop(folder: FolderPath, path: WorkspaceRelativePath): void;
    /** Text on the screen links to these files: small ones are loaded once the link is free, until it is let go. */
    ahead(folder: FolderPath, paths: readonly WorkspaceRelativePath[]): () => void;
}
/** The connection's opened files, shared by every screen of it. */
export declare function openedFiles(client: Client): OpenedFiles;
export {};
