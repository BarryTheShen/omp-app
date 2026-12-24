/**
 * Which omp-app each paired device ran when it last said, and whether a newer one is there for it (Settings → Devices).
 * Every app says what it is: as it connects (`HelloFrame.client`), and one from before that with how long it is used
 * (`A0.app.reportEvents`):
 * - a page (a browser's, the desktop window's) by its entry script, `index-DH_v4eDK.js`;
 * - the iPhone app by its build and update, `7d32953 1798046827411`;
 * - the new desktop app by its release, `0.2.212`.
 *
 * Kept in `<app data>/device-versions.json`, with the release each page's script came with, as this server served it:
 * a script's name says nothing to a person.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppEdition, DeviceRuns } from "@omp-app/contracts";
import { z } from "zod";
import { readKept, writeKept } from "../modules/A1/fs/kept-file";

/** What a device runs is written again when it changes, else at most this often. */
const SAVE_EVERY_MS = 10 * 60_000;
/** Pages whose release is remembered: the newest, a release each. */
const PAGES_KEPT = 200;
/** The newest desktop release is looked for again after this long, when Settings asks. */
const DESKTOP_KEPT_MS = 60 * 60_000;
const DESKTOP_RELEASES =
  "https://api.github.com/repos/BarryTheShen/omp-app-desktop/releases?per_page=50";
/** Settings waits this long for that look; the next asker has its answer. */
const DESKTOP_WAIT_MS = 1_500;
const DESKTOP_TIMEOUT_MS = 15_000;

const PAGE = /^index-[A-Za-z0-9_-]+\.js$/;
const PHONE = /^([0-9a-f]{7}) (\d{1,16})$/;
const RELEASE = /^\d+\.\d+\.\d+$/;

const Kept = z.object({
  devices: z.record(z.string(), z.object({ app: z.string(), at: z.number() })),
  pages: z.record(z.string(), z.string()),
});
type Kept = z.infer<typeof Kept>;

export interface DeviceVersionsOptions {
  /** `<app data>/device-versions.json`. */
  readonly file: string;
  /** The release this server runs. */
  readonly release: string;
  /** The built pages this server serves. */
  readonly uiRoot: string;
  /** Where the iPhone app's updates are published (`app-updates/route.ts`). */
  readonly updatesDir: string;
  /** The device a connection belongs to; null for the launch link's. */
  readonly deviceOf: (connectionId: string) => string | null;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => number;
}

/** The newest release of the new desktop app among the ones GitHub lists (`desktop-v0.2.212`); null for none. */
export function newestDesktop(releases: unknown): string | null {
  const named = z
    .array(z.object({ tag_name: z.string(), draft: z.boolean().optional() }))
    .safeParse(releases);
  if (!named.success) return null;
  const versions = named.data
    .filter((release) => release.draft !== true)
    .map((release) => release.tag_name.replace(/^desktop-v/, ""))
    .filter((version) => RELEASE.test(version));
  return versions.sort(compareReleases).at(-1) ?? null;
}

function compareReleases(a: string, b: string): number {
  const [left, right] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let part = 0; part < 3; part += 1) {
    const order = (left[part] ?? 0) - (right[part] ?? 0);
    if (order !== 0) return order;
  }
  return 0;
}

export class DeviceVersions {
  readonly #options: DeviceVersionsOptions;
  readonly #now: () => number;
  readonly #ready: Promise<void>;
  #kept: Kept = { devices: {}, pages: {} };
  #savedAt = 0;
  #saving: Promise<unknown> = Promise.resolve();
  #desktop: { readonly at: number; readonly newest: Promise<string | null> } | null = null;

  constructor(options: DeviceVersionsOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#ready = this.#open();
  }

  async #open(): Promise<void> {
    // A file that cannot be made out is set aside by the read: every device says what it runs again as it connects.
    const kept = await readKept<Kept>(this.#options.file, this.#kept, (saved) =>
      Kept.parse(saved),
    ).catch(() => this.#kept);
    // What was heard while the file was read is newer than what it says.
    this.#kept = { ...kept, devices: { ...kept.devices, ...this.#kept.devices } };
    await this.#page();
  }

