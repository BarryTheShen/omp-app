import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  type WorkspaceFileOpenResult,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { whenNoneWaits } from "../../linkQuiet";
import { fromBase64 } from "./transfer";

/**
 * The small files of the chats' folders, whole: a file opens, and downloads, in one answer, and one that text on the
 * screen links to is here before it is tapped. On a slow link (Dec 24) the text of a file of 3.4 KB took 5.8 s to show,
 * then its download asked for all of it once more, over a new connection. Kept in memory only, the ones used last
 * longest.
 */

/** A file's stat with what it holds; neither text nor bytes for a longer one, which is read by its parts. */
export type OpenedFile = WorkspaceFileOpenResult;

/** What is loaded before anyone taps its link: the notes, plans and settings a reply points to. */
const AHEAD_BYTES = 64 * 1024;
/** What is kept, in characters as they came. */
const KEPT_CHARS = 8 * 1024 * 1024;
/** Links waiting at most; the ones shown last go first. */
const MOST_WAITING = 12;

type Client = Pick<AppClient, "port" | "hasCapability" | "quietMs" | "callsWaiting">;

/** The bytes of a file that came whole; null for a longer one. */
export function bytesOf(file: OpenedFile): Uint8Array | null {
  if (file.text !== undefined) return new TextEncoder().encode(file.text);
  return file.bytes === undefined ? null : fromBase64(file.bytes);
}

const heldChars = (file: OpenedFile): number => file.text?.length ?? file.bytes?.length ?? 0;
/** Whether the file came with what it holds. */
export const isWhole = (file: OpenedFile): boolean =>
  file.text !== undefined || file.bytes !== undefined;
const sameVersion = (a: WorkspaceStatResult, b: WorkspaceStatResult): boolean =>
  a.kind === b.kind && a.size === b.size && a.modifiedMs === b.modifiedMs && a.hash === b.hash;

export class OpenedFiles {
  readonly #client: Client;
  readonly #kept = new Map<string, OpenedFile>();
  #chars = 0;
  /** Files on their way, so a tap on one that loads ahead waits for that answer rather than for a second one. */
  readonly #coming = new Map<string, Promise<OpenedFile>>();
  /** The links on the screen whose files are not here yet, the one shown last at the end. */
  readonly #wanted = new Map<string, { folder: FolderPath; path: WorkspaceRelativePath }>();
  /** Files not worth asking for ahead again: longer ones, and links to nothing. */
  readonly #passed = new Set<string>();
  #loading = false;

  constructor(client: Client) {
    this.#client = client;
  }

  /** The file as it last came, whole; null when it is not here. It may have changed since: `current` says. */
  kept(folder: FolderPath, path: WorkspaceRelativePath): OpenedFile | null {
    const key = keyOf(folder, path);
    const file = this.#kept.get(key);
    if (file === undefined) return null;
    this.#kept.delete(key);
    this.#kept.set(key, file);
    return file;
  }

  /** Whether `file` is still what the folder holds. */
  async current(
    folder: FolderPath,
    path: WorkspaceRelativePath,
    file: Pick<OpenedFile, "stat">,
  ): Promise<boolean> {
    try {
      const stat = await this.#client.port(WorkspaceFilesPort).stat({ folder, path });
      return sameVersion(file.stat, stat);
    } catch (failure) {
      if (failure instanceof AppFailure && failure.appError.code === "not_found")
        this.drop(folder, path);
      throw failure;
    }
  }

  /** The file as it is now, in one round trip; its stat alone when it is longer than a chunk, or the server is older. */
  async open(folder: FolderPath, path: WorkspaceRelativePath): Promise<OpenedFile> {
    const coming = this.#coming.get(keyOf(folder, path));
    return coming ?? this.#read(folder, path, MAX_FILE_CHUNK_BYTES);
  }

  /**
   * The file as it is now, to show in place of the one shown; null once something is `typed` in that, also while the
   * answer was on its way: over a slow line that is seconds, and what was typed in them was gone with the older text.
   */
  async openOver(
    typed: () => boolean,
    folder: FolderPath,
    path: WorkspaceRelativePath,
  ): Promise<OpenedFile | null> {
    if (typed()) return null;
    const file = await this.open(folder, path);
    return typed() ? null : file;
  }

