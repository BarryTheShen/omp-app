import { LinkLost, Tries } from "@omp-app/client";
import {
  type FileHash,
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  type PortClient,
  type WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { SEND_TRIES, SEND_WITHIN_MS } from "../../chat/sendOnce";

/** The Files port as a page calls it. */
export type FilesClient = PortClient<typeof WorkspaceFilesPort>;

/** Base64 of bytes, in slices so a big file never makes one huge argument list. */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** A size as people read it: bytes, KB or MB. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export interface ReadFile {
  readonly bytes: Uint8Array;
  /** The whole file's size; more than `bytes` when only a part was asked for. */
  readonly size: number;
  readonly modifiedMs: number;
}

/** Starts over this many times when the file keeps changing while it is read, then gives up. */
const READ_ATTEMPTS = 3;

/**
 * A file's bytes, read in chunks up to `limit` bytes (all of them by default). When the file's size or time changes
 * between chunks it was written meanwhile, and the read starts over, so the bytes are one version of the file.
 */
export async function readFileBytes(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  limit = Number.POSITIVE_INFINITY,
): Promise<ReadFile> {
  for (let attempt = 1; ; attempt += 1) {
    const first = await files.read({ folder, path, offset: 0, length: MAX_FILE_CHUNK_BYTES });
    const total = Math.min(first.size, limit);
    const bytes = new Uint8Array(total);
    let filled = 0;
    let chunk = fromBase64(first.bytes);
    let changed = false;
    for (;;) {
      const part = chunk.subarray(0, total - filled);
      bytes.set(part, filled);
      filled += part.length;
      if (filled >= total || chunk.length === 0) break;
      const next = await files.read({
        folder,
        path,
        offset: filled,
        length: Math.min(MAX_FILE_CHUNK_BYTES, total - filled),
      });
      if (next.size !== first.size || next.modifiedMs !== first.modifiedMs) {
        changed = true;
        break;
      }
      chunk = fromBase64(next.bytes);
    }
    if (!changed)
      return { bytes: bytes.subarray(0, filled), size: first.size, modifiedMs: first.modifiedMs };
    if (attempt >= READ_ATTEMPTS)
      throw new Error("The file kept changing while it was being read.");
  }
}

/** How many chunk reads one range read keeps under way at once. */
const RANGE_READS_AT_ONCE = 4;

/** Bytes `begin` to `end` of something the server holds, as PDF.js asks for them: `read` side by side, a chunk each. */
export async function readRange(
  begin: number,
  end: number,
  read: (offset: number, length: number) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const bytes = new Uint8Array(Math.max(0, end - begin));
  const starts: number[] = [];
  for (let at = begin; at < end; at += MAX_FILE_CHUNK_BYTES) starts.push(at);
  let next = 0;
  const reader = async (): Promise<void> => {
    for (let at = starts[next++]; at !== undefined; at = starts[next++])
      bytes.set(await read(at, Math.min(MAX_FILE_CHUNK_BYTES, end - at)), at - begin);
  };
  await Promise.all(Array.from({ length: Math.min(RANGE_READS_AT_ONCE, starts.length) }, reader));
  return bytes;
}

/**
 * Bytes `begin` to `end` of a file. `version` is its size and time when it was opened; a file written since throws, so a
 * page is never drawn from a mix of two versions.
 */
export function readFileRange(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  begin: number,
  end: number,
  version: { readonly size: number; readonly modifiedMs: number },
): Promise<Uint8Array> {
  return readRange(begin, end, async (offset, length) => {
    const chunk = await files.read({ folder, path, offset, length });
    if (chunk.size !== version.size || chunk.modifiedMs !== version.modifiedMs)
      throw new Error("The file changed while it was being read.");
    return fromBase64(chunk.bytes);
  });
}

export interface UploadOptions {
  /** A hash: the file must still have it. `null`: it must not exist yet. Left out: overwrite. */
  readonly expectedHash?: FileHash | null;
  /** Bytes sent so far, after each chunk. */
  readonly onProgress?: (sent: number) => void;
  /** Cancels between chunks: nothing is committed, and the server drops the upload. */
  readonly signal?: AbortSignal;
}

/** A step of an upload, asked again while its answer is lost with the line: the server knows one it did already. */
async function again<T>(step: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  const tries = new Tries(SEND_TRIES, SEND_WITHIN_MS);
  for (;;) {
    const last = tries.begin();
    try {
      return await step();
    } catch (failure) {
      if (!(failure instanceof LinkLost) || signal?.aborted || last) throw failure;
    }
  }
}

/** Writes `bytes` to `path` in chunks, then commits; a commit refused by `expectedHash` throws the `conflict`. */
export function uploadBytes(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  bytes: Uint8Array,
  options: UploadOptions = {},
): Promise<FileHash> {
  return uploadChunks(
    files,
    folder,
    path,
    bytes.length,
    async (start, end) => bytes.subarray(start, end),
    options,
  );
}

/**
 * As {@link uploadBytes}, reading `blob` (a picked file) one chunk at a time as it goes: a phone never holds a big file
 * whole, nor its base64 (#2830).
 */
export function uploadBlob(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  blob: Blob,
  options: UploadOptions = {},
): Promise<FileHash> {
  return uploadChunks(
    files,
    folder,
    path,
    blob.size,
    async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
    options,
  );
}

/** An upload whose server let go of it (it was replaced, or the line was away for too long) begins anew this often. */
const BEGINS = 5;

async function uploadChunks(
  files: FilesClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  size: number,
  read: (start: number, end: number) => Promise<Uint8Array>,
  options: UploadOptions,
): Promise<FileHash> {
  const begin = {
    folder,
    path,
    ...(options.expectedHash === undefined ? {} : { expectedHash: options.expectedHash }),
  };
  for (let begins = 1; ; begins += 1) {
    const { uploadId } = await again(() => files.beginWrite(begin), options.signal);
    let whole = false;
    try {
      for (let offset = 0; offset < size; offset += MAX_FILE_CHUNK_BYTES) {
        if (options.signal?.aborted)
          throw new DOMException("The upload was canceled.", "AbortError");
        const end = Math.min(size, offset + MAX_FILE_CHUNK_BYTES);
        const chunk = { uploadId, offset, bytes: toBase64(await read(offset, end)) };
        await again(() => files.writeChunk(chunk), options.signal);
        options.onProgress?.(end);
      }
      if (options.signal?.aborted) throw new DOMException("The upload was canceled.", "AbortError");
      whole = true;
      return (await again(() => files.commit({ uploadId }), options.signal)).hash;
    } catch (failure) {
      // The app was updated in the middle of a file that takes minutes: the new server knows nothing of it (2026-12-24).
      if (failureCode(failure) !== "not_found" || begins >= BEGINS) throw failure;
      if (!whole || options.expectedHash === undefined) continue;
      // The server that was replaced may have written it already, its answer lost with the line.
      const there = await files.stat({ folder, path }).catch(() => null);
      if (there?.hash != null && there.size === size && there.hash !== options.expectedHash)
        return there.hash;
    }
  }
}

/** Saves bytes as a download in the browser, under `name`. */
export function downloadBytes(bytes: Uint8Array, name: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The failure's code when it is the app's (`conflict`, `not_found`, …). */
export function failureCode(failure: unknown): string | undefined {
  return (failure as { appError?: { code?: string } } | null)?.appError?.code;
}
