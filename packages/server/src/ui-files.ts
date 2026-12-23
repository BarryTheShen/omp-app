/**
 * The scripts and styles of the app's earlier builds, kept for the pages still on one.
 *
 * An update replaces the web app's folder, and each file in it is named after its contents: a page of the build before
 * asked for files that were gone. A part opened for the first time after an update (Settings, the dashboard) failed, and
 * a desktop window (WebKit) that reloaded before it had the new page asked again for the files of the old one, got a 404
 * for each, and stayed white until the app was closed (2026-12-23). So each build's files are copied here as it is first
 * served, and answered from here once the build itself is gone. Those of a build last served three days ago go.
 */
import { copyFile, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import { join } from "node:path";

const KEPT_FOR_MS = 3 * 24 * 60 * 60_000;
/** A build served for longer than this is marked as still served, so its files do not count as old on the day it goes. */
const MARK_EVERY_MS = 6 * 60 * 60_000;

export class UiFiles {
  readonly #uiRoot: string;
  /** Where they are kept: a folder like the web app's own, with its `assets/`. */
  readonly root: string;
  readonly #now: () => number;
  readonly #failed: (failure: unknown) => void;
  /** The page as last served (its file's time), and when its build's files were last seen to. */
  #page = 0;
  #keptAt = 0;
  #keeping: Promise<void> | undefined;

  constructor(options: {
    readonly uiRoot: string;
    readonly dir: string;
    readonly now?: () => number;
    readonly failed?: (failure: unknown) => void;
  }) {
    this.#uiRoot = options.uiRoot;
    this.root = options.dir;
    this.#now = options.now ?? Date.now;
    this.#failed = options.failed ?? (() => undefined);
  }

  /** The page is served, or about to be: its build's files are kept, if they are not yet. Settles once they are. */
  served(): Promise<void> {
    this.#keeping ??= this.#keep()
      .catch(this.#failed)
      .finally(() => {
        this.#keeping = undefined;
      });
    return this.#keeping;
  }

  async #keep(): Promise<void> {
    const page = (await stat(join(this.#uiRoot, "index.html"))).mtimeMs;
    const now = this.#now();
    if (page === this.#page && now - this.#keptAt < MARK_EVERY_MS) return;
    const from = join(this.#uiRoot, "assets");
    const to = join(this.root, "assets");
    await mkdir(to, { recursive: true });
    const served = new Set(await readdir(from));
    const kept = new Set(await readdir(to));
    for (const name of served) {
      const path = join(to, name);
      if (!kept.has(name)) {
        // Whole or not at all: a server stopped halfway leaves no file cut short under its name.
        await copyFile(join(from, name), `${path}.part`);
        await rename(`${path}.part`, path);
      }
      await utimes(path, now / 1000, now / 1000);
    }
    for (const name of kept) {
      if (served.has(name)) continue;
      const path = join(to, name);
      if (now - (await stat(path)).mtimeMs > KEPT_FOR_MS) await rm(path);
    }
    this.#page = page;
    this.#keptAt = now;
  }
}
