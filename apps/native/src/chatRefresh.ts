/**
 * Keeps the chats kept on the phone (`chatCache.ts`) current while others are on screen: the folder's list, then the
 * last window of its running, pinned and newest chats that changed since they were kept, only what came after what is
 * kept. The app runs it every 5 minutes while it is in front, when it comes back to the front and after a turn ended;
 * iOS's background task runs it now and then (iOS decides when, at the earliest every 15 minutes). Between those,
 * `refreshGrown` brings the chats whose file grew, a running one's new steps, every few seconds. A chat opened afterwards
 * shows what was read here at once.
 */
import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  type FolderPath,
  type SessionEntryWindow,
  type SessionEntryWindowArgs,
  type SessionFile,
  SessionFileStore,
  SessionPinStore,
  type ThreadId,
} from "@omp-app/contracts";
import { windowCuts } from "../../ui/src/chat/windowCuts";
import { type ChatCache, KEPT_BYTES, versionOf } from "./chatCache";
import { openChats } from "./openChats";

/** How often the app refreshes the kept chats while it is in front (the owner asked for about every 5 minutes). */
export const REFRESH_MS = 5 * 60 * 1000;
/** How often the chats that grew are brought up to date: a chat opened then shows steps at most this old at once. */
export const GROWN_EVERY_MS = 15_000;
/** The same while the app goes on behind others (`stayConnected.ts`): each read wakes the phone's radio. */
export const GROWN_AT_REST_MS = 60_000;
/** The most chats one read brings up to date (`SessionEntryWindowsArgs`). */
export const GROWN_AT_ONCE = 24;
/** How many of the folder's chats (running first, then pinned, then the newest) are kept current. */
export const REFRESH_CHATS = 8;
/** How many of a folder's chats the list reads. */
export const LIST_LIMIT = 50;

/** The chats to keep current: running ones first, then pinned, then the newest, `limit` in all. */
export function chatsToKeep(
  sessions: readonly SessionFile[],
  pins: ReadonlySet<string>,
  limit: number,
): readonly SessionFile[] {
  const rank = (each: SessionFile) => (each.turn === "running" ? 0 : pins.has(each.id) ? 1 : 2);
  return [...sessions]
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** A chat whose file grew: what `SessionFileStore.changed` names of it. */
export type GrownChat = Pick<SessionFile, "id" | "sessionFile">;

const isOpen = (client: AppClient, id: ThreadId): boolean =>
  [...openChats(client)].some((chat) => chat.threadId === id);

/** The read of a chat's last window, or of what came after `newest`, the newest entry kept of it. */
function windowOf(
  client: AppClient,
  chat: GrownChat,
  newest: EntryId | undefined,
): SessionEntryWindowArgs {
  return {
    sessionFile: chat.sessionFile,
    byteBudget: KEPT_BYTES,
    ...windowCuts(client),
    countOlder: true,
    ...(newest === undefined ? {} : { since: newest }),
  };
}

/** The newest entry kept of a chat, for a server that reads on from it. */
function newestKept(client: AppClient, cache: ChatCache, id: ThreadId): EntryId | undefined {
  if (!client.hasCapability("host.window-since")) return undefined;
  return (cache.newest(id) ?? undefined) as EntryId | undefined;
}

/** Keeps what a read brought of a chat: joined to what is kept when it goes on from there. `at`: its row's version. */
function keep(cache: ChatCache, id: ThreadId, window: SessionEntryWindow, at?: string): void {
  if (window.since !== "found") {
    cache.keepShown(id, window, at);
    return;
  }
  const kept = cache.window(id)?.window;
  if (kept === undefined) return;
  cache.keepShown(id, { ...kept, entries: [...kept.entries, ...window.entries] }, at);
}

/** What came after the kept copies of `chats`, in one read; those the answer left out are not kept. */
async function readTogether(
  client: AppClient,
  chats: readonly { readonly chat: GrownChat; readonly newest: EntryId }[],
): Promise<readonly (SessionEntryWindow | null)[]> {
  if (chats.length === 0) return [];
  const { windows } = await client.port(SessionFileStore).readEntryWindows({
    windows: chats.map(({ chat, newest }) => windowOf(client, chat, newest)),
  });
  return windows;
}

/** Lets the screen draw between two chats kept: each is some 10 ms of the thread it draws with. */
const breathe = () => new Promise<void>((next) => setTimeout(next, 0));

/**
 * One refresh: reads the folder's list (kept), then each chosen chat's window that changed since kept: what came after
 * the kept ones together in one read, then whole windows one after the other, until `deadline` (ms since the epoch)
 * passes. Returns how many windows it kept.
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
  const late = () => options.deadline !== undefined && Date.now() > options.deadline;
  const chosen = chatsToKeep(listed.sessions, pins, options.limit ?? REFRESH_CHATS)
    .filter((chat) => cache.stale(chat) && !isOpen(client, chat.id))
    .map((chat) => ({ chat, newest: newestKept(client, cache, chat.id) }));
  if (late()) return 0;
  const together = client.hasCapability("host.windows-batch")
    ? chosen.flatMap(({ chat, newest }) => (newest === undefined ? [] : [{ chat, newest }]))
    : [];
  const read = new Set<ThreadId>();
  const windows = await readTogether(client, together);
  for (const [at, { chat }] of together.entries()) {
    const window = windows[at] ?? null;
    if (window === null) continue;
    read.add(chat.id);
    keep(cache, chat.id, window, versionOf(chat));
    await breathe();
  }
  for (const { chat, newest } of chosen) {
    if (read.has(chat.id)) continue;
    if (late()) break;
    // Opened meanwhile: it reads its own file.
    if (isOpen(client, chat.id)) continue;
    const window = await client
      .port(SessionFileStore)
      .readEntryWindow(windowOf(client, chat, newest));
    keep(cache, chat.id, window, versionOf(chat));
    read.add(chat.id);
  }
  return read.size;
}

/**
 * Brings what came after the kept copies of `grown`, chats whose files grew: one read for all of them. Chats the phone
 * keeps nothing of, and those open here (each reads its own file), are left out. Returns the chats it is done with; the
 * others (the answer was full, no longer the same file) are asked again. Nothing on a server that reads one at a time.
 */
export async function refreshGrown(
  client: AppClient,
  cache: ChatCache,
  grown: readonly GrownChat[],
): Promise<readonly ThreadId[]> {
  if (!client.hasCapability("host.windows-batch")) return grown.map((chat) => chat.id);
  const chats = grown.flatMap((chat) => {
    const newest = isOpen(client, chat.id) ? undefined : newestKept(client, cache, chat.id);
    return newest === undefined ? [] : [{ chat, newest }];
  });
  const asked = new Set(chats.map(({ chat }) => chat.id));
  const done = grown.map((chat) => chat.id).filter((id) => !asked.has(id));
  const windows = await readTogether(client, chats);
  for (const [at, { chat }] of chats.entries()) {
    const window = windows[at] ?? null;
    if (window === null) continue;
    done.push(chat.id);
    // Nothing new (the file grew by what no row shows), or opened meanwhile.
    if ((window.since === "found" && window.entries.length === 0) || isOpen(client, chat.id))
      continue;
    keep(cache, chat.id, window);
    await breathe();
  }
  return done;
}
