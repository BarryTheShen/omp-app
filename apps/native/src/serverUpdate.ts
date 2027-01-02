/**
 * The server's own update, followed from Update server until the server is back: its download with its share, its
 * install, the restart in which the server is gone, and how it ended. One for the whole app, so that Settings → App and
 * the banner over a chat (`UpdateBanner.tsx`) tell the same, whichever screen it was started from. The states are the
 * web app's (`apps/ui/src/settings/appUpdates.ts`), with the two the phone adds: a page loads again once the server is
 * back, the app stays and says so.
 */

import { type AppClient, LinkLost } from "@omp-app/client";
import { AppPort, type AppUpdateProgress, type AppUpdates } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { updatePopupState, versionWords } from "../../ui/src/settings/appUpdates";

export type ServerUpdateStep =
  | { readonly kind: "none" }
  /** `fraction` from 0 to 1, or null while the download has not said how big it is; `away`: the link is lost meanwhile. */
  | {
      readonly kind: "downloading";
      readonly version: string;
      readonly fraction: number | null;
      readonly away: boolean;
    }
  | { readonly kind: "installing"; readonly version: string }
  /** It was installing as the link went: the server ends and starts again. */
  | { readonly kind: "restarting"; readonly version: string }
  | { readonly kind: "back"; readonly version: string }
  | { readonly kind: "failed"; readonly version: string; readonly detail: string | null };

export interface ServerUpdateSnapshot {
  /** What the server last said of its updates; null before the first answer, and from one older than them. */
  readonly updates: AppUpdates | null;
  readonly step: ServerUpdateStep;
}

/** How often an update under way is read: its bytes for the bar, and its job. */
const PACE = { bytes: 500, job: 3_000 };

const NONE: ServerUpdateStep = { kind: "none" };
const NONE_PUT_AWAY: ReadonlySet<string> = new Set();

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Resolves while the app is in front, at once or when it is again. */
export function inFront(): Promise<void> {
  if (AppState.currentState !== "background") return Promise.resolve();
  return new Promise((done) => {
    const back = AppState.addEventListener("change", (state) => {
      if (state === "background") return;
      back.remove();
      done();
    });
  });
}

