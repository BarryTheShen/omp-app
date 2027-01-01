/**
 * A file of a chat's folder read, written and shared over the app's connection, as the web app's Files panel does
 * (`apps/ui/src/panels/files/transfer.ts`, `save.ts`): read a chunk at a time, again from the start when the file changed
 * between chunks; written a chunk at a time, over the version read only (a hash check), which the server refuses as a
 * conflict when the file changed since.
 */
import { type AppClient, LinkLost, noteStep, Tries } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  type WorkspaceDownloadLink,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { File, FileMode, Paths } from "expo-file-system";
import { Share } from "react-native";
import { SEND_TRIES, SEND_WITHIN_MS } from "../../ui/src/chat/sendOnce";
import { isWhole, type OpenedFile, openedFiles } from "../../ui/src/panels/files/openedFiles";
import { toBase64 } from "./utf8";

/** How many times a read starts again because the file changed while it was read. */
const RESTARTS = 3;

/** A file as the server sent it. */
export interface ReadFile {
  /** Its bytes in base64, one piece after the other; joined they are the base64 of the whole. */
  readonly pieces: readonly string[];
  /** The bytes read, and the file's whole size (more when only its start was read). */
  readonly read: number;
  readonly size: number;
}

/** A piece's bytes: a number that base64 writes without padding, so the pieces can be joined as they are. */
const PIECE_BYTES = MAX_FILE_CHUNK_BYTES - (MAX_FILE_CHUNK_BYTES % 3);
const bytesIn = (base64: string): number =>
  (base64.length / 4) * 3 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);

/** The file, or its first `limit` bytes. */
export async function readFile(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  limit = Number.POSITIVE_INFINITY,
): Promise<ReadFile> {
  const files = client.port(WorkspaceFilesPort);
  for (let attempt = 0; attempt <= RESTARTS; attempt++) {
    const pieces: string[] = [];
    let offset = 0;
    let size = -1;
    let modifiedMs = -1;
    let changed = false;
    for (;;) {
      const length = Math.max(1, Math.min(PIECE_BYTES, limit - offset));
      const read = await files.read({ folder, path, offset, length });
      if (size === -1) {
        size = read.size;
        modifiedMs = read.modifiedMs;
      } else if (read.size !== size || read.modifiedMs !== modifiedMs) {
        changed = true;
        break;
      }
      const got = bytesIn(read.bytes);
      if (got > 0) pieces.push(read.bytes);
      offset += got;
      if (got === 0 || offset >= Math.min(size, limit)) break;
    }
    if (!changed) return { pieces, read: offset, size };
  }
  throw new Error("The file kept changing while it was being read.");
}

export type Written =
  | { readonly kind: "saved"; readonly hash: string }
  | { readonly kind: "conflict" };

/** An upload whose server let go of it (it was replaced, or the line was away for too long) begins anew this often. */
const BEGINS = 5;

/** A call made again while the line takes its answer away. */
async function overDrops<T>(call: () => Promise<T>): Promise<T> {
  const tries = new Tries(SEND_TRIES, SEND_WITHIN_MS);
  for (let again = false; ; again = true) {
    const last = tries.begin();
    try {
      return await call();
    } catch (failure) {
      if (!(failure instanceof LinkLost)) throw again ? new RefusedAgain(failure) : failure;
      if (last) throw failure;
    }
  }
}

/** What a call made again failed with: the one before it may be why. */
class RefusedAgain extends Error {
  constructor(readonly why: unknown) {
    super(failureText(why));
  }
}

const codeOf = (failure: unknown): string | null =>
  failure instanceof AppFailure ? failure.appError.code : null;

/**
 * Sends `size` bytes as the file, `piece` by piece. A line that drops costs the piece that was on its way, not the
 * upload: each is asked for again until its answer comes, and a server that knows the upload no more gets it anew.
 */
