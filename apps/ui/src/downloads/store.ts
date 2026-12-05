import type { FolderPath, WorkspaceDownloadLink, WorkspaceRelativePath } from "@omp-app/contracts";
import { type Bridge, desktopBridge } from "../desktop/bridge";
import { nativeApp } from "../native/app";
import type { FilesClient } from "../panels/files/transfer";

/**
 * Every download a page starts (a file of the Files panel, the file viewer, a file a message names), shown while it runs
 * and how it ended (`DownloadsTray.tsx`). The server streams the file at a link (`files.downloadLink`), and each platform
 * downloads it its own way:
 * - the desktop app saves it in Downloads itself (`download_start`, `apps/desktop/src-tauri/src/file_downloads.rs`):
 *   progress, Cancel, then "Saved to …" with Show in folder;
 * - the iPhone app reads it here with progress and Cancel, then offers it in the share sheet;
 * - a browser downloads it with its own downloads list, which shows its progress and where it went.
 */
export type DownloadState = "running" | "browser" | "saved" | "shared" | "failed" | "cancelled";

export interface DownloadRow {
  readonly id: number;
  readonly name: string;
  /** The file's size; bytes so far while it runs. */
  readonly size: number;
  readonly got: number;
  readonly state: DownloadState;
  /** Where it was saved (desktop app), or why it failed. */
  readonly detail: string | null;
}

/** What a platform does with a link: reports bytes as they come, ends with where it went; rejects when it failed. */
export interface DownloadRun {
  readonly done: Promise<{
    readonly state: "saved" | "shared" | "browser";
    readonly detail: string | null;
  }>;
  cancel(): void;
  /** Shows the saved file in its folder (desktop app). */
  show?(): void;
}

export interface DownloadPlatform {
  /** The server's address a link's path is on. */
  base(): Promise<string>;
  run(url: string, link: WorkspaceDownloadLink, progress: (got: number) => void): DownloadRun;
}

/** A row that ended stays this long (a browser's hand-over: shorter), unless it failed. */
const ENDED_MS = 8000;
const BROWSER_MS = 4000;
/** How often the desktop app is asked how far it is. */
const POLL_MS = 250;

export class Downloads {
  #rows: readonly DownloadRow[] = [];
  readonly #runs = new Map<number, DownloadRun>();
  readonly #listeners = new Set<() => void>();
  #next = 1;
  readonly #platform: () => DownloadPlatform;

