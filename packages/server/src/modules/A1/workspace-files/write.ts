import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  FileHash,
  FolderPath,
  WorkspaceBeginWriteArgs,
  WorkspaceFilesId,
  WorkspaceMoveArgs,
  WorkspaceRelativePath,
  WorkspaceWriteChunkArgs,
} from "@omp-app/contracts";
import { compareAndSwapFile, writeFileAtomic } from "../fs/atomic-file";
import {
  assertNotInGit,
  conflictFailure,
  folderRoot,
  held,
  invalidFailure,
  linkTargetInside,
  notFoundFailure,
  permissionFailure,
  resolveInside,
} from "./paths";

/** An upload larger than this is refused: the largest file a viewer opens. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** An upload that gets no chunk for this long is dropped with its bytes. */
export const UPLOAD_IDLE_MS = 10 * 60_000;

/** Who changed what, for the server log; a file's contents are never logged. */
export type WorkspaceFilesLog = (event: string, fields: Readonly<Record<string, string>>) => void;

export interface WorkspaceWritesDeps {
  /** The app's data folder: uploads wait in `uploads/` until they commit. */
  readonly dataDir: string;
  readonly now: () => number;
  readonly log: WorkspaceFilesLog;
}

interface Upload {
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
  readonly expectedHash: FileHash | null | undefined;
  readonly file: string;
  readonly device: string;
  received: number;
  touchedMs: number;
  /** What is done with it, one after the other: a call sent again may come while the first of it still runs. */
  work: Promise<unknown>;
}

/**
 * Writes into a chat's folder (#2782). An upload's bytes go to a temp file under the app's data folder, in order; its
 * commit replaces the file through `compareAndSwapFile`, so a file that changed since it was opened (its hash no longer
 * the expected one) is left as it was and the commit fails with `conflict`. Moves never overwrite; nothing is written
 * under `.git`.
 */
export class WorkspaceWrites {
  readonly #deps: WorkspaceWritesDeps;
  readonly #uploads = new Map<WorkspaceFilesId, Upload>();
  /** What a commit answered, kept as long as an idle upload: a page whose answer was lost with the line asks again. */
  readonly #committed = new Map<
    WorkspaceFilesId,
    { readonly atMs: number; readonly done: Promise<{ hash: FileHash }> }
  >();
  #cleared: Promise<void> | undefined;

  constructor(deps: WorkspaceWritesDeps) {
    this.#deps = deps;
  }

  get #uploadDir(): string {
    return join(this.#deps.dataDir, "uploads");
  }

  async beginWrite(
    args: WorkspaceBeginWriteArgs,
    device: string,
  ): Promise<{ uploadId: WorkspaceFilesId }> {
    await this.dropIdle();
    const root = await folderRoot(args.folder);
    const resolved = await resolveInside(root, args.path);
    assertNotInGit(root, args.path, resolved);
    if (resolved.found?.isDirectory()) throw invalidFailure(`${args.path} is a folder.`);
    const uploadId = randomUUID() as WorkspaceFilesId;
    // What an earlier server was still being sent when it ended is nobody's any more.
    this.#cleared ??= rm(this.#uploadDir, { recursive: true, force: true });
    await this.#cleared;
    await mkdir(this.#uploadDir, { recursive: true, mode: 0o700 });
    const file = join(this.#uploadDir, uploadId);
    await writeFile(file, new Uint8Array(), { mode: 0o600 });
    this.#uploads.set(uploadId, {
      folder: args.folder,
      path: args.path,
      expectedHash: args.expectedHash,
      file,
      device,
      received: 0,
      touchedMs: this.#deps.now(),
      work: Promise.resolve(),
    });
    return { uploadId };
  }

