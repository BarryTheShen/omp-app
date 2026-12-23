/**
 * The service worker answers a load of the app with the page kept on this device and fetches the server's meanwhile
 * (`public/sw.js`). When the server's names another build (the app was updated), it says so here once that build's files
 * are on this device: a page that has just loaded and nobody touched reloads at once, so a reload after an update shows
 * the new app a moment later; any other, or one reloaded for this a minute ago already, offers the reload (`update.ts`).
 */
import { reloadPage } from "./pageReload";

/** A page this young when told reloads at once: later its person may be reading or typing already. */
export const FRESH_MS = 4_000;
/** Not again within this long of a reload for it: a page the worker failed to keep would otherwise reload for good. */
export const AGAIN_AFTER_MS = 60_000;
const RELOADED_KEY = "omp-app:page-changed";

let changed = false;
const listeners = new Set<() => void>();

/** Whether the server serves another build than this page's, as the worker said. */
export function pageChanged(): boolean {
  return changed;
}

/** Called when the worker says the server serves another build. */
export function onPageChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Whether a page told so `ageMs` after it loaded reloads now: not one its person has `touched` (a click, a key), nor
 * when the last reload for it, at `lastAt`, was a moment ago.
 */
export function reloadsNow(
  ageMs: number,
  touched: boolean,
  now: number,
  lastAt: number | null,
): boolean {
  return ageMs < FRESH_MS && !touched && (lastAt === null || now - lastAt >= AGAIN_AFTER_MS);
}

/** How long an update's files are waited for (800 KB, a minute at 13 KB/s): past it the reload is offered without them. */
const FILES_WITHIN_MS = 5 * 60_000;

/**
 * Has the worker bring the build the server serves now, and settles once its files are on this device, so the reload
 * offered then shows it at once; right away where no worker answers the app's loads.
 */
export function bringServedBuild(): Promise<void> {
  const worker = "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
  if (worker === null || changed) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      stop();
      clearTimeout(timer);
      resolve();
    };
    const stop = onPageChanged(done);
    const timer = setTimeout(done, FILES_WITHIN_MS);
    worker.postMessage({ type: "omp-app:bring-page", path: window.location.pathname });
  });
}

function lastReload(): number | null {
  try {
    const at = Number(sessionStorage.getItem(RELOADED_KEY));
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

/** Listens for the worker's word from the page's first moment (its messages wait until then). */
export function listenForPageChanges(): void {
  const workers = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
  if (workers === undefined) return;
  workers.addEventListener("message", (event: MessageEvent) => {
    if ((event.data as { type?: unknown } | null)?.type !== "omp-app:page-changed") return;
    changed = true;
    const now = Date.now();
    const touched = navigator.userActivation?.hasBeenActive === true;
    if (reloadsNow(performance.now(), touched, now, lastReload())) {
      try {
        sessionStorage.setItem(RELOADED_KEY, String(now));
      } catch {
        // No session storage: no reload either, which could not tell itself from the next one.
        for (const listener of [...listeners]) listener();
        return;
      }
      reloadPage("page-changed");
      return;
    }
    for (const listener of [...listeners]) listener();
  });
  workers.startMessages();
}
