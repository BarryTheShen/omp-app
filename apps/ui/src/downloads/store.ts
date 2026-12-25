import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type WorkspaceDownloadLink,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { type Bridge, desktopBridge } from "../desktop/bridge";
import { bytesOf, openedFiles } from "../panels/files/openedFiles";
import { downloadBytes } from "../panels/files/transfer";
import { waitOnShow } from "../perf/waits";

/**
 * Every download a page starts (a file of the Files panel, the file viewer, a file a message names), shown while it runs
 * and how it ended (`DownloadsTray.tsx`). The server streams the file at a link (`files.downloadLink`), and each platform
 * downloads it its own way:
 * - the desktop app saves it in Downloads itself (`download_start`, `apps/desktop/src-tauri/src/file_downloads.rs`):
 *   progress, Cancel, then "Saved to …" with Show in folder;
 * - a browser downloads it with its own downloads list, which shows its progress and where it went. A small file, or one
 *   that is shown already, it saves from this page (`save`): a link's request opens a connection of its own, four round
 *   trips for a file of a few KB.
 * How long each took is told as a wait with the file's size (`files: a download`); without one, it is how long until the
 * browser took the file over, whose end the page does not hear.
 */
export type DownloadState = "running" | "browser" | "saved" | "failed" | "cancelled";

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
    readonly state: "saved" | "browser";
    readonly detail: string | null;
  }>;
  cancel(): void;
  /** Shows the saved file in its folder (desktop app). */
  show?(): void;
}

export interface DownloadPlatform {
  /** The server's address a link's path is on. */
  base(): Promise<string>;
  /** Saves bytes that are here already. */
  save?(bytes: Uint8Array, name: string): void;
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

  /** Downloads `path` of `folder`, or saves `whole`, its bytes; never rejects: how it went shows in its row. */
  async start(
    client: AppClient,
    folder: FolderPath,
    path: WorkspaceRelativePath,
    whole: Uint8Array | null = null,
  ): Promise<void> {
    const id = this.#next++;
    const name = path.split("/").at(-1) ?? path;
    this.#put({ id, name, size: 0, got: 0, state: "running", detail: null });
    const wait = waitOnShow(client, "files: a download", "files");
    try {
      const platform = this.#platform();
      const linked = () => client.port(WorkspaceFilesPort).downloadLink({ folder, path });
      if (platform.save !== undefined) {
        const small = whole ?? bytesOf(await openedFiles(client).open(folder, path));
        if (this.#row(id)?.state === "cancelled") return;
        if (small !== null) {
          platform.save(small, name);
          wait.shown(small.length);
          this.#update(id, { size: small.length, got: small.length, state: "browser" });
          this.#later(id, BROWSER_MS);
          return;
        }
      }
      const [link, base] = await Promise.all([linked(), platform.base()]);
      if (this.#row(id)?.state === "cancelled") return;
      this.#update(id, { name: link.name, size: link.size });
      const run = platform.run(new URL(link.path, base).href, link, (got) =>
        this.#update(id, { got: Math.min(got, link.size) }),
      );
      this.#runs.set(id, run);
      const end = await run.done;
      wait.shown(end.state === "browser" ? undefined : link.size);
      this.#update(id, { state: end.state, detail: end.detail, got: link.size });
      this.#later(id, end.state === "browser" ? BROWSER_MS : ENDED_MS);
    } catch (failure) {
      if (this.#row(id)?.state === "cancelled") return;
      this.#update(id, { state: "failed", detail: reasonOf(failure) });
    } finally {
      wait.left();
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
    save: (bytes, name) => downloadBytes(bytes, name, "application/octet-stream"),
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

/** The page's downloads: the desktop app's or the browser's way, whichever this page runs in. */
export const downloads = new Downloads(() => {
  const bridge = desktopBridge();
  return bridge !== null ? desktopPlatform(bridge) : browserPlatform();
});
