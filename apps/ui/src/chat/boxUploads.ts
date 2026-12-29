import type { AppClient } from "@omp-app/client";
import { type FolderPath, WorkspaceFilesPort, WorkspaceRelativePath } from "@omp-app/contracts";
import { keepBothName } from "../panels/files/names";
import { uploadBlob } from "../panels/files/transfer";
import type { AttachedFile } from "./attachedFiles";

/** How far a file is on its way, as its chip in the box shows it. */
export type UploadState = Pick<AttachedFile, "name" | "progress" | "failed">;

/** Where a box's files go: its chat's own folder on the server, omp's `local://`. */
export type BoxFolder = () => Promise<FolderPath>;

/**
 * A file on its way from a message box into the folder of the box's chat, under its own name, or `name (n).ext` when the
 * folder or the box's other files (`reserved`, read as the name is chosen) hold that name; never over a file already
 * there. It is not the box's own: it goes on while the chat or thread is left, and the box finds it again by the
 * file's id (`uploadOf`).
 */
export class BoxUpload {
  readonly #client: AppClient;
  readonly #file: File;
  #folder: BoxFolder;
  #reserved: () => ReadonlySet<string>;
  #state: UploadState;
  #abort = new AbortController();
  #heard: ((state: UploadState) => void) | null = null;

  constructor(
    client: AppClient,
    file: File,
    folder: BoxFolder,
    reserved: () => ReadonlySet<string>,
  ) {
    this.#client = client;
    this.#file = file;
    this.#folder = folder;
    this.#reserved = reserved;
    this.#state = { name: nameOf(file), progress: 0, failed: undefined };
  }

  get state(): UploadState {
    return this.#state;
  }

  /** Tells the box that shows the file of each step from now on; null when it goes. */
  follow(heard: ((state: UploadState) => void) | null): void {
    this.#heard = heard;
  }

  /** Sends it, the first time or once more after it failed. */
  start(): void {
    const abort = new AbortController();
    this.#abort = abort;
    this.#say({ progress: 0, failed: undefined });
    this.#send(abort.signal).then(
      () => this.#say({ progress: null }),
      (failure: unknown) => {
        if (!abort.signal.aborted)
          this.#say({ failed: failure instanceof Error ? failure.message : String(failure) });
      },
    );
  }

  /** Its box is another chat's now, a new one opened in the place of one not begun: it goes up into that one's folder. */
  goTo(folder: BoxFolder, reserved: () => ReadonlySet<string>): void {
    this.cancel();
    this.#folder = folder;
    this.#reserved = reserved;
    this.start();
  }

  cancel(): void {
    this.#abort.abort();
  }

  async #send(signal: AbortSignal): Promise<void> {
    const folder = await this.#folder();
    const files = this.#client.port(WorkspaceFilesPort);
    const listed = await files.list({ folder, showIgnored: true });
    const taken = new Set([...listed.entries.map((entry) => entry.name), ...this.#reserved()]);
    const wanted = nameOf(this.#file);
    const name = taken.has(wanted) ? keepBothName(wanted, taken) : wanted;
    this.#say({ name });
    // Read a chunk at a time as it goes (a phone never holds a big file whole), never over a file already there: one
    // that appeared meanwhile fails the upload instead.
    await uploadBlob(files, folder, WorkspaceRelativePath.parse(name), this.#file, {
      expectedHash: null,
      signal,
      onProgress: (sent) =>
        this.#say({ progress: this.#file.size === 0 ? 1 : sent / this.#file.size }),
    });
  }

  #say(change: Partial<UploadState>): void {
    this.#state = { ...this.#state, ...change };
    this.#heard?.(this.#state);
  }
}

const nameOf = (file: File): string => (file.name === "" ? "file" : file.name);

/** The uploads begun in this page, by the file's id in its box, until the file leaves the box. */
const UPLOADS = new Map<string, BoxUpload>();

export const uploadOf = (id: string): BoxUpload | undefined => UPLOADS.get(id);

export function beginUpload(id: string, upload: BoxUpload): void {
  UPLOADS.set(id, upload);
  upload.start();
}

/** The file left its box, sent or taken out: one still on its way stops. */
export function endUpload(id: string): void {
  UPLOADS.get(id)?.cancel();
  UPLOADS.delete(id);
}
