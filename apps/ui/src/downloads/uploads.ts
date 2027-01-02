import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { cutOffByReload } from "../cutOff";
import { childPath, keepBothName } from "../panels/files/names";
import { failureCode, uploadBlob } from "../panels/files/transfer";

export type UploadState = "waiting" | "running" | "saved" | "failed" | "cancelled";

export interface UploadRow {
  readonly id: number;
  /** Its name in the folder: another than the picked file's when both are kept. */
  readonly name: string;
  readonly directory: string;
  readonly size: number;
  readonly sent: number;
  readonly state: UploadState;
  /** Why it failed. */
  readonly detail: string | null;
  /** What can be done about a failure: the same once more, or in place of the file that is there. */
  readonly again: "retry" | "replace" | null;
}

/** What to do with the picked files whose names the folder has already. */
export type TakenChoice = "replace" | "keep" | "skip";
export interface TakenQuestion {
  readonly names: readonly string[];
  readonly directory: string;
}

/** Where files go, and who hears of each that is there. */
export interface UploadPlace {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly directory: string;
  /** The names the folder has, as it was last listed. */
  readonly taken: ReadonlySet<string>;
  readonly onSaved: () => void;
}

interface Upload {
  readonly id: number;
  readonly place: UploadPlace;
  readonly file: Blob;
  readonly name: string;
  readonly overwrite: boolean;
  readonly abort: AbortController;
}

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** A row that ended well, or was cancelled, stays this long. */
const ENDED_MS = 4_000;

/**
 * The files the Files panel puts into a folder, one after the other, shown with the downloads (`DownloadsTray.tsx`). They
 * are the page's, not the panel's: in the panel's own state they went on unseen once another tab or chat was in front,
 * what failed was told to nobody, and a question about a taken name held the files after it for good.
 */
export class Uploads {
  #rows: readonly UploadRow[] = [];
  #questions: readonly (TakenQuestion & { readonly answer: (choice: TakenChoice) => void })[] = [];
  readonly #uploads = new Map<number, Upload>();
  readonly #listeners = new Set<() => void>();
  #last: Promise<void> = Promise.resolve();
  #next = 1;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  readonly snapshot = (): readonly UploadRow[] => this.#rows;
  /** The question to answer now, before any file of its pick goes up. */
  readonly question = (): TakenQuestion | null => this.#questions[0] ?? null;

  answer(choice: TakenChoice): void {
    const [asked, ...rest] = this.#questions;
    this.#questions = rest;
    this.#tell();
    asked?.answer(choice);
  }

  /** Puts `files` into `place`, asking once about the names that are there already. */
  async start(place: UploadPlace, files: readonly File[]): Promise<void> {
    const names = files.map((file) => file.name).filter((name) => place.taken.has(name));
    const choice = names.length === 0 ? "keep" : await this.#ask(names, place.directory);
    const taken = new Set(place.taken);
    for (const file of files) {
      const there = place.taken.has(file.name);
      if (there && choice === "skip") continue;
      const overwrite = there && choice === "replace";
      const name = !overwrite && taken.has(file.name) ? keepBothName(file.name, taken) : file.name;
      taken.add(name);
      this.#add(place, file, name, overwrite);
    }
  }

  cancel(id: number): void {
    const row = this.#rows.find((each) => each.id === id);
    if (row?.state !== "running" && row?.state !== "waiting") return;
    this.#uploads.get(id)?.abort.abort();
    this.#ended(id, "cancelled");
  }

  /** Sends one that failed once more; over the file that is there, when that is why. */
  again(id: number): void {
    const upload = this.#uploads.get(id);
    const row = this.#rows.find((each) => each.id === id);
    if (upload === undefined || row === undefined || row.again === null) return;
    const overwrite = upload.overwrite || row.again === "replace";
    this.dismiss(id);
    this.#add(upload.place, upload.file, upload.name, overwrite);
  }

  dismiss(id: number): void {
    this.#uploads.delete(id);
    this.#rows = this.#rows.filter((row) => row.id !== id);
    this.#tell();
  }

  #ask(names: readonly string[], directory: string): Promise<TakenChoice> {
    return new Promise((answer) => {
      this.#questions = [...this.#questions, { names, directory, answer }];
      this.#tell();
    });
  }

  #add(place: UploadPlace, file: Blob, name: string, overwrite: boolean): void {
    const id = this.#next++;
    const tooLarge = file.size > MAX_UPLOAD_BYTES;
    this.#rows = [
      ...this.#rows,
      {
        id,
        name,
        directory: place.directory,
        size: file.size,
        sent: 0,
        state: tooLarge ? "failed" : "waiting",
        detail: tooLarge ? "The file is larger than 100 MB." : null,
        again: null,
      },
    ];
    this.#tell();
    if (tooLarge) return;
    this.#uploads.set(id, { id, place, file, name, overwrite, abort: new AbortController() });
    this.#last = this.#last.then(() => this.#run(id));
  }

  async #run(id: number): Promise<void> {
    const upload = this.#uploads.get(id);
    if (upload === undefined || upload.abort.signal.aborted) return;
    const { place, file, name, overwrite, abort } = upload;
    this.#update(id, { state: "running" });
    try {
      await uploadBlob(
        place.client.port(WorkspaceFilesPort),
        place.folder,
        childPath(place.directory, name) as WorkspaceRelativePath,
        file,
        {
          ...(overwrite ? {} : { expectedHash: null }),
          signal: abort.signal,
          onProgress: (sent) => this.#update(id, { sent }),
        },
      );
      this.#ended(id, "saved");
      place.onSaved();
    } catch (failure) {
      if (abort.signal.aborted) return;
      const there = failureCode(failure) === "conflict";
      this.#update(id, {
        state: "failed",
        detail: there
          ? "A file with this name already exists."
          : failure instanceof Error
            ? failure.message
            : String(failure),
        again: there ? "replace" : "retry",
      });
    }
  }

  #ended(id: number, state: "saved" | "cancelled"): void {
    this.#update(id, { state });
    setTimeout(() => this.dismiss(id), ENDED_MS);
  }

  #update(id: number, change: Partial<UploadRow>): void {
    this.#rows = this.#rows.map((row) => (row.id === id ? { ...row, ...change } : row));
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** The page's uploads into its folders. */
export const uploads = new Uploads();
cutOffByReload(() =>
  uploads.snapshot().some(({ state }) => state === "waiting" || state === "running"),
);
