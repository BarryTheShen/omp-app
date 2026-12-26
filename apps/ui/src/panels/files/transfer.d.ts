import { type FileHash, type FolderPath, type PortClient, type WorkspaceFilesPort, type WorkspaceRelativePath } from "@omp-app/contracts";
/** The Files port as a page calls it. */
export type FilesClient = PortClient<typeof WorkspaceFilesPort>;
/** Base64 of bytes, in slices so a big file never makes one huge argument list. */
export declare function toBase64(bytes: Uint8Array): string;
export declare function fromBase64(text: string): Uint8Array;
/** A size as people read it: bytes, KB or MB. */
export declare function sizeText(bytes: number): string;
export interface ReadFile {
    readonly bytes: Uint8Array;
    /** The whole file's size; more than `bytes` when only a part was asked for. */
    readonly size: number;
    readonly modifiedMs: number;
}
/**
 * A file's bytes, read in chunks up to `limit` bytes (all of them by default). When the file's size or time changes
 * between chunks it was written meanwhile, and the read starts over, so the bytes are one version of the file.
 */
export declare function readFileBytes(files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath, limit?: number): Promise<ReadFile>;
/** Bytes `begin` to `end` of something the server holds, as PDF.js asks for them: `read` side by side, a chunk each. */
export declare function readRange(begin: number, end: number, read: (offset: number, length: number) => Promise<Uint8Array>): Promise<Uint8Array>;
/**
 * Bytes `begin` to `end` of a file. `version` is its size and time when it was opened; a file written since throws, so a
 * page is never drawn from a mix of two versions.
 */
export declare function readFileRange(files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath, begin: number, end: number, version: {
    readonly size: number;
    readonly modifiedMs: number;
}): Promise<Uint8Array>;
export interface UploadOptions {
    /** A hash: the file must still have it. `null`: it must not exist yet. Left out: overwrite. */
    readonly expectedHash?: FileHash | null;
    /** Bytes sent so far, after each chunk. */
    readonly onProgress?: (sent: number) => void;
    /** Cancels between chunks: nothing is committed, and the server drops the upload. */
    readonly signal?: AbortSignal;
}
/** Writes `bytes` to `path` in chunks, then commits; a commit refused by `expectedHash` throws the `conflict`. */
export declare function uploadBytes(files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath, bytes: Uint8Array, options?: UploadOptions): Promise<FileHash>;
/**
 * As {@link uploadBytes}, reading `blob` (a picked file) one chunk at a time as it goes: a phone never holds a big file
 * whole, nor its base64 (#2830).
 */
export declare function uploadBlob(files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath, blob: Blob, options?: UploadOptions): Promise<FileHash>;
/** Saves bytes as a download in the browser, under `name`. */
export declare function downloadBytes(bytes: Uint8Array, name: string, type: string): void;
/** The failure's code when it is the app's (`conflict`, `not_found`, …). */
export declare function failureCode(failure: unknown): string | undefined;
