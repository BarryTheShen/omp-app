/**
 * Keeps the chats a device holds a copy of current while others are on screen, on the web and in the iPhone app: the
 * list's running, pinned and newest chats that changed since they were kept, and every few seconds those whose files
 * grew, a running one's new steps, in one read for all of them. A chat opened afterwards shows what was read here at once
 * (the owner, Dec 22: "all of the actively running sessions should be updated even though it's not being actively
 * viewed").
 */
import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  type SessionEntryWindow,
  type SessionEntryWindowArgs,
  type SessionFile,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import { windowCuts } from "./windowCuts";

/** How often the list's chats are looked at while the app is in front (the owner asked for about every 5 minutes). */
export const REFRESH_MS = 5 * 60 * 1000;
/** Soon after a turn ends: its reply is in its file then. */
export const ENDED_REFRESH_MS = 2_000;
/** How often the chats that grew are brought up to date: a chat opened then shows steps at most this old at once. */
export const GROWN_EVERY_MS = 15_000;
/** The most chats one read brings up to date (`SessionEntryWindowsArgs`). */
export const GROWN_AT_ONCE = 24;
/** How many of the list's chats (running first, then pinned, then the newest) are kept current. */
export const REFRESH_CHATS = 8;

/** A chat whose file grew: what `SessionFileStore.changed` names of it. */
export type GrownChat = Pick<SessionFile, "id" | "sessionFile">;

/** What a device keeps of a server's chats: the last window of each, as the server sent it. */
export interface Copies {
  /** The newest entry a chat's copy holds; undefined when there is none. */
  newest(id: ThreadId): Promise<EntryId | undefined>;
  /** Whether a chat's copy was read at another version of its file than the list's (`versionOf`), or there is none. */
  stale(session: SessionFile): Promise<boolean>;
  /** Keeps a window read of a chat, joined to its copy when it goes on from there (`since: "found"`). */
  keep(id: ThreadId, window: SessionEntryWindow, version?: string): Promise<void>;
  /** A chat on screen reads its own file, and keeps it. */
  onScreen(id: ThreadId): boolean;
  /** How much of a chat is kept, and so read at first. */
  readonly byteBudget: number;
}

/** What tells one version of a chat's file from another, by its row in the list. */
export const versionOf = (session: Pick<SessionFile, "updatedAt" | "sizeBytes">): string =>
  `${session.updatedAt}|${session.sizeBytes}`;

