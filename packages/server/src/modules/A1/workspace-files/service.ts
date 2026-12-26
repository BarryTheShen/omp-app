import { join } from "node:path";
import type { Logger } from "../../../logging";
import type { FileWatchRegistry } from "../fs/file-watch-registry";
import { WorkspaceDownloads } from "./downloads";
import { WorkspacePages } from "./pages";
import { WorkspaceTrash } from "./trash";
import { WorkspaceWatches } from "./watch";
import { WorkspaceWrites } from "./write";

/** How often idle uploads are dropped, and trash and kept pages past their time swept. */
const UPLOAD_SWEEP_MS = 60_000;
const DAILY_SWEEP_MS = 24 * 60 * 60_000;

/** The Files panel's server side (#2782): writes, trash, watches, Office pages and download links, with their sweeps. */
export interface WorkspaceFilesService {
  readonly writes: WorkspaceWrites;
  readonly trash: WorkspaceTrash;
  readonly watches: WorkspaceWatches;
  readonly pages: WorkspacePages;
  /** Download links, and the `/download/…` route the app's server hands them to. */
  readonly downloads: WorkspaceDownloads;
  /** The device a connection belongs to, for the log; the connection itself when none is known. */
  deviceOf(connectionId: string): string;
  close(): void;
}

export interface WorkspaceFilesOptions {
  /** The app's data folder: uploads, trash and Office files' pages live under `workspace-files/` in it. */
  readonly appDataDir: string;
  /** Where LibreOffice, its fonts and what shuts it in are found (`OMP_APP_OFFICE`, `OMP_APP_FONTS`, `PATH`). */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fileWatch: FileWatchRegistry;
  readonly logger?: Logger;
  readonly deviceOf?: (connectionId: string) => string | null;
  readonly now?: () => number;
}

export function createWorkspaceFiles(options: WorkspaceFilesOptions): WorkspaceFilesService {
  const deps = {
    dataDir: join(options.appDataDir, "workspace-files"),
    now: options.now ?? Date.now,
    log: (event: string, fields: Readonly<Record<string, string>>) =>
      options.logger?.info(event, fields),
  };
  const writes = new WorkspaceWrites(deps);
  const trash = new WorkspaceTrash(deps);
  const watches = new WorkspaceWatches({ registry: options.fileWatch });
  const pages = new WorkspacePages({ ...deps, env: options.env });
  const failed = (event: string) => (error: unknown) =>
    options.logger?.warn(event, { error: error instanceof Error ? error.message : String(error) });
  const uploadSweep = setInterval(
    () => void writes.dropIdle().catch(failed("workspace_files.upload_sweep_failed")),
    UPLOAD_SWEEP_MS,
  );
  const sweepDaily = () => {
    void trash.sweep().catch(failed("workspace_files.trash_sweep_failed"));
    void pages.sweep().catch(failed("workspace_files.pages_sweep_failed"));
  };
  const dailySweep = setInterval(sweepDaily, DAILY_SWEEP_MS);
  uploadSweep.unref?.();
  dailySweep.unref?.();
  sweepDaily();
  return {
    writes,
    trash,
    watches,
    pages,
    downloads: new WorkspaceDownloads(deps),
    deviceOf: (connectionId) => options.deviceOf?.(connectionId) ?? connectionId,
    close() {
      clearInterval(uploadSweep);
      clearInterval(dailySweep);
      watches.close();
    },
  };
}