async function upload(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  expected: string | null | undefined,
  size: number,
  piece: (offset: number, length: number) => Promise<Uint8Array>,
  onProgress: (sent: number) => void,
): Promise<Written> {
  const files = client.port(WorkspaceFilesPort);
  for (let begins = 1; ; begins++) {
    let at: "begin" | "pieces" | "commit" = "begin";
    try {
      const { uploadId } = await overDrops(() =>
        files.beginWrite({
          folder,
          path,
          ...(expected === undefined ? {} : { expectedHash: expected }),
        }),
      );
      at = "pieces";
      for (let offset = 0; offset < size; offset += MAX_FILE_CHUNK_BYTES) {
        const bytes = await piece(offset, Math.min(MAX_FILE_CHUNK_BYTES, size - offset));
        const encoded = toBase64(bytes);
        await overDrops(() => files.writeChunk({ uploadId, offset, bytes: encoded }));
        onProgress(offset + bytes.length);
      }
      at = "commit";
      const { hash } = await overDrops(() => files.commit({ uploadId }));
      return { kind: "saved", hash };
    } catch (failure) {
      const again = failure instanceof RefusedAgain;
      const why = again ? failure.why : failure;
      // The commit whose answer was lost may have been done by a server that was replaced since.
      if (again && at === "commit" && codeOf(why) === "not_found") {
        const there = await files.stat({ folder, path }).catch(() => null);
        if (there !== null && there.size === size && there.hash !== null && there.hash !== expected)
          return { kind: "saved", hash: there.hash };
      }
      if (codeOf(why) === "conflict") return { kind: "conflict" };
      // Not known any more; or a piece the server has already, which one of before Dec 23 refuses.
      const anew = codeOf(why) === "not_found" || (again && codeOf(why) === "invalid_args");
      if (at === "begin" || !anew || begins >= BEGINS) throw why;
    }
  }
}

/**
 * Writes `bytes` as the file. `expected`: the hash of the version it replaces, null for a file that must not be there
 * yet, undefined to write over whatever is there.
 */
export function writeBytes(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  bytes: Uint8Array,
  expected?: string | null,
): Promise<Written> {
  const piece = async (offset: number, length: number) => bytes.subarray(offset, offset + length);
  return upload(client, folder, path, expected, bytes.length, piece, () => undefined);
}

/**
 * Sends a file of the phone (a picked one) as the file `path`, a chunk at a time, read from the phone as it goes.
 * `expected` as for `writeBytes`; `onProgress` hears the bytes sent.
 */
export async function sendFile(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  file: { readonly uri: string; readonly size: number },
  expected: string | null | undefined,
  onProgress: (sent: number) => void,
): Promise<Written> {
  const handle = new File(file.uri).open();
  try {
    const piece = (offset: number, length: number) => {
      handle.offset = offset;
      return handle.readBytes(length);
    };
    const size = handle.size ?? file.size;
    return await upload(client, folder, path, expected, size, piece, onProgress);
  } finally {
    handle.close();
  }
}

/** A file that came whole, or lies on the phone at `uri` (a picture the text shows). */
export type FileHere = OpenedFile & { readonly uri?: string };

/** A file of the phone's cache, for the share sheet; iOS removes it when it needs the room. */
async function cached(
  name: string,
  { text, bytes = "", uri }: Omit<FileHere, "stat">,
): Promise<File> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  if (uri !== undefined) await new File(uri).copy(file);
  else if (text !== undefined) await file.write(text);
  else await file.write(bytes, { encoding: "base64" });
  return file;
}

/** The iOS share sheet for a file's bytes (Save to Files, AirDrop, another app; Quick Look shows it at the top). */
export async function shareBase64(name: string, bytes: string): Promise<void> {
  await Share.share({ url: (await cached(name, { bytes })).uri });
}

/** A part of a download: a minute or less on a thin line. */
const PART_BYTES = 4 * 1024 * 1024;
/** How often in a row one part is tried: over some three minutes without a line. */
const PART_TRIES = 25;
const CHANGED = "The file changed while it was being downloaded.";

/** Bytes on the phone so far, of the file's size. */
export type DownloadProgress = (got: number, size: number) => void;

