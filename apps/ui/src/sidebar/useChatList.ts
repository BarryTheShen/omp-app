import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  ChatSessionPort,
  type FolderPath,
  type RunningSession,
  SessionFile,
  SessionFileStore,
  type SessionListResult,
  SessionPinStore,
  type ThreadId,
} from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { firstPromptOf, noteFirstPrompt } from "../chat/firstPrompts";
import { refreshKeptWindow } from "../chat/prefetch";
import { noteSavedTitles } from "../chat/savedTitles";
import { forgetWindow } from "../chat/windowCache";
import { follow } from "../follow";
import { lastSeen } from "../lastSeen";
import { titleOf } from "./title";

/** How long a burst of file and turn changes is gathered before the list is read again. */
const SETTLE_MS = 250;
const LIMIT = 50;
/** The pages a search reads the older chats in: the most the server gives at once. */
const OLDER_PAGE = 100;

/**
 * A folder's chats as the list showed them last, also after a reload, so the list is there at once while it is read
 * again. The copy kept leaves out each chat's subagents (the list does not show them, and they can be many).
 */
const keptChats = (folder: FolderPath) =>
  lastSeen<readonly SessionFile[]>(`chats:${folder}`, (stored) => {
    if (!Array.isArray(stored)) return undefined;
    const sessions: SessionFile[] = [];
    for (const each of stored) {
      const parsed = SessionFile.safeParse(each);
      if (!parsed.success) return undefined;
      sessions.push(parsed.data);
    }
    return sessions;
  });

/** The launch folder's chats, kept current: which run a turn now, and which are pinned (omp's pins). */
export interface ChatList {
  readonly sessions: readonly SessionFile[];
  /**
   * The chats whose first reply runs now. omp writes a chat's file only once that reply is done, so these are not in
   * `sessions` yet: the server names only their ids.
   */
  readonly starting: readonly RunningSession[];
  readonly running: ReadonlySet<ThreadId>;
  /** The chats paused now (omp's `/pause`), wherever they are open. */
  readonly paused: ReadonlySet<ThreadId>;
  /** The chats the app continues by itself once their usage limit resets (#2781). */
  readonly continuing: ReadonlySet<ThreadId>;
  readonly pinned: ReadonlySet<ThreadId>;
  readonly setPinned: (id: ThreadId, pinned: boolean) => Promise<void>;
  /** Renames a chat, open or not; the list then shows the title omp saved (it trims and cleans what was typed). */
  readonly rename: (id: ThreadId, name: string) => Promise<void>;
  /**
   * Deletes a chat and its files. The server refuses a chat whose turn runs or that another tab holds, with its own
   * sentence; this tab's own panes do not count, so a chat may be deleted while one of them shows it.
   */
  readonly remove: (session: SessionFile) => Promise<void>;
  /**
   * The chats older than the list's first page, read by `readOlder` for a search: the list shows the newest 50, and a
   * search for an older chat's title found nothing (live test, round 6). Read page by page; `readingOlder` while it is.
   */
  readonly older: readonly SessionFile[];
  readonly readingOlder: boolean;
  /** Reads the chats past the first page again, from where it ended; a read under way gives way to it. */
  readonly readOlder: () => void;
}

/** What a title search looks through: the list's chats, then the older ones a search read. */
export function searchableChats(list: ChatList): readonly SessionFile[] {
  if (list.older.length === 0) return list.sessions;
  const shown = new Set(list.sessions.map((session) => session.id));
  return [...list.sessions, ...list.older.filter((session) => !shown.has(session.id))];
}