  /** The entry script of the page served now, with its release noted; null in a run without built pages. */
  async #page(): Promise<string | null> {
    const html = await readFile(join(this.#options.uiRoot, "index.html"), "utf8").catch(() => "");
    const script = /\/assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? null;
    if (script !== null && this.#kept.pages[script] !== this.#options.release) {
      const { [script]: _, ...others } = this.#kept.pages;
      const older = Object.entries(others).slice(1 - PAGES_KEPT);
      this.#kept = {
        ...this.#kept,
        pages: { ...Object.fromEntries(older), [script]: this.#options.release },
      };
      this.#save();
    }
    return script;
  }

  /** An app said what it is, over that connection. */
  heard(connectionId: string, app: string): void {
    if (!PAGE.test(app) && !PHONE.test(app) && !RELEASE.test(app)) return;
    // A client that names no version says 0.0.0 (an embedded panel, a page from before).
    if (app === "0.0.0") return;
    const device = this.#options.deviceOf(connectionId);
    if (device === null) return;
    const before = this.#kept.devices[device];
    const at = this.#now();
    this.#kept = { ...this.#kept, devices: { ...this.#kept.devices, [device]: { app, at } } };
    if (before?.app !== app || at - this.#savedAt >= SAVE_EVERY_MS)
      void this.#ready.then(() => this.#save());
  }

  /** A device was removed. */
  forget(device: string): void {
    const { [device]: gone, ...devices } = this.#kept.devices;
    if (gone === undefined) return;
    this.#kept = { ...this.#kept, devices };
    void this.#ready.then(() => this.#save());
  }

  #save(): void {
    this.#savedAt = this.#now();
    this.#saving = this.#saving
      .then(() => writeKept(this.#options.file, this.#kept))
      .catch(() => undefined);
  }

  /** What each device that said so runs, and the newer one there is for it. */
  async read(): Promise<DeviceRuns[]> {
    await this.#ready;
    const devices = Object.entries(this.#kept.devices);
    const wants = (kind: RegExp): boolean => devices.some(([, { app }]) => kind.test(app));
    const [page, phone, desktop] = await Promise.all([
      this.#page(),
      wants(PHONE) ? this.#newestUpdate() : null,
      wants(RELEASE) ? this.#newestDesktop() : null,
    ]);
    return devices.map(([deviceId, { app, at }]) => ({
      deviceId,
      at,
      ...this.#standing(app, page, phone, desktop),
    }));
  }

  #standing(
    app: string,
    page: string | null,
    phone: { readonly build: string; readonly at: number } | null,
    desktop: string | null,
  ): Pick<DeviceRuns, "runs" | "newer"> {
    const newer = (
      edition: AppEdition,
      by: NonNullable<DeviceRuns["newer"]>["by"],
    ): DeviceRuns["newer"] => ({ edition, by });
    const update = PHONE.exec(app);
    if (update !== null) {
      const at = Number(update[2]);
      return {
        runs: at,
        newer:
          phone === null || phone.at <= at
            ? null
            : newer(phone.at, phone.build.startsWith(update[1] ?? "") ? "reopen" : "install"),
      };
    }
    if (RELEASE.test(app)) {
      return {
        runs: app,
        newer:
          desktop === null || compareReleases(desktop, app) <= 0 ? null : newer(desktop, "update"),
      };
    }
    return {
      runs: this.#kept.pages[app] ?? null,
      newer: page === null || page === app ? null : newer(this.#options.release, "reload"),
    };
  }

  /** The iPhone app's newest update, whichever build it is for. */
  async #newestUpdate(): Promise<{ readonly build: string; readonly at: number } | null> {
    const dir = this.#options.updatesDir;
    const names = (path: string): Promise<string[]> => readdir(path).catch(() => []);
    let newest: { build: string; at: number } | null = null;
    for (const build of await names(dir)) {
      if (!/^[0-9a-f]{40}$/.test(build)) continue;
      for (const name of await names(join(dir, build))) {
        const at = /^\d{1,16}$/.test(name) ? Number(name) : 0;
        if (at > (newest?.at ?? 0)) newest = { build, at };
      }
    }
    return newest;
  }

  /** The new desktop app's newest release; null when it is not known by now. */
  async #newestDesktop(): Promise<string | null> {
    const now = this.#now();
    if (this.#desktop === null || now - this.#desktop.at >= DESKTOP_KEPT_MS) {
      const before = this.#desktop?.newest ?? Promise.resolve(null);
      const look = (this.#options.fetch ?? fetch)(DESKTOP_RELEASES, {
        headers: { accept: "application/vnd.github+json", "user-agent": "omp-app" },
        signal: AbortSignal.timeout(DESKTOP_TIMEOUT_MS),
      })
        .then(async (answer) => (answer.ok ? newestDesktop(await answer.json()) : null))
        .catch(() => null);
      // A look that failed leaves what was known.
      this.#desktop = { at: now, newest: look.then(async (found) => found ?? (await before)) };
    }
    return await Promise.race([this.#desktop.newest, Bun.sleep(DESKTOP_WAIT_MS).then(() => null)]);
  }
}
