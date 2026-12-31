import { type FSWatcher, statSync, type WatchListener, watch } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import {
  consumeSelfWrite,
  readFileHash,
  readFileHashSync,
  registerSelfWriteConsumer,
} from "./atomic-file";
import type { FileWatchRegistry, WatchDirectory } from "./file-watch-registry";

/**
 * A directory watch that opens checks the file once more this soon after: on macOS a watch starts listening a moment
 * after it returns, and a change in that moment raises no event (as for the Files panel's watches, `WATCH_SETTLE_MS` in
 * workspace-files/watch.ts). The check compares the content's hash, so an unchanged file tells nothing.
 */
const WATCH_SETTLE_MS = 300;

/**
 * How often is looked beside the watch, where that does not hear everything:
 * - On macOS at the file: Bun's directory watch there now and then raises no event for a change (seen on GitHub's macOS
 *   runner, 2026-11-21: of an outside edit's two writes, the second never arrived). The check compares the content's hash,
 *   so an unchanged file tells nothing; the files watched are small.
 * - On Windows at which folder stands in the place: a folder that is renamed away raises no event for its own watch, which
 *   goes on with it, and hears nothing of the one put in its place.
 */
const CHECK_MS = 1_000;

export interface FileChangeEvent {
  readonly path: string;
  readonly hash: string | null;
}

export interface FileWatcherOptions {
  /** Defaults to 100 ms, matching the app's live-config debounce budget. */
  readonly debounceMs?: number;
  /** How often the content is checked while no directory watch can run. Defaults to 1000 ms. */
  readonly pollMs?: number;
  /** Replaces node:fs `watch`, for tests that simulate a system with no file-watcher slots left. */
  readonly watchDirectory?: (directory: string, listener: WatchListener<string>) => FSWatcher;
  /** Receives filesystem failures; required so watcher failures never escape as uncaught exceptions. */
  readonly onError: (error: unknown) => void;
  /** Records the watches that cannot run, so the page can tell the person; see file-watch-registry.ts. */
  readonly registry?: FileWatchRegistry;
}

export interface FileWatcher {
  readonly dispose: () => void;
}

export type FileChangeListener = (event: FileChangeEvent) => void | Promise<void>;

function isMissingDirectory(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ENOENT";
}

function reportError(error: unknown, onError: (error: unknown) => void): void {
  onError(error);
}

function callbackResult(result: void | Promise<void>, onError: (error: unknown) => void): void {
  if (!result || typeof result !== "object" || !("then" in result)) return;
  void result.catch((error) => reportError(error, onError));
}

function nearestExistingDirectory(directory: string): string {
  let candidate = directory;
  for (;;) {
    try {
      if (statSync(candidate).isDirectory()) return candidate;
    } catch (error) {
      if (!isMissingDirectory(error)) throw error;
    }
    const parent = dirname(candidate);
    if (parent === candidate) return candidate;
    candidate = parent;
  }
}

/** Which folder stands at a path now: one made in its place has the same path, and at times the same number (`ino`). */
function folderAt(directory: string): string | undefined {
  const at = statSync(directory, { throwIfNoEntry: false });
  return at === undefined ? undefined : `${at.dev}:${at.ino}:${at.birthtimeMs}`;
}

/**
 * Whether a directory event may concern the watched file. Bun's fs.watch can report no filename
 * (`undefined`, as well as `null`); the change might then be ours, so it counts (the content hash
 * decides afterwards whether anything really changed). On macOS a write to a temporary file renamed
 * over the target (how this app and most editors save) is reported under the temporary file's name
 * only (seen on GitHub's macOS runner, 2026-11-20: `rename "target.json.123.tmp"`, nothing for
 * `target.json`), so there every event in the folder may concern it. Linux and Windows name the target.
 */
export function mayConcernFile(
  changedFilename: string | Buffer | null | undefined,
  filename: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (changedFilename == null) return true;
  if (platform !== "linux" && platform !== "win32") return true;
  return String(changedFilename) === filename;
}

/**
 * Watches the containing directory so atomic rename-over-target writes are observed reliably.
 * Changes are read back by SHA-256, debounced, and emitted only when the content hash changes.
 * The watcher is read-only: missing parent directories are never created by this function.
 */
