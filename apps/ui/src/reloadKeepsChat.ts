import { reloadCutsOff } from "./cutOff";
import { reloadPage } from "./pageReload";

/**
 * Which page loads come back to the chat the page showed, where a launch opens on a new chat on a phone (#2819):
 * - the app's own reload (its banner's Reload): a mark in the tab's session storage, which a reload keeps and a launch
 *   does not have;
 * - any load within an hour of the page last being up (the issue's choice B): iOS reloads a Home Screen app it put away,
 *   and to the page that looks the same as a launch. When the page was last up is kept in local storage as the page goes
 *   away (hidden, or unloaded).
 */
const KEY = "omp-app:reload-keeps-chat";
const LAST_UP_KEY = "omp-app:last-up";
/** How long after the page was last up a load still comes back to its chat (#2819). */
const KEEP_CHAT_MS = 60 * 60 * 1000;

/** The next load of this page comes back to the chat shown now (the app's own reload, or the iPhone app's new pages). */
export function keepChatOnNextLoad(): void {
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
    // No session storage (a private window's full storage): a plain reload.
  }
}

/** Reloads the page; the chat shown now is shown again after it. */
export function reloadKeepingChat(): void {
  keepChatOnNextLoad();
  reloadPage("keep-chat");
}

/** The app's pages over the chats: one that a part's reload was for is open again after it. */
export type AppPage = "settings" | "dashboard";
const PART_KEY = "omp-app:reload-for-part";
/** Not again within this long of a reload for a part: one that does not come after it either would reload for good. */
const PART_AGAIN_MS = 60_000;

interface PartReload {
  readonly at: number;
  readonly page: AppPage | null;
}

function partReload(): PartReload | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PART_KEY) ?? "null") as PartReload | null;
    return typeof saved?.at === "number" ? saved : null;
  } catch {
    return null;
  }
}

/**
 * Loads the app again because a part of it comes no other way (`PartLost`, `parts.ts`): the chat, and `page`, are open
 * again after it. False where it does not: the app is not on this device (`public/sw.js`), and with the server away
 * nothing would be left of it; it would cut something off; or it was done for this a moment ago.
 */
export function reloadForPart(page: AppPage | null): boolean {
  const onDevice = (navigator.serviceWorker as ServiceWorkerContainer | undefined)?.controller;
  if (onDevice == null || reloadCutsOff()) return false;
  const last = partReload();
  if (last !== null && Date.now() - last.at < PART_AGAIN_MS) return false;
  try {
    sessionStorage.setItem(PART_KEY, JSON.stringify({ at: Date.now(), page } satisfies PartReload));
  } catch {
    // No session storage: a page that could not tell this reload from the next one makes none.
    return false;
  }
  keepChatOnNextLoad();
  reloadPage("part");
  return true;
}

/** The page to open as this load starts, after a reload for its part; read once (a later reload opens nothing). */
function pageToOpen(): AppPage | null {
  const last = partReload();
  if (last === null || last.page === null) return null;
  try {
    sessionStorage.setItem(
      PART_KEY,
      JSON.stringify({ at: last.at, page: null } satisfies PartReload),
    );
  } catch {
    return null;
  }
  return Date.now() - last.at < PART_AGAIN_MS ? last.page : null;
}

export const openAgain: AppPage | null = pageToOpen();

function appReload(): boolean {
  try {
    const kept = sessionStorage.getItem(KEY) === "1";
    sessionStorage.removeItem(KEY);
    return kept;
  } catch {
    return false;
  }
}

function upLately(): boolean {
  try {
    const at = Number(localStorage.getItem(LAST_UP_KEY));
    return at > 0 && Date.now() - at < KEEP_CHAT_MS;
  } catch {
    return false;
  }
}

/** Whether this page load comes back to the chat the page showed, read once as the page loads (the mark is used up). */
export const loadKeepsChat: boolean = appReload() || upLately();

function noteUp(): void {
  try {
    localStorage.setItem(LAST_UP_KEY, String(Date.now()));
  } catch {
    // No local storage: every load counts as a launch.
  }
}

// Noted as the page goes away, after this load's own reading above.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") noteUp();
});
window.addEventListener("pagehide", noteUp);
