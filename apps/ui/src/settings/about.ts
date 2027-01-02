/**
 * What the rows of Settings → App → About and updates say of each program, on the web and on the iPhone: its version,
 * and beside it whether a newer one is there.
 */
import type { AppUpdates, OmpUpdates } from "@omp-app/contracts";
import { isNewerRelease } from "@omp-app/contracts";
import { serverUpdate, versionWords } from "./appUpdates";

/** What stands at the end of a row. `newest`: it is known to be the newest, and has the check mark. */
export interface AboutState {
  readonly text: string;
  readonly newest: boolean;
}

const quiet = (text: string): AboutState => ({ text, newest: false });
export const UP_TO_DATE: AboutState = { text: "Up to date", newest: true };

/** A release's version under the program's name. */
export const releaseLine = (version: string): string => {
  const said = versionWords(version);
  return said.startsWith("a ") ? `A${said.slice(1)}` : said;
};

const isRelease = (version: string): boolean =>
  /^\d+\.\d+\.\d+$/.test(version) && version !== "0.0.0";

/** The newest release, when it is newer than this program's. */
export function newerThan(version: string | null, updates: AppUpdates | null): string | null {
  const latest = updates?.latest?.version;
  return version !== null &&
    latest !== undefined &&
    isRelease(version) &&
    isNewerRelease(latest, version)
    ? latest
    : null;
}

/** The server's omp-app. */
export function serverState(updates: AppUpdates | null): AboutState {
  if (updates === null || updates.job !== null) return quiet("");
  const newer = serverUpdate(updates);
  if (newer !== null) return quiet(`${newer} is available`);
  return updates.latest !== null && updates.checkProblem === undefined ? UP_TO_DATE : quiet("");
}

/** The desktop app, by the release the server found last. */
export function desktopState(version: string, updates: AppUpdates | null): AboutState {
  const newer = newerThan(version, updates);
  if (newer !== null) return quiet(`${newer} is available`);
  return updates !== null && updates.latest !== null && updates.checkProblem === undefined
    ? UP_TO_DATE
    : quiet("");
}

/** omp: what its job does, or whether it updates by itself. Nothing where no job updates it. */
export function ompState(updates: OmpUpdates | null): AboutState {
  const job = updates?.job ?? null;
  if (updates === null || job === null) return quiet("");
  if (job.blocked !== undefined) return quiet("Updates are stopped");
  if (updates.request !== null || job.running !== undefined) return quiet("Checking…");
  if (job.pending !== undefined) return quiet(`${job.pending} is ready`);
  return quiet(updates.enabled ? "Updates automatically" : "Automatic updates are off");
}

/**
 * Whether Check for updates asks for a newer omp too: one found is installed at the install hour, so only where that
 * happens by itself anyway. Where automatic updates are off, Update now in omp's row asks for it.
 */
export const checksOmp = (updates: OmpUpdates | null, following: boolean): boolean =>
  updates !== null && updates.job !== null && updates.enabled && !following;
