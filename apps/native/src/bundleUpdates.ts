/**
 * Updates over the air when the app comes back to the front: `expo-updates` looks once at launch (`ON_LOAD`); a phone
 * that stays open for days looks again on its return, at most every ten minutes, and downloads what it finds. It runs
 * from the next start, or at once from Settings → App → This app (Restart to update).
 *
 * A look that fails (iOS froze the app mid-download when the phone was locked; a slow relayed connection) is tried
 * again on the next return after a minute, and every failure reaches the server's debug log: this look's own, and
 * those Expo wrote while it looked at launch (its log entries of level error or fatal, each once).
 */
import * as Updates from "expo-updates";
import { reportProblem } from "./diagnostics";

const EVERY_MS = 10 * 60_000;
/** After a failed look, the next return to the front tries again this soon. */
const RETRY_MS = 60_000;
/** How far back Expo's log is read on each return (it keeps entries for a day). */
const LOG_AGE_MS = 24 * 60 * 60_000;

let nextLook = 0;
/** The newest Expo log entry already reported: this launch's own look onwards (earlier runs reported theirs). */
let reportedUpTo = Date.now() - 5 * 60_000;

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export function lookForBundleUpdate(now: number = Date.now()): void {
  if (!Updates.isEnabled || __DEV__) return;
  reportExpoFailures();
  if (now < nextLook) return;
  nextLook = now + EVERY_MS;
  Updates.checkForUpdateAsync()
    .then((found) => (found.isAvailable ? Updates.fetchUpdateAsync() : undefined))
    .catch((failure: unknown) => {
      nextLook = Date.now() + RETRY_MS;
      reportProblem(`An update would not download: ${say(failure)}`);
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
 * From the background check (iOS wakes the app now and then, the phone locked or not): a waiting update downloads, so
 * the next start runs it. A failure is reported once the app next reaches the server.
 */
export async function fetchBundleInBackground(): Promise<void> {
  if (!Updates.isEnabled || __DEV__) return;
  try {
    const found = await Updates.checkForUpdateAsync();
    if (found.isAvailable) await Updates.fetchUpdateAsync();
  } catch (failure) {
    reportProblem(`An update would not download in the background: ${say(failure)}`);
  }
}
