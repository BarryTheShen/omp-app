import type { SessionEntry } from "@omp-app/contracts/chat";
import { clear, createStore, del, get, promisifyRequest, set } from "idb-keyval";
import type { ChatLeft } from "./asLeft";

/**
 * The newest window of each recently opened chat, and of the list's first ones (`keepCurrent.ts`), kept in this browser so
 * a chat shows at once, before the app's server has read its file. The file's window replaces it as soon as it arrives.
 */
const store = createStore("omp-app-ui-windows", "windows");

/** How many chats are kept; the least recently opened go first. */
const KEPT_CHATS = 40;
const ORDER = "order";

export interface CachedWindow {
  readonly entries: readonly SessionEntry[];
  readonly hasOlder: boolean;
  /** The version of the chat's file it was read at, by the chat's row (`versionOf`); not known of one kept on screen. */
  readonly version?: string;
}

/** The window kept for a chat, if any (and nothing if this browser cannot use IndexedDB). */
export async function cachedWindow(threadId: string): Promise<CachedWindow | undefined> {
  try {
    return await get<CachedWindow>(`chat:${threadId}`, store);
  } catch {
    return undefined;
  }
}

let writing = Promise.resolve();

/** Keeps a chat's newest window, and forgets the least recently opened chats beyond {@link KEPT_CHATS}. */
export function keepWindow(threadId: string, window: CachedWindow): void {
  unpaired = false;
  // One write after another, so the order of chats is never written from two places at once.
  writing = writing
    .then(async () => {
      await set(`chat:${threadId}`, { entries: window.entries, hasOlder: window.hasOlder }, store);
      await putLast(threadId);
    })
    .catch(() => undefined);
}

async function forget(threadId: string): Promise<void> {
  await Promise.all([del(`chat:${threadId}`, store), del(`left:${threadId}`, store)]);
}

async function putLast(threadId: string): Promise<void> {
  const order = ((await get<string[]>(ORDER, store)) ?? []).filter((id) => id !== threadId);
  order.push(threadId);
  for (const gone of order.splice(0, Math.max(0, order.length - KEPT_CHATS))) await forget(gone);
  await set(ORDER, order, store);
}

/** Chats deleted from here, and whether the pairing ended: a pane that goes after that leaves nothing behind. */
const deleted = new Set<string>();
let unpaired = false;

/** What a chat showed beyond its file when this browser had it on screen last (`asLeft.ts`). */
export async function leftOf(threadId: string): Promise<ChatLeft | undefined> {
  try {
    await writing;
    return await get<ChatLeft>(`left:${threadId}`, store);
  } catch {
    return undefined;
  }
}

/** Keeps that beside the chat's window; null: its file has all of it. */
export function keepLeft(threadId: string, left: ChatLeft | null): void {
  if (unpaired || deleted.has(threadId)) return;
  // Asked for now, not after the writes under way, and committed at once: a page that goes does not live to see them end,
  // and what it has not committed by then is dropped.
  const written = (async () =>
    store("readwrite", (kept) => {
      if (left === null) kept.delete(`left:${threadId}`);
      else kept.put(left, `left:${threadId}`);
      const { transaction } = kept;
      const done = promisifyRequest(transaction);
      transaction.commit?.();
      return done;
    }))();
  writing = Promise.all([writing, written])
    .then(async () => {
      if (left === null || ((await get<string[]>(ORDER, store)) ?? []).includes(threadId)) return;
      await putLast(threadId);
    })
    .catch(() => undefined);
}

/** Calls `keep` as the page leaves the front, where a browser may end it, and as it goes; returns the stop. */
export function asPageGoes(keep: () => void): () => void {
  const hidden = (): void => {
    if (document.visibilityState === "hidden") keep();
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", keep);
  return () => {
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", keep);
  };
}

/**
 * The chats this page has open (a pane's, or one kept open after its pane moved on): each reads its own window again when
 * a turn ends and keeps it (`ChatController`), so nothing else reads it for them.
 */
const openHere = new Set<{ readonly threadId: string | null }>();

/** A chat open in this page from now until the returned function is called. */
export function openInPage(chat: { readonly threadId: string | null }): () => void {
  openHere.add(chat);
  return () => openHere.delete(chat);
}

/** Whether this page has the chat open, so its window is kept current already. */
export function isOpenInPage(threadId: string): boolean {
  for (const chat of openHere) if (chat.threadId === threadId) return true;
  return false;
}

/** The window kept for a chat once the writes asked for before are done. */
export async function writtenWindow(threadId: string): Promise<CachedWindow | undefined> {
  await writing;
  return cachedWindow(threadId);
}

/**
 * Writes what `next` makes of the window kept for a chat, undefined when none is; it gives undefined to leave things as
 * they are. A chat kept already keeps its place in the order: one whose turns end often does not push out the ones opened
 * since. Resolves once written.
 */
export function updateWindow(
  threadId: string,
  next: (kept: CachedWindow | undefined) => CachedWindow | undefined,
): Promise<void> {
  writing = writing
    .then(async () => {
      const window = next(await get<CachedWindow>(`chat:${threadId}`, store));
      if (window === undefined) return;
      await set(`chat:${threadId}`, window, store);
      const order = (await get<string[]>(ORDER, store)) ?? [];
      if (!order.includes(threadId)) await putLast(threadId);
    })
    .catch(() => undefined);
  return writing;
}

/** Forgets the window kept for a chat that was deleted. */
export function forgetWindow(threadId: string): void {
  deleted.add(threadId);
  writing = writing
    .then(async () => {
      await forget(threadId);
      const order = (await get<string[]>(ORDER, store)) ?? [];
      await set(
        ORDER,
        order.filter((id) => id !== threadId),
        store,
      );
    })
    .catch(() => undefined);
}

/**
 * Forgets every kept window, when the server says this device is no longer paired: they hold chats' tool output as it
 * came, a secret's value among it, and they belonged to the pairing that ended.
 */
export function forgetAllWindows(): void {
  unpaired = true;
  writing = writing.then(() => clear(store)).catch(() => undefined);
}
