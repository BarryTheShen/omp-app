/**
 * Updates over the air: the app looks at launch and again when it comes back to the front, at most every ten minutes.
 * What it finds is offered (`UpdateBanner`: Download or Later) unless Settings → App → This app has updates download by
 * themselves (`updatePrefs.ts`); either way it runs from the next start, or at once with Restart. `expo-updates` never
 * looks by itself (`checkAutomatically: NEVER` in `app.json`), so nothing downloads at launch without this look.
 *
 * A look that fails (iOS froze the app mid-download when the phone was locked; a slow relayed connection) is tried
 * again on the next return after a minute, and every failure reaches the server's debug log: this look's own, and
 * those Expo wrote meanwhile (its log entries of level error or fatal, each once). A look made before the phone can
 * reach the server at all (at launch, before Tailscale has connected: "A server with the specified hostname could not
 * be found"; back from the background while the tunnel wakes: "The request timed out", 2026-12-09) is no failure: it is
 * tried again quietly every 20 s, and reported only when it still cannot reach it after two minutes.
 */
import { asSentence } from "@omp-app/contracts";
import * as Updates from "expo-updates";
import { reportProblem } from "./diagnostics";
import { againWhileBrokenOff } from "./downloadRetry";
import { reloadApp } from "./reload";
import { autoDownloadUpdates } from "./updatePrefs";

const EVERY_MS = 10 * 60_000;
/** After a failed look, the next return to the front tries again this soon. */
const RETRY_MS = 60_000;
/** How far back Expo's log is read on each return (it keeps entries for a day). */
const LOG_AGE_MS = 24 * 60 * 60_000;
/** The server out of reach (no name yet, no network): tried again this often, this many times, before it is reported. */
const UNREACHED_RETRY_MS = 20_000;
const UNREACHED_TRIES = 6;
/** iOS's words for a server it cannot reach yet, as Expo passes them on. */
const UNREACHED =
  /hostname could not be found|appears to be offline|network connection was lost|could not connect to the server|request timed out|bad url/i;

let unreachedTries = 0;

let nextLook = 0;
/** The newest Expo log entry already reported: this launch's own look onwards (earlier runs reported theirs). */
let reportedUpTo = Date.now() - 5 * 60_000;

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** Downloads the waiting update, again while the link breaks it off (`downloadRetry.ts`). */
export const fetchBundleUpdate = (): Promise<Updates.UpdateFetchResult> =>
  againWhileBrokenOff(() => Updates.fetchUpdateAsync());

export function lookForBundleUpdate(now: number = Date.now()): void {
  if (!Updates.isEnabled || __DEV__) return;
  reportExpoFailures();
  if (now < nextLook) return;
  nextLook = now + EVERY_MS;
  Updates.checkForUpdateAsync()
    .then((found) => {
      unreachedTries = 0;
      return found.isAvailable && autoDownloadUpdates() ? fetchBundleUpdate() : undefined;
    })
    .catch((failure: unknown) => {
      if (UNREACHED.test(say(failure)) && unreachedTries < UNREACHED_TRIES) {
        unreachedTries += 1;
        nextLook = 0;
        setTimeout(() => lookForBundleUpdate(), UNREACHED_RETRY_MS);
        return;
      }
      unreachedTries = 0;
      nextLook = Date.now() + RETRY_MS;
      reportProblem(`Could not download an update. ${asSentence(say(failure))}`);
    });
}

/**
 * Runs the downloaded update now (Restart), once. A reload takes seconds with nothing to see, and each further tap
 * started another: the overlapping reloads crashed the app ("[Reanimated] … reloaded while a previous reload is still
 * in progress"), and expo-updates then took the update for a broken one and never offered it again (2026-12-21: five
 * taps in five seconds). A reload that fails lets the next tap try again.
 */
export function restartIntoUpdate(): void {
  reloadApp("update", () => Updates.reloadAsync()).catch((failure: unknown) =>
    reportProblem(`Could not restart to install the update. ${asSentence(say(failure))}`),
  );
}

/** The offered update, downloaded on the person's word (the banner's Download). */
export function downloadBundleUpdate(): void {
  fetchBundleUpdate().catch((failure: unknown) => {
    nextLook = Date.now() + RETRY_MS;
    reportProblem(`Could not download an update. ${asSentence(say(failure))}`);
  });
}

/** Expo's own failures since the last report (its launch look among them), each sent once. */
function reportExpoFailures(): void {
  Updates.readLogEntriesAsync(LOG_AGE_MS)
    .then((entries) => {
      for (const entry of entries) {
        if (entry.timestamp <= reportedUpTo) continue;
        reportedUpTo = Math.max(reportedUpTo, entry.timestamp);
        if (entry.level !== "error" && entry.level !== "fatal") continue;
        // The server out of reach: this app's own look tries again and reports it if it lasts.
        if (UNREACHED.test(entry.message)) continue;
        reportProblem(
          `expo-updates ${entry.level} ${entry.code}: ${entry.message}${
            entry.updateId === undefined ? "" : ` (update ${entry.updateId.slice(0, 8)})`
          }`,
        );
      }
    })
    .catch(() => undefined);
}

/**
 * From the background check (iOS wakes the app now and then, the phone locked or not): when updates download by
 * themselves, a waiting one downloads, so the next start runs it; otherwise it waits to be offered in the app. A
 * failure is reported once the app next reaches the server.
 */
export async function fetchBundleInBackground(): Promise<void> {
  if (!Updates.isEnabled || __DEV__ || !autoDownloadUpdates()) return;
  try {
    const found = await Updates.checkForUpdateAsync();
    if (found.isAvailable) await fetchBundleUpdate();
  } catch (failure) {
    // Woken with no way to the server (no network, Tailscale not up): the next look in the app tries again.
    if (UNREACHED.test(say(failure))) return;
    reportProblem(`Could not download an update in the background. ${asSentence(say(failure))}`);
  }
}