/**
 * A file of the chat's folder downloaded to the phone, then offered in the share sheet; `ready` hears its size as the
 * sheet opens. A small one comes whole over the connection there is, and `whole`, one that is on the phone already (the
 * file on the screen), needs none: 3.4 KB that were being read took a link and a new connection to come once more. The
 * server streams a longer one at a link (`downloadLink`) and iOS downloads it itself, with its progress, so a file of
 * any size never sits in the app's memory; `signal` cancels it. It comes part by part, and a line that drops costs the
 * part it was at: 100 MB over a cross-border link hardly ever arrived in one go. A server older than links sends it in
 * pieces, as before.
 */
export async function downloadToShare(
  client: AppClient,
  origin: string,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  progress: DownloadProgress,
  signal: AbortSignal,
  whole: FileHere | null = null,
  ready: (size: number) => void = () => undefined,
): Promise<void> {
  const small: FileHere = whole ?? (await openedFiles(client).open(folder, path));
  if (signal.aborted) return;
  if (isWhole(small) || small.uri !== undefined) {
    const file = await cached(path.split("/").at(-1) ?? path, small);
    ready(small.stat.size);
    await Share.share({ url: file.uri });
    return;
  }
  const files = client.port(WorkspaceFilesPort);
  let link: WorkspaceDownloadLink;
  try {
    link = await files.downloadLink({ folder, path });
  } catch (failure) {
    if (!(failure instanceof AppFailure && failure.appError.message.startsWith("Unknown method ")))
      throw failure;
    const { pieces, size } = await readFile(client, folder, path);
    if (signal.aborted) return;
    ready(size);
    await shareBase64(path.split("/").at(-1) ?? path, pieces.join(""));
    return;
  }
  // Named by its path, never as the server says: a name with `..` in it would write over the app's own files.
  const file = new File(Paths.cache, path.split("/").at(-1) ?? path);
  await downloadInto(client, origin, folder, path, link, file, progress, signal);
  ready(link.size);
  await Share.share({ url: file.uri });
}

/**
 * A file of the chat's folder downloaded into `file` by its link, part by part: a line that drops costs the part it was
 * at. `signal` cancels it.
 */
export async function downloadInto(
  client: AppClient,
  origin: string,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  first: WorkspaceDownloadLink,
  file: File,
  progress: DownloadProgress = () => undefined,
  signal: AbortSignal = new AbortController().signal,
): Promise<void> {
  const files = client.port(WorkspaceFilesPort);
  let link = first;
  if (file.exists) file.delete();
  file.create();
  const { size } = link;
  const handle = file.open(FileMode.ReadWrite);
  // iOS fetches each part into a file of its own: one the line breaks off is not there at all.
  const part = new File(`${file.uri}.part`);
  try {
    for (let start = 0, tries = 0; start < size; ) {
      const length = Math.min(PART_BYTES, size - start);
      const asked = performance.now();
      progress(start, size);
      try {
        await File.downloadFileAsync(`${origin}${link.path}`, part, {
          idempotent: true,
          signal,
          headers: { Range: `bytes=${start}-${start + length - 1}` },
          onProgress: ({ bytesWritten }) => progress(start + bytesWritten, size),
        });
      } catch (failure) {
        const refused = /status (\d+)/.exec(failureText(failure))?.[1];
        if (signal.aborted || ++tries >= PART_TRIES) throw failure;
        if (refused === "404") {
          // Its link has run out (it works for ten minutes), or the server that made it was replaced: another one.
          link = await files.downloadLink({ folder, path });
          if (link.size !== size) throw new Error(CHANGED);
        } else if (refused?.startsWith("4")) throw failure;
        else await waited(Math.min(tries * 1_000, 10_000), signal);
        continue;
      }
      noteStep("answer download", { took: performance.now() - asked, kb: length / 1024 }, asked);
      const bytes = await part.bytes();
      if (bytes.length !== length) throw new Error(CHANGED);
      handle.offset = start;
      await handle.writeBytes(bytes);
      start += length;
      tries = 0;
    }
    progress(size, size);
  } finally {
    handle.close();
    if (part.exists) part.delete();
  }
}

/** Resolves after `ms`, or at once when `signal` ends the wait. */
function waited(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** The words of a failure, for a status line. */
export const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
