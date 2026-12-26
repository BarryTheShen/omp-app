import type { AppClient } from "@omp-app/client";
import { type FolderPath, type WorkspaceDownloadLink, type WorkspaceRelativePath } from "@omp-app/contracts";
import { type Bridge } from "../desktop/bridge";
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
export declare class Downloads {
    #private;
    constructor(platform: () => DownloadPlatform);
    readonly subscribe: (listener: () => void) => (() => void);
    readonly snapshot: () => readonly DownloadRow[];
    /** Downloads `path` of `folder`, or saves `whole`, its bytes; never rejects: how it went shows in its row. */
    start(client: AppClient, folder: FolderPath, path: WorkspaceRelativePath, whole?: Uint8Array | null): Promise<void>;
    cancel(id: number): void;
    show(id: number): void;
    dismiss(id: number): void;
}
/** A browser: the link opened as a download, so the browser's own list shows it. */
export declare function browserPlatform(): DownloadPlatform;
/** The desktop app: it saves the file in Downloads itself, and is asked how far it is. */
export declare function desktopPlatform(bridge: Bridge): DownloadPlatform;
/** The page's downloads: the desktop app's or the browser's way, whichever this page runs in. */
export declare const downloads: Downloads;
