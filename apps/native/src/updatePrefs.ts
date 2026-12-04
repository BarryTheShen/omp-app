/**
 * Whether updates over the air download by themselves (Settings → App → This app). Off by default: an update found is
 * offered first (`UpdateBanner`, Download or Later), as the owner asked on 2026-12-04. Kept on the phone
 * (`update-prefs.json` in the app's documents), read before the first look for an update.
 */
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

const kept = () => new File(Paths.document, "update-prefs.json");

function read(): boolean {
  try {
    const file = kept();
    if (!file.exists) return false;
    return (JSON.parse(file.textSync()) as { autoDownload?: unknown }).autoDownload === true;
  } catch {
    return false;
  }
}

let now = read();
const listeners = new Set<() => void>();

/** Whether an update found downloads at once rather than being offered. */
export const autoDownloadUpdates = (): boolean => now;

export function setAutoDownloadUpdates(next: boolean): void {
  if (next === now) return;
  now = next;
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.write(JSON.stringify({ autoDownload: next }));
  } catch {
    // Not kept: it is back to off at the next launch.
  }
  for (const listener of listeners) listener();
}

export function useAutoDownloadUpdates(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => now,
  );
}
