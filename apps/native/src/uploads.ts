/**
 * The files on their way into a chat's folder, and what went wrong with the last one. Kept beside the Files pages, not in
 * one of them: an upload goes on when its page is left, and one that failed after that was never told.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { useSyncExternalStore } from "react";

export interface Uploads {
  readonly files: readonly {
    readonly path: WorkspaceRelativePath;
    readonly name: string;
    readonly sent: number;
    readonly size: number;
  }[];
  /** What went wrong; null: nothing, or it was tapped away. */
  readonly failure: string | null;
}

const NONE: Uploads = { files: [], failure: null };

export class FolderUploads {
  #now: Uploads = NONE;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly now = (): Uploads => this.#now;

  #set(next: Partial<Uploads>): void {
    this.#now = { ...this.#now, ...next };
    for (const listener of this.#listeners) listener();
  }

  say(failure: string | null): void {
    if (failure !== this.#now.failure) this.#set({ failure });
  }

  /** Shows a file as on its way while `send` runs, which is given what to call with the bytes sent so far. */
  async during<T>(
    file: Omit<Uploads["files"][number], "sent">,
    send: (onSent: (bytes: number) => void) => Promise<T>,
  ): Promise<T> {
    this.#set({ files: [...this.#now.files, { ...file, sent: 0 }] });
    try {
      return await send((sent) =>
        this.#set({
          files: this.#now.files.map((each) =>
            each.path === file.path ? { ...each, sent } : each,
          ),
        }),
      );
    } finally {
      this.#set({ files: this.#now.files.filter(({ path }) => path !== file.path) });
    }
  }
}

const kept = new WeakMap<AppClient, Map<FolderPath, FolderUploads>>();

/** Those of a chat's folder: the same ones for every page of it. */
export function uploadsOf(client: AppClient, folder: FolderPath): FolderUploads {
  const ofServer = kept.get(client) ?? new Map<FolderPath, FolderUploads>();
  kept.set(client, ofServer);
  const uploads = ofServer.get(folder) ?? new FolderUploads();
  ofServer.set(folder, uploads);
  return uploads;
}

export const useUploads = (uploads: FolderUploads): Uploads =>
  useSyncExternalStore(uploads.subscribe, uploads.now);