const same = (a: ServerUpdateStep, b: ServerUpdateStep): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export class ServerUpdate {
  readonly #client: AppClient;
  readonly #pace: typeof PACE;
  readonly #listeners = new Set<() => void>();
  #snapshot: ServerUpdateSnapshot = { updates: null, step: NONE };
  /** The release being installed, from when that is known until its end is told. */
  #version: string | null = null;
  #progress: AppUpdateProgress | null = null;
  #ended: ServerUpdateStep = NONE;
  /** The link went during the update, and the server has not been heard since. */
  #unheard = false;
  #following = false;
  #installing: Promise<void> | null = null;

  constructor(client: AppClient, pace = PACE) {
    this.#client = client;
    this.#pace = pace;
    client.onConnectionState(({ state }) => {
      if (state !== "open") this.#unheard = true;
      this.#show();
    });
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly getSnapshot = (): ServerUpdateSnapshot => this.#snapshot;

  /** Asks the server of its updates; `check`: it looks for a newer release first. One under way is followed from here. */
  async read(check = false): Promise<void> {
    this.#take(await this.#client.port(AppPort).appUpdates(check ? { check } : {}));
  }

  /** Has the server install a release, on the person's word; a second tap is the first one. Throws the server's refusal. */
  install(version: string): Promise<void> {
    this.#installing ??= this.#install(version).finally(() => {
      this.#installing = null;
    });
    return this.#installing;
  }

  async #install(version: string): Promise<void> {
    this.dismiss();
    const port = this.#client.port(AppPort);
    let updates: AppUpdates;
    try {
      updates = await port.updateApp({ version });
    } catch (failure) {
      // Refused as one is under way (started on another device), or the answer was lost with the line: the server knows.
      const now = await port.appUpdates({}).catch(() => null);
      const begun =
        now !== null && (now.installed === version || now.job?.version === version) ? now : null;
      if (now !== null) this.#take(now);
      if (!(failure instanceof LinkLost) || begun === null) throw failure;
      return;
    }
    this.#take(updates);
  }

  /** Puts away how the last update ended. */
  dismiss(): void {
    this.#ended = NONE;
    this.#show();
  }

  #take(updates: AppUpdates): void {
    const { job, installed } = updates;
    this.#unheard = false;
    this.#snapshot = { ...this.#snapshot, updates };
    if (job !== null && job.step !== "failed") {
      if (job.version !== this.#version) {
        this.#version = job.version;
        this.#progress = null;
        this.#ended = NONE;
      }
      void this.#follow();
    } else if (this.#version !== null) {
      const version = this.#version;
      this.#ended =
        installed === version
          ? { kind: "back", version }
          : {
              kind: "failed",
              version,
              detail:
                job?.version === version
                  ? (job.detail ?? null)
                  : `The server runs ${versionWords(installed)}.`,
            };
      this.#version = null;
      this.#progress = null;
    }
    this.#show(true);
  }

  /**
   * Reads how far the update is until it ended, while the app is in front. A call the restart took the link from is
   * answered by the new server once it is there (`askedAgain`), which knows no update under way: then the job is read,
   * and says how it ended.
   */
  async #follow(): Promise<void> {
    if (this.#following) return;
    this.#following = true;
    const port = this.#client.port(AppPort);
    // A server older than the progress method: the job alone says how far it is.
    let bytes = true;
    for (
      let looks = 1;
      this.#version !== null && this.#client.connectionState !== "closed";
      looks += 1
    ) {
      await sleep(bytes ? this.#pace.bytes : this.#pace.job);
      await inFront();
      let known = false;
      if (bytes) {
        try {
          const progress = await port.appUpdateProgress({});
          known =
            progress !== null && progress.step !== "failed" && progress.version === this.#version;
          if (known) {
            this.#progress = progress;
            this.#unheard = false;
            this.#show();
          }
        } catch {
          bytes = false;
        }
      }
      if (!known || looks % (this.#pace.job / this.#pace.bytes) === 0)
        await this.read().catch(() => undefined);
    }
    this.#following = false;
  }

  #step(): ServerUpdateStep {
    const version = this.#version;
    if (version === null) return this.#ended;
    const at = updatePopupState(this.#snapshot.updates, this.#progress, NONE_PUT_AWAY);
    if (at.kind === "downloading") return { ...at, away: this.#unheard };
    return { kind: this.#unheard ? "restarting" : "installing", version };
  }

  #show(read = false): void {
    const { step: before } = this.#snapshot;
    const step = this.#step();
    if (!read && same(step, before)) return;
    this.#snapshot = { ...this.#snapshot, step: same(step, before) ? before : step };
    for (const listener of this.#listeners) listener();
  }
}

const kept = new WeakMap<AppClient, ServerUpdate>();
export function serverUpdateOf(client: AppClient): ServerUpdate {
  let update = kept.get(client);
  if (update === undefined) {
    update = new ServerUpdate(client);
    kept.set(client, update);
  }
  return update;
}

export function useServerUpdate(client: AppClient): ServerUpdateSnapshot {
  const update = serverUpdateOf(client);
  return useSyncExternalStore(update.subscribe, update.getSnapshot);
}

/** The step in a word or two, for the row of Settings → App that leads to it; null while there is none. */
export function serverUpdateNote(step: ServerUpdateStep): string | null {
  switch (step.kind) {
    case "none":
      return null;
    case "downloading":
      return step.fraction === null
        ? "Downloading"
        : `Downloading ${Math.round(step.fraction * 100)} %`;
    case "installing":
      return "Installing";
    case "restarting":
      return "Restarting";
    case "back":
      return "Updated";
    case "failed":
      return "Could not install";
  }
}

/** The step in words, the web app's (`UpdatePopup.tsx`), and the phone's own for the restart. */
export function serverUpdateWords(step: Exclude<ServerUpdateStep, { kind: "none" }>): string {
  const { version } = step;
  switch (step.kind) {
    case "downloading":
      return `Downloading ${brand.name} ${version}${
        step.fraction === null ? "…" : ` (${Math.round(step.fraction * 100)} %)`
      }${step.away ? ". The connection was lost at this point." : ""}`;
    case "installing":
      return `Installing ${brand.name} ${version}. The server restarts, and the app reconnects afterwards.`;
    case "restarting":
      return `The server is restarting with ${brand.name} ${version}. The app reconnects afterwards.`;
    case "back":
      return `The server is running again with ${brand.name} ${version}.`;
    case "failed":
      return `Could not install ${brand.name} ${version}${step.detail === null ? "." : `: ${step.detail}`}`;
  }
}
