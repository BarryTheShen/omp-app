import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  type AppUpdateProgress,
  type AppUpdates,
  type GoesBackTo,
  isNewerRelease,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useEffect, useState } from "react";

/** How often the sidebar asks whether a newer release is out (the server looks on GitHub at most hourly). */
const MARK_EVERY_MS = 60 * 60_000;

/** A version as said: a server run from its source says "dev" (`omp-app.ts`) or its package's "0.0.0" (`dev.ts`). */
export const versionWords = (version: string): string =>
  version === "dev" || version === "0.0.0"
    ? `a development build of ${brand.name}`
    : `${brand.name} ${version}`;

/** A newer release than the server's, which this server could install itself or says how to. */
export function serverUpdate(updates: AppUpdates | null): string | null {
  const latest = updates?.latest?.version;
  if (updates === null || latest === undefined) return null;
  return /^\d+\.\d+\.\d+$/.test(updates.installed) &&
    updates.installed !== "0.0.0" &&
    isNewerRelease(latest, updates.installed)
    ? latest
    : null;
}

/** Where Go back goes when not to the release from before the last update, and why; asked once that is known. */
export function useGoesBackTo(client: AppClient, updates: AppUpdates | null): GoesBackTo | null {
  const [instead, setInstead] = useState<GoesBackTo | null>(null);
  const from = updates?.last?.from;
  useEffect(() => {
    let alive = true;
    setInstead(null);
    // A server from before this was asked goes back to what ran before, as it says.
    if (from !== undefined)
      client
        .port(AppPort)
        .goesBackTo({})
        .then(
          (next) => alive && setInstead(next),
          () => undefined,
        );
    return () => {
      alive = false;
    };
  }, [client, from]);
  return instead;
}

/** What the update popup shows (`UpdatePopup.tsx`). */
export type UpdatePopupState =
  | { readonly kind: "none" }
  /** A newer release; `reason` when this server cannot install it itself (Settings says what to run instead). */
  | { readonly kind: "offer"; readonly version: string; readonly reason: string | null }
  /** `fraction` from 0 to 1, or null while the download has not said how big it is. */
  | { readonly kind: "downloading"; readonly version: string; readonly fraction: number | null }
  | { readonly kind: "installing"; readonly version: string }
  | { readonly kind: "failed"; readonly version: string; readonly detail: string | null };

/**
 * The popup for the server's updates: an update under way shows its step (its progress when the server reports it,
 * else its job from `appUpdates`), a failed one until put away, and else a newer release until Later; versions put
 * away are in `dismissed`.
 */
export function updatePopupState(
  updates: AppUpdates | null,
  progress: AppUpdateProgress | null,
  dismissed: ReadonlySet<string>,
): UpdatePopupState {
  const job = progress ?? updates?.job ?? null;
  if (job !== null) {
    if (job.step === "downloading") {
      const fraction =
        progress !== null && progress.total !== null
          ? Math.min(1, progress.received / progress.total)
          : null;
      return { kind: "downloading", version: job.version, fraction };
    }
    if (job.step === "installing") return { kind: "installing", version: job.version };
    if (!dismissed.has(job.version)) {
      const detail = updates?.job?.version === job.version ? (updates.job.detail ?? null) : null;
      return { kind: "failed", version: job.version, detail };
    }
  }
  const newer = serverUpdate(updates);
  if (updates === null || newer === null || dismissed.has(newer)) return { kind: "none" };
  return {
    kind: "offer",
    version: newer,
    reason: updates.install.possible ? null : updates.install.reason,
  };
}

/**
 * Whether a newer omp-app than the server's is out, for the mark on the Settings button: asked at once and hourly. A
 * server older than in-app updates answers nothing, and no mark shows.
 */
export function useUpdateAvailable(client: AppClient): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    const ask = (): void => {
      client
        .port(AppPort)
        .appUpdates({})
        .then(
          (updates) => alive && setAvailable(serverUpdate(updates) !== null),
          () => undefined,
        );
    };
    ask();
    const timer = window.setInterval(ask, MARK_EVERY_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [client]);
  return available;
}