export function watchFile(
  filePath: string,
  onChange: FileChangeListener,
  options: FileWatcherOptions,
): FileWatcher {
  const path = resolve(filePath);
  const directory = dirname(path);
  const filename = basename(path);
  // Identifies this watch in the registry, so its failure and its recovery are recorded against it.
  const token = {};
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let currentHash = readFileHashSync(path);
  const debounceMs = Math.max(0, options.debounceMs ?? 100);
  const pollMs = Math.max(1, options.pollMs ?? 1000);
  let poll: ReturnType<typeof setInterval> | undefined;
  let armFailureReported = false;
  // The directory watch to open: a test's or embedding's replacement, else the registry's, else node:fs `watch`.
  const openDirectory: WatchDirectory =
    options.watchDirectory ??
    options.registry?.watchDirectory ??
    ((target, listener) => watch(target, { persistent: false }, listener));
  const unregisterSelfWriteConsumer = registerSelfWriteConsumer(path);
  let watcher: FSWatcher | undefined;
  let watchedDirectory = nearestExistingDirectory(directory);
  let watchedFolder: string | undefined;

  const flush = async (): Promise<void> => {
    if (disposed) return;
    let nextHash: string | null;
    try {
      nextHash = await readFileHash(path);
    } catch (error) {
      reportError(error, options.onError);
      return;
    }
    const selfWrite = consumeSelfWrite(path, nextHash);
    if (nextHash === currentHash) return;
    currentHash = nextHash;
    if (selfWrite || disposed) return;
    try {
      const result = onChange({ path, hash: nextHash });
      callbackResult(result, options.onError);
    } catch (error) {
      reportError(error, options.onError);
    }
  };

  const schedule = (): void => {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, debounceMs);
  };

  const closeWatcher = (): void => {
    watcher?.close();
    watcher = undefined;
  };

  const stopPolling = (): void => {
    if (poll === undefined) return;
    clearInterval(poll);
    poll = undefined;
  };

  // No directory watch can run right now (the system's file-watcher slots are used up, or a started
  // watch failed). Check the file's content on a timer until one can, so a change still arrives.
  const startPolling = (): void => {
    if (disposed || poll !== undefined) return;
    poll = setInterval(() => {
      if (disposed) return;
      armAgain();
      if (poll !== undefined) void flush();
    }, pollMs);
    poll.unref();
  };

  const armWatcher = (): void => {
    if (disposed) return;
    const nextDirectory = nearestExistingDirectory(directory);
    const nextFolder = folderAt(nextDirectory);
    // A watch stays with its folder when that is moved away or deleted, and hears nothing of the one in its place.
    if (watcher && nextDirectory === watchedDirectory && nextFolder === watchedFolder) return;
    closeWatcher();
    watchedDirectory = nextDirectory;
    watchedFolder = nextFolder;
    try {
      const onDirectoryEvent: WatchListener<string> = (eventType, changedFilename) => {
        // An exception here would escape the event loop and take the whole server down, so every
        // failure goes to onError (A1.2's contract).
        try {
          if (disposed) return;
          if (directory !== watchedDirectory || eventType === "rename") {
            armWatcher();
            schedule();
            return;
          }
          if (!mayConcernFile(changedFilename, filename)) return;
          schedule();
        } catch (error) {
          reportError(error, options.onError);
        }
      };
      const started = openDirectory(nextDirectory, onDirectoryEvent);
      watcher = started;
      started.on("error", (error) => {
        reportError(error, options.onError);
        if (watcher !== started) return;
        closeWatcher();
        options.registry?.fail(token, path, error);
        startPolling();
      });
      // A folder made after the nearest existing one was chosen, and before this watch opened, raised no event for this
      // watch. The watch is open now, so look again, and watch the deeper folder if it exists.
      if (nearestExistingDirectory(directory) !== nextDirectory) {
        closeWatcher();
        armWatcher();
        return;
      }
      armFailureReported = false;
      options.registry?.clear(token);
      setTimeout(() => {
        if (watcher === started) schedule();
      }, WATCH_SETTLE_MS).unref?.();
      if (poll !== undefined) {
        stopPolling();
        schedule();
      }
    } catch (error) {
      if (isMissingDirectory(error) && nextDirectory !== dirname(nextDirectory)) {
        armWatcher();
        return;
      }
      if (!armFailureReported) reportError(error, options.onError);
      armFailureReported = true;
      options.registry?.fail(token, path, error);
      startPolling();
    }
  };

  // From a timer, where what it throws (a folder that may not be looked at just now) would take the whole server down.
  const armAgain = (): void => {
    try {
      armWatcher();
    } catch (error) {
      reportError(error, options.onError);
    }
  };

  try {
    armWatcher();
  } catch (error) {
    unregisterSelfWriteConsumer();
    throw error;
  }
  const check =
    process.platform === "darwin"
      ? () => void flush()
      : process.platform === "win32"
        ? armAgain
        : undefined;
  const backstop =
    check &&
    setInterval(() => {
      if (poll === undefined) check();
    }, CHECK_MS);
  backstop?.unref?.();

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      stopPolling();
      if (backstop !== undefined) clearInterval(backstop);
      closeWatcher();
      options.registry?.clear(token);
      unregisterSelfWriteConsumer();
    },
  };
}
