/**
 * The chats as the server last sent them, kept on the phone for each server: the chat list and each recent chat's last
 * window show at once at launch and when a chat opens, and the server's answers replace them as they come. Over a slow
 * link those answers take seconds to minutes, and the app showed a spinner until then. `chatRefresh.ts` keeps them
 * current in the background. Files under `Documents/chat-cache/`; older builds ignore them. What a chat holds before its
 * kept window is in its history (`chatHistory.ts`).
 */

import type {
  EntryId,
  FolderPath,
  RunningSession,
  SessionFile,
  ThreadId,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import { Directory, File, Paths } from "expo-file-system";
import type { ChatLeft } from "../../ui/src/chat/asLeft";
import { versionOf } from "../../ui/src/chat/keepCurrent";
import { keptTail } from "../../ui/src/chat/store";
import { type ChatHistory, chatHistory, type KeptEntries } from "./chatHistory";

/** At most this many chats' windows are kept; the one kept longest ago goes first. */
export const KEPT_WINDOWS = 24;
/** What a kept window is cut back to once it is twice as large: it is read and drawn whole when its chat opens. */
export const KEPT_BYTES = 128 * 1024;

export interface KeptList {
  readonly sessions: readonly SessionFile[];
  readonly running: readonly RunningSession[];
  readonly pins: readonly ThreadId[];
}

/** A chat's last window as the server sent it, with the list row's version it was read at (null: not known). */
export interface KeptWindow {
  readonly window: KeptEntries;
  readonly at: string | null;
}

interface KeptServer {
  launch?: { readonly folder: FolderPath; readonly home: FolderPath | null };
  lists?: Record<string, KeptList>;
  /** Each kept window's time (ms since the epoch), list row version, first and newest entry, by chat. */
  windows?: Record<
    string,
    {
      readonly keptAt: number;
      readonly at: string | null;
      readonly start?: string | null;
      readonly end?: string | null;
    }
  >;
}

const cacheDir = new Directory(Paths.document, "chat-cache");
const indexFile = () => new File(cacheDir, "index.json");
let index: Record<string, KeptServer> | null = null;
/** Goes up as a server is left: a chat screen that goes after that leaves nothing behind. */
let stay = 0;
/** Chats deleted from here: nor does theirs. */
const deleted = new Set<ThreadId>();

function readJson<T>(file: File): T | null {
  try {
    return file.exists ? (JSON.parse(file.textSync()) as T) : null;
  } catch {
    return null;
  }
}

function remove(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // Left on the phone; the index no longer names it.
  }
}

function writeJson(file: File, value: unknown): void {
  try {
    if (!cacheDir.exists) cacheDir.create({ intermediates: true });
    file.write(JSON.stringify(value));
  } catch {
    // Kept for this launch only: the next one waits for the server, as before.
  }
}

function all(): Record<string, KeptServer> {
  if (index === null) index = readJson<Record<string, KeptServer>>(indexFile()) ?? {};
  return index;
}

function server(origin: string): KeptServer {
  const every = all();
  every[origin] ??= {};
  return every[origin];
}

const saveIndex = (): void => writeJson(indexFile(), all());

/** A short stable name for a server's address, for file names. */
export function serverName(origin: string): string {
  let hash = 5381;
  for (let at = 0; at < origin.length; at++) hash = ((hash * 33) ^ origin.charCodeAt(at)) >>> 0;
  return hash.toString(36);
}

/** The newest entry of a window; null for one that ends without an id. */
const endOf = (window: KeptEntries): string | null => {
  const id = window.entries.at(-1)?.id;
  return typeof id === "string" ? id : null;
};

