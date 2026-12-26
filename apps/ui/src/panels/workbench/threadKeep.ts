import type { ThreadId } from "@omp-app/contracts";
import { clear, createStore, del, get, set } from "idb-keyval";
import type { ThreadKeep, ThreadRead } from "./threads";

/**
 * The threads a chat's page read ahead, kept in this browser between reloads (`preloadOpenThreads`), so a reload asks
 * the server only for threads whose entries changed since. Nothing kept when this browser cannot use IndexedDB.
 */
const store = createStore("omp-app-ui-threads", "threads");

/** How many chats' threads are kept; the least recently kept go first. */
const KEPT_CHATS = 12;
const ORDER = "order";

let writing = Promise.resolve();

/** Lets go of every chat's threads. */
export function forgetKeptThreads(): void {
  writing = writing.then(() => clear(store)).catch(() => undefined);
}

export const browserThreadKeep: ThreadKeep = {
  load: async (owner: ThreadId) => {
    try {
      return (await get<ThreadRead[]>(`chat:${owner}`, store)) ?? [];
    } catch {
      return [];
    }
  },
  save: (owner: ThreadId, reads: readonly ThreadRead[]) => {
    // One write after another, so the order of chats is never written from two places at once.
    writing = writing
      .then(async () => {
        await set(`chat:${owner}`, reads, store);
        const order = ((await get<string[]>(ORDER, store)) ?? []).filter((id) => id !== owner);
        order.push(owner);
        for (const gone of order.splice(0, Math.max(0, order.length - KEPT_CHATS)))
          await del(`chat:${gone}`, store);
        await set(ORDER, order, store);
      })
      .catch(() => undefined);
  },
};