  constructor(platform: () => DownloadPlatform) {
    this.#platform = platform;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly snapshot = (): readonly DownloadRow[] => this.#rows;

  /** Downloads `path` of `folder`; never rejects: how it went shows in its row. */
  async start(files: FilesClient, folder: FolderPath, path: WorkspaceRelativePath): Promise<void> {
    const id = this.#next++;
    const name = path.split("/").at(-1) ?? path;
    this.#put({ id, name, size: 0, got: 0, state: "running", detail: null });
    try {
      const platform = this.#platform();
      const [link, base] = await Promise.all([
        files.downloadLink({ folder, path }),
        platform.base(),
      ]);
      if (this.#row(id)?.state === "cancelled") return;
      this.#update(id, { name: link.name, size: link.size });
      const run = platform.run(new URL(link.path, base).href, link, (got) =>
        this.#update(id, { got: Math.min(got, link.size) }),
      );
      this.#runs.set(id, run);
      const end = await run.done;
      this.#update(id, { state: end.state, detail: end.detail, got: link.size });
      this.#later(id, end.state === "browser" ? BROWSER_MS : ENDED_MS);
    } catch (failure) {
      if (this.#row(id)?.state === "cancelled") return;
      this.#update(id, { state: "failed", detail: reasonOf(failure) });
    } finally {
      // A row that ended keeps its run only for Show in folder.
      if (this.#row(id)?.state !== "saved") this.#runs.delete(id);
    }
  }

  cancel(id: number): void {
    if (this.#row(id)?.state !== "running") return;
    this.#runs.get(id)?.cancel();
    this.#update(id, { state: "cancelled", detail: null });
    this.#later(id, BROWSER_MS);
  }

  show(id: number): void {
    this.#runs.get(id)?.show?.();
  }

  dismiss(id: number): void {
    this.#runs.delete(id);
    this.#set(this.#rows.filter((row) => row.id !== id));
  }

  #later(id: number, ms: number): void {
    setTimeout(() => this.dismiss(id), ms);
  }

  #row(id: number): DownloadRow | undefined {
    return this.#rows.find((row) => row.id === id);
  }

  #put(row: DownloadRow): void {
    this.#set([...this.#rows, row]);
  }

  #update(id: number, change: Partial<DownloadRow>): void {
    this.#set(this.#rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  }

  #set(rows: readonly DownloadRow[]): void {
    this.#rows = rows;
    for (const listener of this.#listeners) listener();
  }
}

function reasonOf(failure: unknown): string {
  if (failure instanceof Error) return failure.message;
  return String(failure);
}

/** A browser: the link opened as a download, so the browser's own list shows it. */
export function browserPlatform(): DownloadPlatform {
  return {
    base: async () => window.location.origin,
    run(url, link) {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = link.name;
      anchor.click();
      return { done: Promise.resolve({ state: "browser", detail: null }), cancel() {} };
    },
  };
}

interface DesktopStatus {
  readonly got: number;
  readonly state: "running" | "saved" | "failed" | "cancelled";
  readonly path?: string;
  readonly error?: string;
}

/** The desktop app: it saves the file in Downloads itself, and is asked how far it is. */
export function desktopPlatform(bridge: Bridge): DownloadPlatform {
  return {
    base: async () => window.location.origin,
    run(url, link, progress) {
      const started = bridge.invoke("download_start", { url, name: link.name }) as Promise<number>;
      let stopped = false;
      const done = (async () => {
        const id = await started;
        for (;;) {
          const status = (await bridge.invoke("download_status", { id })) as DesktopStatus;
          progress(status.got);
          if (status.state === "saved")
            return { state: "saved" as const, detail: status.path ?? null };
          if (status.state === "failed") throw new Error(status.error ?? "The download failed.");
          if (status.state === "cancelled" || stopped) throw new Error("Cancelled.");
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
      })();
      return {
        done,
        cancel() {
          stopped = true;
          void started
            .then((id) => bridge.invoke("download_cancel", { id }))
            .catch(() => undefined);
        },
        show() {
          void started.then((id) => bridge.invoke("download_show", { id })).catch(() => undefined);
        },
      };
    },
  };
}

/** The iPhone app: the file read here with progress, then offered in the share sheet. */
export function phonePlatform(app: {
  server(): Promise<{ readonly origin: string } | null>;
  shareFile(blob: Blob, name: string): Promise<void>;
}): DownloadPlatform {
  return {
    async base() {
      const server = await app.server();
      if (server === null) throw new Error("The app is not paired with a server.");
      return server.origin;
    },
    run(url, link, progress) {
      const abort = new AbortController();
      const done = (async () => {
        const answer = await fetch(url, { signal: abort.signal });
        if (!answer.ok || answer.body === null)
          throw new Error((await answer.text()) || `HTTP ${answer.status}`);
        const reader = answer.body.getReader();
        const parts: Uint8Array[] = [];
        let got = 0;
        for (;;) {
          const { done: ended, value } = await reader.read();
          if (ended) break;
          parts.push(value);
          got += value.length;
          progress(got);
        }
        await app.shareFile(new Blob(parts as BlobPart[], { type: link.mediaType }), link.name);
        return { state: "shared" as const, detail: null };
      })();
      return { done, cancel: () => abort.abort() };
    },
  };
}

/** The page's downloads: the desktop app's, the iPhone app's or the browser's way, whichever this page runs in. */
export const downloads = new Downloads(() => {
  const bridge = desktopBridge();
  if (bridge !== null) return desktopPlatform(bridge);
  if (nativeApp !== null) return phonePlatform(nativeApp);
  return browserPlatform();
});