/** What the phone keeps of one server's chats (`origin`: its address). */
export function chatCache(origin: string) {
  const nameOf = (threadId: ThreadId) => `${serverName(origin)}-${encodeURIComponent(threadId)}`;
  const windowFile = (threadId: ThreadId) => new File(cacheDir, `${nameOf(threadId)}.json`);
  /** What the chat showed beyond its file, in a file of its own: older builds do not look at it. */
  const leftFile = (threadId: ThreadId) => new File(cacheDir, `${nameOf(threadId)}~left.json`);
  const ofStay = stay;
  /** Whether nothing is kept of the chat any more, though its screen still goes. */
  const isGone = (threadId: ThreadId): boolean => ofStay !== stay || deleted.has(threadId);
  /** Lets go of all that is kept of a chat; the index is the caller's to save. */
  const letGo = (threadId: ThreadId): void => {
    history(threadId).forget();
    remove(windowFile(threadId));
    remove(leftFile(threadId));
  };
  /** What the chat holds before its kept window, as far as it was read. */
  const history = (threadId: ThreadId): ChatHistory => chatHistory(nameOf(threadId));
  const row = (threadId: ThreadId): SessionFile | undefined => {
    for (const list of Object.values(server(origin).lists ?? {}))
      for (const session of list.sessions) if (session.id === threadId) return session;
    return undefined;
  };
  const keepWindow = (threadId: ThreadId, window: KeptEntries, at: string | undefined): void => {
    const kept = server(origin);
    const listed = row(threadId);
    const version = at ?? (listed === undefined ? null : versionOf(listed));
    writeJson(windowFile(threadId), { window, at: version } satisfies KeptWindow);
    const windows = {
      ...kept.windows,
      [threadId]: {
        keptAt: Date.now(),
        at: version,
        start: window.oldestId,
        end: endOf(window),
      },
    };
    const order = Object.entries(windows).sort((a, b) => b[1].keptAt - a[1].keptAt);
    for (const [dropped] of order.slice(KEPT_WINDOWS)) {
      delete windows[dropped];
      letGo(dropped as ThreadId);
    }
    kept.windows = windows;
    saveIndex();
  };
  return {
    history,
    launch: () => server(origin).launch ?? null,
    keepLaunch: (launch: {
      readonly folder: FolderPath;
      readonly home: FolderPath | null;
    }): void => {
      server(origin).launch = launch;
      saveIndex();
    },
    list: (folder: FolderPath): KeptList | null => server(origin).lists?.[folder] ?? null,
    keepList: (folder: FolderPath, list: KeptList): void => {
      const kept = server(origin);
      kept.lists = { ...kept.lists, [folder]: list };
      saveIndex();
    },
    window: (threadId: ThreadId): KeptWindow | null =>
      server(origin).windows?.[threadId] === undefined
        ? null
        : readJson<KeptWindow>(windowFile(threadId)),
    /** The newest entry kept of a chat, without reading its window; null when nothing is kept of it. */
    newest: (threadId: ThreadId): string | null => {
      const kept = server(origin).windows?.[threadId];
      if (kept === undefined) return null;
      if (kept.end !== undefined) return kept.end;
      // Kept by an app from before its newest entry was noted.
      const window = readJson<KeptWindow>(windowFile(threadId))?.window;
      return window === undefined ? null : endOf(window);
    },
    /**
     * Keeps a chat's newest entries: `shown`, in one piece up to the file's end, as far back as the phone holds them.
     * The kept window starts where it did until it is twice `KEPT_BYTES`; its older half then goes to the chat's
     * history, and so does the whole of it when `shown` does not reach it any more (more came than one read brings).
     * `at` is the list row's version it was read at, else the kept list's row for the chat (the file may have changed
     * after that row: the background refresh then reads it again).
     */
    keepShown: (threadId: ThreadId, shown: KeptEntries, at?: string): void => {
      if (isGone(threadId)) return;
      const { entries } = shown;
      const kept = server(origin).windows?.[threadId];
      const left = (): KeptEntries | undefined =>
        readJson<KeptWindow>(windowFile(threadId))?.window;
      const start = kept === undefined ? null : (kept.start ?? left()?.oldestId ?? null);
      const place = entries.findIndex((entry) => entry.id === start);
      if (start !== null && place === -1) {
        const end = left();
        if (end !== undefined) history(threadId).keepEnd(end);
      }
      const from = Math.max(place, 0);
      const until = (bytes: number): number =>
        entries.length - keptTail(entries.slice(from) as unknown as SessionEntry[], bytes).length;
      const cut = until(2 * KEPT_BYTES) === from ? from : until(KEPT_BYTES);
      const piece = (first: number, end?: number): KeptEntries => ({
        entries: entries.slice(first, end),
        hasOlder: first > 0 || shown.hasOlder,
        oldestId: first === 0 ? shown.oldestId : ((entries[first]?.id ?? null) as EntryId | null),
        ...(shown.olderEntries === undefined ? {} : { olderEntries: shown.olderEntries + first }),
      });
      const next = entries[cut]?.id;
      if (cut > from && typeof next === "string") history(threadId).keep(next, piece(from, cut));
      keepWindow(threadId, piece(cut), at);
    },
    /** What the chat showed beyond its file when it was last on screen (`asLeft.ts`); null when its file had it all. */
    left: (threadId: ThreadId): ChatLeft | null => readJson<ChatLeft>(leftFile(threadId)),
    keepLeft: (threadId: ThreadId, left: ChatLeft | null): void => {
      if (isGone(threadId)) return;
      if (left === null) {
        remove(leftFile(threadId));
        return;
      }
      writeJson(leftFile(threadId), left);
      // A new chat has no file yet: it takes its place among the kept ones all the same, as one still to be read.
      if (server(origin).windows?.[threadId] === undefined)
        keepWindow(threadId, { entries: [], hasOlder: false, oldestId: null }, "");
    },
    /** Lets go of a chat that was deleted. */
    forget: (threadId: ThreadId): void => {
      deleted.add(threadId);
      letGo(threadId);
      const { windows } = server(origin);
      if (windows?.[threadId] === undefined) return;
      delete windows[threadId];
      saveIndex();
    },
    /** Whether a chat's kept window is older than its row in the list (or none is kept). */
    stale: (session: SessionFile): boolean =>
      server(origin).windows?.[session.id]?.at !== versionOf(session),
  };
}

export type ChatCache = ReturnType<typeof chatCache>;

/** Forgets what was read this launch: the server it is of was left (or a test's relaunch). */
export function forgetLoadedChatCache(): void {
  index = null;
  stay += 1;
}