  /**
   * The file as it is now: whole when it is as small as those loaded ahead, else its stat. One that is here already and
   * did not change costs its stat alone.
   */
  async look(folder: FolderPath, path: WorkspaceRelativePath): Promise<OpenedFile> {
    const coming = this.#coming.get(keyOf(folder, path));
    if (coming !== undefined) return coming;
    const kept = this.kept(folder, path);
    if (kept !== null && (await this.current(folder, path, kept))) return kept;
    return this.#read(folder, path, AHEAD_BYTES);
  }

  /** The file was written from here, or is gone. */
  drop(folder: FolderPath, path: WorkspaceRelativePath): void {
    const key = keyOf(folder, path);
    const kept = this.#kept.get(key);
    if (kept !== undefined) this.#chars -= heldChars(kept);
    this.#kept.delete(key);
    this.#passed.delete(key);
  }

  /** Text on the screen links to these files: small ones are loaded once the link is free, until it is let go. */
  ahead(folder: FolderPath, paths: readonly WorkspaceRelativePath[]): () => void {
    if (!this.#client.hasCapability("host.file-open")) return () => undefined;
    const keys = paths.map((path) => keyOf(folder, path));
    for (const [at, path] of paths.entries()) {
      const key = keys[at] ?? "";
      if (this.#kept.has(key) || this.#coming.has(key) || this.#passed.has(key)) continue;
      this.#wanted.delete(key);
      this.#wanted.set(key, { folder, path });
    }
    for (const oldest of this.#wanted.keys()) {
      if (this.#wanted.size <= MOST_WAITING) break;
      this.#wanted.delete(oldest);
    }
    void this.#load();
    return () => {
      for (const key of keys) this.#wanted.delete(key);
    };
  }

  async #load(): Promise<void> {
    if (this.#loading) return;
    this.#loading = true;
    try {
      while (this.#wanted.size > 0) {
        await whenNoneWaits(this.#client);
        const [key, file] = [...this.#wanted].at(-1) ?? [];
        if (key === undefined || file === undefined) break;
        this.#wanted.delete(key);
        try {
          if (!isWhole(await this.#read(file.folder, file.path, AHEAD_BYTES)))
            this.#passed.add(key);
        } catch (failure) {
          // A link to nothing: a tap asks again, and says what is wrong. The line went: the next text shown asks again.
          if (failure instanceof AppFailure) this.#passed.add(key);
        }
      }
    } finally {
      this.#loading = false;
    }
  }

  #read(folder: FolderPath, path: WorkspaceRelativePath, most: number): Promise<OpenedFile> {
    const key = keyOf(folder, path);
    const files = this.#client.port(WorkspaceFilesPort);
    const coming = this.#client.hasCapability("host.file-open")
      ? files.open({ folder, path, most })
      : files.stat({ folder, path }).then((stat): OpenedFile => ({ stat }));
    const done = coming
      .then((file) => {
        this.drop(folder, path);
        if (isWhole(file)) this.#keep(key, file);
        return file;
      })
      .finally(() => {
        if (this.#coming.get(key) === done) this.#coming.delete(key);
      });
    this.#coming.set(key, done);
    return done;
  }

  #keep(key: string, file: OpenedFile): void {
    this.#kept.set(key, file);
    this.#chars += heldChars(file);
    for (const [oldest, one] of this.#kept) {
      if (this.#chars <= KEPT_CHARS) break;
      this.#kept.delete(oldest);
      this.#chars -= heldChars(one);
    }
  }
}

const keyOf = (folder: FolderPath, path: WorkspaceRelativePath): string => `${folder}\0${path}`;

const OPENED = new WeakMap<object, OpenedFiles>();
/** The connection's opened files, shared by every screen of it. */
export function openedFiles(client: Client): OpenedFiles {
  let opened = OPENED.get(client);
  if (opened === undefined) {
    opened = new OpenedFiles(client);
    OPENED.set(client, opened);
  }
  return opened;
}
