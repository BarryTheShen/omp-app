/**
 * Keeps the chats kept on the phone (`chatCache.ts`) current while others are on screen (`keepCurrent.ts`, as the web
 * does): the folder's list, then the chats of it that changed since they were kept. The app runs it every 5 minutes
 * while it is in front, when it comes back to the front and after a turn ended; iOS's background task runs it now and
 * then (iOS decides when, at the earliest every 15 minutes). Between those, the chats whose files grow are brought up to
 * date every few seconds (`GrownChats`). A chat opened afterwards shows what was read here at once.
 */
import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  type FolderPath,
  SessionFileStore,
  SessionPinStore,
} from "@omp-app/contracts";
import { noteHarnesses } from "../../ui/src/chat/harness";
import {
  type Copies,
  chatsToKeep,
  REFRESH_CHATS,
  refreshListed,
} from "../../ui/src/chat/keepCurrent";
import { asItCan } from "../../ui/src/serverCan";
import { chatsOf, firstPageArgs } from "../../ui/src/sidebar/listArgs";
import { type ChatCache, KEPT_BYTES } from "./chatCache";
import { openChats } from "./openChats";

/** How often the chats that grew are read while the app goes on behind others (`stayConnected.ts`): each read wakes the
 * phone's radio. */
export const GROWN_AT_REST_MS = 60_000;
/** How many of a folder's chats the list reads. */
export const LIST_LIMIT = 50;

/** The phone's copies, for what keeps them current. */
export function phoneCopies(client: AppClient, cache: ChatCache): Copies {
  return {
    byteBudget: KEPT_BYTES,
    newest: async (id) => (cache.newest(id) ?? undefined) as EntryId | undefined,
    stale: async (session) => cache.stale(session),
    keep: async (id, window, version) => {
      if (window.since !== "found") {
        cache.keepShown(id, window, version);
        return;
      }
      const kept = cache.window(id)?.window;
      if (kept === undefined) return;
      // Another read of the chat, or the chat itself on screen for a moment, may have kept some of it meanwhile: only
      // what comes after the last entry held already joins the copy.
      const held = new Set(kept.entries.map((entry) => entry.id));
      const joins = window.entries.findLastIndex((entry) => held.has(entry.id)) + 1;
      const entries = [...kept.entries, ...window.entries.slice(joins)];
      cache.keepShown(id, { ...kept, entries }, version);
    },
    onScreen: (id) => [...openChats(client)].some((chat) => chat.threadId === id),
  };
}

/**
 * One refresh: reads the folder's list (kept), then what each chosen chat's file has more than its copy, until `deadline`
 * (ms since the epoch) passes. Returns how many windows it kept.
 */
export async function refreshChats(
  client: AppClient,
  cache: ChatCache,
  folder: FolderPath,
  options: { readonly limit?: number; readonly deadline?: number } = {},
): Promise<number> {
  const [listed, pinned] = await Promise.all([
    asItCan(
      () => firstPageArgs(client),
      (args) => client.port(SessionFileStore).listSessions({ folder, limit: LIST_LIMIT, ...args }),
    ),
    client.port(SessionPinStore).list({}),
  ]);
  noteHarnesses([...chatsOf(listed), ...(listed.running ?? [])]);
  const pins = new Set(pinned.pins.map((pin) => pin.sessionId));
  cache.keepList(folder, {
    sessions: chatsOf(listed),
    running: listed.running ?? [],
    pins: [...pins],
  });
  return refreshListed(
    client,
    phoneCopies(client, cache),
    chatsToKeep(listed.sessions, pins, options.limit ?? REFRESH_CHATS),
    options.deadline === undefined ? {} : { deadline: options.deadline },
  );
}
