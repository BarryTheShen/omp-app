/**
 * Updates over the air when the app comes back to the front: `expo-updates` looks once at launch (`ON_LOAD`); a phone
 * that stays open for days looks again on its return, at most every ten minutes, and downloads what it finds. It runs
 * from the next start, or at once from Settings → App → This app (Restart to update).
 */
import * as Updates from "expo-updates";

const EVERY_MS = 10 * 60_000;
let lastLook = 0;

export function lookForBundleUpdate(now: number = Date.now()): void {
  if (!Updates.isEnabled || __DEV__ || now - lastLook < EVERY_MS) return;
  lastLook = now;
  Updates.checkForUpdateAsync()
    .then((found) => (found.isAvailable ? Updates.fetchUpdateAsync() : undefined))
    .catch(() => undefined);
}