/** The chats to keep current: running ones first, then pinned, then the newest, `limit` in all. */
export function chatsToKeep(
  sessions: readonly SessionFile[],
  pins: ReadonlySet<string>,
  limit: number = REFRESH_CHATS,
): readonly SessionFile[] {
  const rank = (each: SessionFile) => (each.turn === "running" ? 0 : pins.has(each.id) ? 1 : 2);
  return [...sessions]
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** The read of a chat's last window, or of what came after `newest`, the newest entry its copy holds. */
function windowOf(
  client: AppClient,
  copies: Copies,
  chat: GrownChat,
  newest: EntryId | undefined,
): SessionEntryWindowArgs {
  return {
    sessionFile: chat.sessionFile,
    byteBudget: copies.byteBudget,
    ...windowCuts(client),
    countOlder: true,
    ...(newest === undefined ? {} : { since: newest }),
  };
}

/** The newest entry kept of a chat, for a server that reads on from it. */
async function newestKept(
  client: AppClient,
  copies: Copies,
  id: ThreadId,
): Promise<EntryId | undefined> {
  return client.hasCapability("host.window-since") ? copies.newest(id) : undefined;
}

/** What came after the copies of `chats`, in one read; null for those the answer left out. */
async function readTogether(
  client: AppClient,
  copies: Copies,
  chats: readonly { readonly chat: GrownChat; readonly newest: EntryId }[],
): Promise<readonly (SessionEntryWindow | null)[]> {
  if (chats.length === 0) return [];
  const { windows } = await client.port(SessionFileStore).readEntryWindows({
    windows: chats.map(({ chat, newest }) => windowOf(client, copies, chat, newest)),
  });
  return windows;
}

/** Lets the screen draw between two chats kept: each is some 10 ms of a phone's drawing thread. */
const breathe = () => new Promise<void>((next) => setTimeout(next, 0));

/**
 * Brings the copies of the list's `chats` (`chatsToKeep`) up to date where their files changed: what came after them
 * together in one read, then whole windows one after the other, each after `beforeWhole`, until `deadline` (ms since the
 * epoch) passes. Returns how many it kept.
 */
export async function refreshListed(
  client: AppClient,
  copies: Copies,
  chats: readonly SessionFile[],
  { deadline, beforeWhole }: { deadline?: number; beforeWhole?: () => Promise<void> } = {},
): Promise<number> {
  const late = () => deadline !== undefined && Date.now() > deadline;
  const chosen: { readonly chat: SessionFile; readonly newest: EntryId | undefined }[] = [];
  for (const chat of chats)
    if (!copies.onScreen(chat.id) && (await copies.stale(chat)))
      chosen.push({ chat, newest: await newestKept(client, copies, chat.id) });
  if (late()) return 0;
  const together = client.hasCapability("host.windows-batch")
    ? chosen.flatMap(({ chat, newest }) => (newest === undefined ? [] : [{ chat, newest }]))
    : [];
  const read = new Set<ThreadId>();
  const windows = await readTogether(client, copies, together);
  for (const [at, { chat }] of together.entries()) {
    const window = windows[at] ?? null;
    if (window === null) continue;
    read.add(chat.id);
    await copies.keep(chat.id, window, versionOf(chat));
    await breathe();
  }
  for (const { chat, newest } of chosen) {
    if (read.has(chat.id)) continue;
    await beforeWhole?.();
    if (late()) break;
    // Opened meanwhile: it reads its own file.
    if (copies.onScreen(chat.id)) continue;
    const window = await client
      .port(SessionFileStore)
      .readEntryWindow(windowOf(client, copies, chat, newest));
    await copies.keep(chat.id, window, versionOf(chat));
    read.add(chat.id);
  }
  return read.size;
}

/**
 * Brings what came after the copies of `grown`, chats whose files grew: one read for all of them. Chats the device keeps
 * nothing of, and those on screen (each reads its own file), are left out. Returns the chats it is done with; the others
 * (the answer was full, no longer the same file) are asked again. Nothing on a server that reads one at a time.
 */
export async function refreshGrown(
  client: AppClient,
  copies: Copies,
  grown: readonly GrownChat[],
): Promise<readonly ThreadId[]> {
  if (!client.hasCapability("host.windows-batch")) return grown.map((chat) => chat.id);
  const chats: { readonly chat: GrownChat; readonly newest: EntryId }[] = [];
  for (const chat of grown) {
    const newest = copies.onScreen(chat.id) ? undefined : await newestKept(client, copies, chat.id);
    if (newest !== undefined) chats.push({ chat, newest });
  }
  const asked = new Set(chats.map(({ chat }) => chat.id));
  const done = grown.map((chat) => chat.id).filter((id) => !asked.has(id));
  const windows = await readTogether(client, copies, chats);
  for (const [at, { chat }] of chats.entries()) {
    const window = windows[at] ?? null;
    if (window === null) continue;
    done.push(chat.id);
    // Nothing new (the file grew by what no row shows), or opened meanwhile.
    if ((window.since === "found" && window.entries.length === 0) || copies.onScreen(chat.id))
      continue;
    await copies.keep(chat.id, window);
    await breathe();
  }
  return done;
}

/** The chats that grew since they were read last, brought up to date `GROWN_AT_ONCE` at a time. */
export class GrownChats {
  readonly #client: AppClient;
  readonly #copies: Copies;
  readonly #grown = new Map<ThreadId, GrownChat>();
  #reading = false;
  /** When the last read began (ms since the epoch). */
  readAt = 0;

  constructor(client: AppClient, copies: Copies) {
    this.#client = client;
    this.#copies = copies;
  }

  add(chat: GrownChat): void {
    this.#grown.set(chat.id, { id: chat.id, sessionFile: chat.sessionFile });
  }

  remove(id: ThreadId): void {
    this.#grown.delete(id);
  }

  /** Reads what the chats that grew have more, unless a read is under way or the link is down. */
  read(): void {
    if (this.#reading || this.#grown.size === 0 || this.#client.connectionState !== "open") return;
    this.#reading = true;
    this.readAt = Date.now();
    const asked = [...this.#grown.values()].slice(0, GROWN_AT_ONCE);
    // One that grows while it is read is asked for again.
    for (const chat of asked) this.#grown.delete(chat.id);
    const askAgain = (done: readonly ThreadId[]) => {
      for (const chat of asked) if (!done.includes(chat.id)) this.#grown.set(chat.id, chat);
    };
    refreshGrown(this.#client, this.#copies, asked)
      .then(askAgain, () => askAgain([]))
      .finally(() => {
        this.#reading = false;
      });
  }
}