export function useChatList(client: AppClient, folder: FolderPath): ChatList {
  const [sessions, setSessions] = useState<readonly SessionFile[]>(
    () => keptChats(folder).get() ?? [],
  );
  const [starting, setStarting] = useState<readonly RunningSession[]>([]);
  const [running, setRunning] = useState<ReadonlySet<ThreadId>>(new Set());
  const [paused, setPaused] = useState<ReadonlySet<ThreadId>>(new Set());
  const [continuing, setContinuing] = useState<ReadonlySet<ThreadId>>(new Set());
  const [pins, setPins] = useState<{
    readonly ids: ReadonlySet<ThreadId>;
    readonly revision: string | null;
  }>({ ids: new Set(), revision: null });
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  /** Reads the list again now; a no-op once the folder's list is gone. */
  const reread = useRef<() => Promise<void>>(async () => undefined);
  /** False once the server turned out older than its chats' first messages (#2825): the rows then stay "New chat". */
  const namesKnown = useRef(true);
  /** The chats the list read last has files for: a chat starting that is not among them has its row added at once. */
  const listedIds = useRef<ReadonlySet<string>>(new Set());
  /** Where the first page ended: the older chats are read from there. */
  const firstCursor = useRef<SessionListResult["nextCursor"]>(null);
  const [older, setOlder] = useState<readonly SessionFile[]>([]);
  const [readingOlder, setReadingOlder] = useState(false);
  /** The read of the older chats under way: a newer one, or another folder, makes it stop. */
  const olderRead = useRef(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Another folder: its list from last time until it is read.
    const kept = keptChats(folder).get() ?? [];
    setSessions(kept);
    listedIds.current = new Set(kept.map((session) => session.id));
    firstCursor.current = null;
    olderRead.current += 1;
    setOlder([]);
    setReadingOlder(false);
    // The paused chats; a server older than the pause list has none to give, and the list reads on without them.
    const readPaused = async (): Promise<void> => {
      const listed = await client.port(SessionFileStore).listPaused({ folder });
      if (active) setPaused(new Set(listed.chats.map((chat) => chat.id)));
    };
    // The chats the app continues after their usage limit; a server older than that list has none to give.
    const readContinuing = async (): Promise<void> => {
      const listed = await client.port(SessionFileStore).listContinuing({ folder });
      if (active) setContinuing(new Set(listed.chats.map((chat) => chat.id)));
    };
    // The first messages of chats another page started: the rows show them as that page's do, until omp writes the
    // file (#2825). This page knows the ones it sent; a server older than the answer has none to give.
    const nameStarting = async (chats: readonly RunningSession[]): Promise<void> => {
      const unnamed = chats.map((chat) => chat.id).filter((id) => firstPromptOf(id) === undefined);
      if (unnamed.length === 0 || !namesKnown.current) return;
      try {
        const named = await client.port(ChatSessionPort).firstPrompts({ threadIds: unnamed });
        for (const { threadId, text } of named) noteFirstPrompt(threadId, text);
        // The same chats, drawn again with their names.
        if (active && named.length > 0) setStarting((current) => [...current]);
      } catch (failure) {
        if (failure instanceof AppFailure && failure.appError.code === "not_found")
          namesKnown.current = false;
      }
    };
    // The chats whose turn ended since the list was read: once it is read again (their reply is in their file then),
    // the copies this browser keeps of them are read again too, so opening one shows the reply without the link.
    const ended = new Set<ThreadId>();
    const read = async (): Promise<void> => {
      void readPaused().catch(() => undefined);
      void readContinuing().catch(() => undefined);
      const endedNow = new Set(ended);
      ended.clear();
      const listed = await client.port(SessionFileStore).listSessions({ folder, limit: LIMIT });
      if (!active) return;
      for (const session of listed.sessions)
        if (endedNow.has(session.id))
          void refreshKeptWindow(client, session.id, session.sessionFile);
      keptChats(folder).set(listed.sessions.map((session) => ({ ...session, subagents: [] })));
      setSessions(listed.sessions);
      firstCursor.current = listed.nextCursor;
      listedIds.current = new Set(listed.sessions.map((session) => session.id));
      // A window and its workspace show the name the list shows (#2829).
      noteSavedTitles(listed.sessions.map((session) => [session.id, titleOf(session)] as const));
      setStarting(listed.running ?? []);
      void nameStarting(listed.running ?? []);
      setRunning(
        new Set([
          ...listed.sessions
            .filter((session) => session.turn === "running")
            .map((session) => session.id),
          ...(listed.running ?? []).map((chat) => chat.id),
        ]),
      );
    };
    const soon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => void read().catch(() => undefined), SETTLE_MS);
    };
    void read().catch(() => undefined);
    reread.current = read;
    const stops = [
      // Back from an outage (a computer asleep, a phone in the background): events missed meanwhile may not all come
      // again (a page that had none yet, too many, a restarted server), so the list is read again once the link's
      // streams are back.
      client.onOutage(() => soon()),
      follow(client.subscribe(SessionFileStore, "changed"), (change) => {
        if (change.folder === folder) soon();
      }),
      follow(client.subscribe(SessionFileStore, "runningChanged"), (change) => {
        if (change.folder !== folder) return;
        setRunning((current) => {
          const next = new Set(current);
          if (change.busy) next.add(change.id);
          else next.delete(change.id);
          return next;
        });
        // A chat whose first reply starts has no file yet: its row shows now, named by its first message, instead of
        // after the list is read again (seconds in a folder of many chats). A chat kept ready has no id of its own yet.
        if (
          change.busy &&
          !listedIds.current.has(change.id) &&
          !change.id.startsWith("provisional-")
        ) {
          const chat = { id: change.id, folder };
          setStarting((current) =>
            current.some((each) => each.id === chat.id) ? current : [...current, chat],
          );
          void nameStarting([chat]);
        }
        if (!change.busy) ended.add(change.id);
        // A turn's start or end can come with a file omp has just written.
        soon();
      }),
      follow(client.subscribe(SessionFileStore, "pauseChanged"), (change) => {
        if (change.folder !== folder) return;
        setPaused((current) => {
          const next = new Set(current);
          if (change.pausedAt === null) next.delete(change.id);
          else next.add(change.id);
          return next;
        });
      }),
      follow(client.subscribe(SessionFileStore, "continueChanged"), (change) => {
        if (change.folder !== folder) return;
        setContinuing((current) => {
          const next = new Set(current);
          if (change.continuesAt === null) next.delete(change.id);
          else next.add(change.id);
          return next;
        });
      }),
    ];
    return () => {
      active = false;
      reread.current = async () => undefined;
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [client, folder]);

  const readPins = useCallback(async (): Promise<void> => {
    const listed = await client.port(SessionPinStore).list({});
    setPins({ ids: new Set(listed.pins.map((pin) => pin.sessionId)), revision: listed.revision });
  }, [client]);

  useEffect(() => {
    void readPins().catch(() => undefined);
    const stopPins = follow(client.subscribe(SessionPinStore, "changed"), () => {
      void readPins().catch(() => undefined);
    });
    // Back from an outage: pins changed meanwhile, as the list's chats.
    const stopOutage = client.onOutage(() => void readPins().catch(() => undefined));
    return () => {
      stopPins();
      stopOutage();
    };
  }, [client, readPins]);

  const setPinned = useCallback(
    async (id: ThreadId, pinned: boolean): Promise<void> => {
      const set = () =>
        client.port(SessionPinStore).set({
          sessionId: id,
          pinned,
          expectedRevision: pinsRef.current.revision,
        });
      let result: Awaited<ReturnType<typeof set>>;
      try {
        result = await set();
      } catch (error) {
        // Pinned elsewhere meanwhile (omp's terminal, another window): read the pins again and try once more.
        if (!(error instanceof AppFailure && error.appError.code === "conflict")) throw error;
        await readPins();
        result = await set();
      }
      setPins((current) => {
        const ids = new Set(current.ids);
        if (result.pinned) ids.add(id);
        else ids.delete(id);
        return { ids, revision: result.revision };
      });
    },
    [client, readPins],
  );

  const readOlder = useCallback((): void => {
    const read = ++olderRead.current;
    const first = firstCursor.current;
    if (first === null) {
      setOlder([]);
      return;
    }
    setReadingOlder(true);
    void (async () => {
      const found: SessionFile[] = [];
      let cursor: SessionListResult["nextCursor"] = first;
      try {
        while (cursor !== null) {
          const page = await client
            .port(SessionFileStore)
            .listSessions({ folder, cursor, limit: OLDER_PAGE });
          if (read !== olderRead.current) return;
          found.push(...page.sessions.map((session) => ({ ...session, subagents: [] })));
          // Each page as it comes: the first older matches show while the rest are read.
          setOlder([...found]);
          // An older chat opened from a search is named as the list names it: its window, workspace and the phone's
          // top bar showed "New chat" (live test, phone round 8).
          noteSavedTitles(page.sessions.map((session) => [session.id, titleOf(session)] as const));
          cursor = page.nextCursor;
        }
      } catch {
        // A page that failed ends the read: the chats found so far stay searchable.
      } finally {
        if (read === olderRead.current) setReadingOlder(false);
      }
    })();
  }, [client, folder]);

  const rename = useCallback(
    async (id: ThreadId, name: string): Promise<void> => {
      await client.port(ChatSessionPort).rename({ threadId: id, name });
      await reread.current();
      // An older chat (opened from a search) is named from the older pages: they are read again for the new name.
      if (!listedIds.current.has(id)) readOlder();
    },
    [client, readOlder],
  );

  const remove = useCallback(
    async (session: SessionFile): Promise<void> => {
      const wasOlder = !listedIds.current.has(session.id);
      // The chat's own folder is the one whose listing returns its file, so the server checks it there.
      await client
        .port(SessionFileStore)
        .deleteSession({ folder: session.cwd, sessionFile: session.sessionFile })
        .catch((failure: unknown) => {
          // Gone already: another device deleted it, or this page did and the link lost the answer.
          if (!(failure instanceof AppFailure && failure.appError.code === "not_found"))
            throw failure;
        });
      forgetWindow(session.id);
      await reread.current();
      if (wasOlder) readOlder();
    },
    [client, readOlder],
  );

  return {
    sessions,
    starting,
    running,
    paused,
    continuing,
    pinned: pins.ids,
    setPinned,
    rename,
    remove,
    older,
    readingOlder,
    readOlder,
  };
}
