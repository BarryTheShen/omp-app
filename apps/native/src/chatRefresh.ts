/**
 * Keeps the chats kept on the phone (`chatCache.ts`) current in the background: the folder's list, then the last window
 * of its newest and pinned chats that changed since they were kept, one at a time. The app runs it every 5 minutes
 * while it is in front and when it comes back to the front; iOS's background task runs it now and then (iOS decides
 * when, at the earliest every 15 minutes). A chat opened afterwards shows what was read here at once.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type SessionFile,
  SessionFileStore,
  SessionPinStore,
} from "@omp-app/contracts";
import { OUTPUT_BYTES, WINDOW_BYTES } from "./chat";
import { type ChatCache, versionOf } from "./chatCache";

/** How often the app refreshes the kept chats while it is in front (the owner asked for about every 5 minutes). */
export const REFRESH_MS = 5 * 60 * 1000;
/** How many of the folder's chats (pinned first, then the newest) are kept current. */
export const REFRESH_CHATS = 8;
/** How many of a folder's chats the list reads. */
export const LIST_LIMIT = 50;

/** The chats to keep current: pinned ones first, then the newest, `limit` in all. */
export function chatsToKeep(
  sessions: readonly SessionFile[],
  pins: ReadonlySet<string>,
  limit: number,
): readonly SessionFile[] {
  const newest = [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [
    ...newest.filter((each) => pins.has(each.id)),
    ...newest.filter((each) => !pins.has(each.id)),
  ].slice(0, limit);
}

/**
 * One refresh: reads the folder's list (kept), then each chosen chat's window that changed since kept, one after the
 * other, until `deadline` (ms since the epoch) passes. Returns how many windows it read.
 */
export async function refreshChats(
  client: AppClient,
  cache: ChatCache,
  folder: FolderPath,
  options: { readonly limit?: number; readonly deadline?: number } = {},
): Promise<number> {
  const [listed, pinned] = await Promise.all([
    client.port(SessionFileStore).listSessions({ folder, limit: LIST_LIMIT }),
    client.port(SessionPinStore).list({}),
  ]);
  const pins = new Set(pinned.pins.map((pin) => pin.sessionId));
  cache.keepList(folder, {
    sessions: listed.sessions,
    running: listed.running ?? [],
    pins: [...pins],
  });
  let read = 0;
  for (const session of chatsToKeep(listed.sessions, pins, options.limit ?? REFRESH_CHATS)) {
    if (options.deadline !== undefined && Date.now() > options.deadline) break;
    if (!cache.stale(session)) continue;
    const window = await client.port(SessionFileStore).readEntryWindow({
      sessionFile: session.sessionFile,
      byteBudget: WINDOW_BYTES,
      outputBytes: OUTPUT_BYTES,
      countOlder: true,
    });
    cache.keepWindow(session.id, window, versionOf(session));
    read += 1;
  }
  return read;
}