  async writeChunk(args: WorkspaceWriteChunkArgs): Promise<{ received: number }> {
    const upload = this.#upload(args.uploadId);
    return await this.#inOrder(upload, async () => {
      const bytes = Buffer.from(args.bytes, "base64");
      upload.touchedMs = this.#deps.now();
      // A chunk that is in already comes again when its answer was lost with the line.
      if (args.offset + bytes.length <= upload.received) return { received: upload.received };
      if (args.offset !== upload.received) {
        throw invalidFailure(
          `The upload is out of order. The next part starts at byte ${args.offset}, but ${upload.received} bytes have arrived. Upload the file again.`,
        );
      }
      if (upload.received + bytes.length > MAX_UPLOAD_BYTES) {
        await this.#drop(args.uploadId);
        throw invalidFailure("The file is larger than the maximum of 100 MiB.");
      }
      await appendFile(upload.file, bytes);
      upload.received += bytes.length;
      return { received: upload.received };
    });
  }

  async commit(args: { readonly uploadId: WorkspaceFilesId }): Promise<{ hash: FileHash }> {
    const before = this.#committed.get(args.uploadId);
    if (before !== undefined) return await before.done;
    const upload = this.#upload(args.uploadId);
    const done = this.#inOrder(upload, () => this.#put(args.uploadId, upload));
    this.#committed.set(args.uploadId, { atMs: this.#deps.now(), done });
    return await done;
  }

  #inOrder<T>(upload: Upload, work: () => Promise<T>): Promise<T> {
    const done = upload.work.then(work);
    upload.work = done.catch(() => undefined);
    return done;
  }

  /** The file as it is now goes to its place, with the rights the one there has (a new one, those any new file gets). */
  async #put(uploadId: WorkspaceFilesId, upload: Upload): Promise<{ hash: FileHash }> {
    try {
      // The path is taken again: its directory may have moved since the upload began.
      const root = await folderRoot(upload.folder);
      const resolved = await resolveInside(root, upload.path);
      assertNotInGit(root, upload.path, resolved);
      if (resolved.found?.isDirectory()) throw invalidFailure(`${upload.path} is a folder.`);
      let { target, found } = resolved;
      if (found?.isSymbolicLink()) {
        // The file it leads to is written; the link stays one.
        const real = await linkTargetInside(root, target);
        if (real === null)
          throw permissionFailure(`${upload.path} is a link to a place outside the folder.`);
        target = real;
        found = await stat(real);
      }
      const mode = found === null ? 0o666 & ~process.umask() : found.mode & 0o7777;
      const content = await readFile(upload.file);
      const { hash } =
        upload.expectedHash === undefined
          ? await writeFileAtomic(target, content, { mode })
          : await compareAndSwapFile(target, content, upload.expectedHash, { mode });
      this.#deps.log("workspace_files.write", {
        path: upload.path,
        bytes: String(content.length),
        device: upload.device,
        ...(upload.expectedHash === undefined ? { overwrite: "true" } : {}),
      });
      return { hash: hash as FileHash };
    } finally {
      await this.#drop(uploadId);
    }
  }

  async createDirectory(
    args: { readonly folder: FolderPath; readonly path: WorkspaceRelativePath },
    device: string,
  ): Promise<Record<string, never>> {
    const root = await folderRoot(args.folder);
    const resolved = await resolveInside(root, args.path);
    assertNotInGit(root, args.path, resolved);
    if (resolved.found !== null) throw conflictFailure(`${args.path} already exists.`);
    await held(resolved.target, (path) => mkdir(path));
    this.#deps.log("workspace_files.create_directory", { path: args.path, device });
    return {};
  }

  /** A rename or a move; the place it goes to must be free. A symlink moves as the link. */
  async move(args: WorkspaceMoveArgs, device: string): Promise<Record<string, never>> {
    const root = await folderRoot(args.folder);
    const from = await resolveInside(root, args.from);
    const to = await resolveInside(root, args.to);
    assertNotInGit(root, args.from, from);
    assertNotInGit(root, args.to, to);
    if (from.found === null) throw notFoundFailure(`${args.from} does not exist.`);
    if (to.found !== null) throw conflictFailure(`${args.to} already exists.`);
    if (from.found.isDirectory() && `${to.target}/`.startsWith(`${from.target}/`)) {
      throw invalidFailure("A folder cannot be moved into itself.");
    }
    await held(from.target, (source) => held(to.target, (place) => rename(source, place)));
    this.#deps.log("workspace_files.move", { from: args.from, to: args.to, device });
    return {};
  }

  /** Drops the uploads that got no chunk for `UPLOAD_IDLE_MS`, with their bytes. */
  async dropIdle(): Promise<void> {
    const now = this.#deps.now();
    for (const [uploadId, upload] of [...this.#uploads]) {
      if (now - upload.touchedMs >= UPLOAD_IDLE_MS) await this.#drop(uploadId);
    }
    for (const [uploadId, { atMs }] of [...this.#committed]) {
      if (now - atMs >= UPLOAD_IDLE_MS) this.#committed.delete(uploadId);
    }
  }

  /** Uploads not yet committed or dropped. */
  get pending(): number {
    return this.#uploads.size;
  }

  #upload(uploadId: WorkspaceFilesId): Upload {
    const upload = this.#uploads.get(uploadId);
    if (upload === undefined)
      throw notFoundFailure(
        "This upload no longer exists. It was finished, canceled or unused for too long.",
      );
    return upload;
  }

  async #drop(uploadId: WorkspaceFilesId): Promise<void> {
    const upload = this.#uploads.get(uploadId);
    if (upload === undefined) return;
    this.#uploads.delete(uploadId);
    await rm(upload.file, { force: true });
  }
}
