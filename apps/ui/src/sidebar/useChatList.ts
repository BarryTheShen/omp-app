import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  ChatSessionPort,
  type FolderPath,
  type RunningSession,
  SessionFile,
  SessionFileStore,
  SessionPinStore,
  ThreadId,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { noteListed } from "../chat/chatsToMention";
import { readFirstPrompts } from "../chat/firstPrompts";
import { noteHarnesses } from "../chat/harness";
import { noteSavedTitles } from "../chat/savedTitles";
import { forgetWindow } from "../chat/windowCache";
import { afterOutage, follow } from "../follow";
import { FOLDERS_KEPT, lastSeen, lastSeenOf } from "../lastSeen";
import { pressedSet } from "../pressed";
import { keepSameList, keepSameSet } from "../same";
import { asItCan } from "../serverCan";
import { useGone, usePresses } from "../useAtPress";
import { followRunning } from "./followRunning";
import { heardMeanwhile } from "./heardMeanwhile";
import { inOrder } from "./inOrder";
import { chatsOf, endedFirst, firstPageArgs } from "./listArgs";
import { type OlderChats, useOlderChats } from "./olderChats";
import { titleOf, withNames } from "./title";
import { useCopiesCurrent } from "./useCopiesCurrent";

/** How long a burst of file and turn changes is gathered before the list is read again. */
const SETTLE_MS = 250;
const LIMIT = 50;

/**
 * A folder's chats as the list showed them last, also after a reload, so the list is there at once while it is read
 * again. The copy kept leaves out each chat's subagents (the list does not show them, and they can be many).
 */
const keptChats = lastSeenOf<readonly SessionFile[]>("chats", FOLDERS_KEPT, (stored) => {
  if (!Array.isArray(stored)) return undefined;
  const sessions: SessionFile[] = [];
  for (const each of stored) {
    const parsed = SessionFile.safeParse(each);
    if (!parsed.success) return undefined;
    sessions.push(parsed.data);
  }
  noteHarnesses(sessions);
  return sessions;
});

/**
 * The pinned chats of every folder, as omp has them in one list: without them a page opened again had them under Chats
 * until they were read.
 */
const keptPins = lastSeen<readonly ThreadId[]>("pins", (stored) =>
  Array.isArray(stored) && stored.every((id) => ThreadId.safeParse(id).success)
    ? (stored as readonly ThreadId[])
    : undefined,
);

/** The launch folder's chats, kept current: which run a turn now, and which are pinned (omp's pins). */
export interface ChatList extends OlderChats {
  /** The newest chats, then the pinned ones older than those. */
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
  /**
   * Renames a chat, open or not: the list shows the new name at once, then the title omp saved (it trims and cleans what
   * was typed).
   */
  readonly rename: (id: ThreadId, name: string) => Promise<void>;
  /** The chats whose new name is not saved yet. */
  readonly naming: ReadonlySet<ThreadId>;
  /** The chats deleted here or elsewhere, which an answer from before may still have. */
  readonly gone: ReadonlySet<ThreadId>;
  /** Chats as what was pressed here makes them: one just named has its new name, one just deleted is gone. */
  readonly asPressed: (sessions: readonly SessionFile[]) => readonly SessionFile[];
  /**
   * Deletes a chat and its files. The server refuses a chat whose turn runs or that another tab holds, with its own
   * sentence; this tab's own panes do not count, so a chat may be deleted while one of them shows it.
   */
  readonly remove: (session: SessionFile) => Promise<void>;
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
  }>(() => ({ ids: new Set(keptPins.get()), revision: null }));
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  // One press after another: each names the revision the one before it made.
  const [presses, pressed] = usePresses<ThreadId, boolean>({ oneLane: true });
  const pinned = useMemo(() => pressedSet(pins.ids, pressed), [pins.ids, pressed]);
  /** The chats the server said were deleted. */
  const [deleted, setDeleted] = useState<ReadonlySet<ThreadId>>(() => new Set());
  /** Reads the list again now; a no-op once the folder's list is gone. */
  const reread = useRef<() => Promise<void>>(async () => undefined);
  /** The chats the list read last has files for: a chat starting that is not among them has its row added at once. */
  const listedIds = useRef<ReadonlySet<string>>(new Set());
  /** The list's newest chats as the server said them last, for what keeps their copies current. */
  const listedNow = useRef<readonly SessionFile[]>([]);
  const { older, readingOlder, readOlder, firstPage, drop } = useOlderChats(client, folder);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Another folder: its list from last time until it is read.
    const kept = keptChats(folder).get() ?? [];
    setSessions(kept);
    noteListed(kept);
    listedIds.current = new Set(kept.map((session) => session.id));
    listedNow.current = [];
    const turns = heardMeanwhile();
    const pauses = heardMeanwhile();
    const continues = heardMeanwhile();
    const [beginsPaused, beginsContinuing] = [inOrder(), inOrder()];
    // The paused chats; a server older than the pause list has none to give, and the list reads on without them.
    const readPaused = async (): Promise<void> => {
      const isNewest = beginsPaused();
      const asked = pauses.asks();
      const listed = await client.port(SessionFileStore).listPaused({ folder });
      if (!active || !isNewest()) return;
      const ids = asked.now(listed.chats.map((chat) => chat.id));
      setPaused((current) => keepSameSet(current, ids));
    };
    // The chats the app continues after their usage limit; a server older than that list has none to give.
    const readContinuing = async (): Promise<void> => {
      const isNewest = beginsContinuing();
      const asked = continues.asks();
      const listed = await client.port(SessionFileStore).listContinuing({ folder });
      if (!active || !isNewest()) return;
      const ids = asked.now(listed.chats.map((chat) => chat.id));
      setContinuing((current) => keepSameSet(current, ids));
    };
    // The first messages of chats another page started: the rows show them as that page's do, until omp writes the
    // file (#2825).
    const nameStarting = async (chats: readonly RunningSession[]): Promise<void> => {
      const named = await readFirstPrompts(
        client,
        chats.map((chat) => chat.id),
      );
      // The same chats, drawn again with their names.
      if (active && named) setStarting((current) => [...current]);
    };
    const begins = inOrder();
    const read = async (): Promise<void> => {
      const isNewest = begins();
      void readPaused().catch(() => undefined);
      void readContinuing().catch(() => undefined);
      const words = () => firstPageArgs(client);
      const asked = JSON.stringify(words());
      const since = turns.asks();
      const listed = await asItCan(words, (args) =>
        client.port(SessionFileStore).listSessions({ folder, limit: LIMIT, ...args }),
      );
      if (!active || !isNewest()) return;
      // Asked before the server had said what it can do (a first visit): once more, for the pinned ones.
      if (asked !== JSON.stringify(words())) soon();
      listedNow.current = listed.sessions;
      const rows = chatsOf(listed).map((session) => ({ ...session, subagents: [] }));
      noteHarnesses([...rows, ...(listed.running ?? [])]);
      keptChats(folder).set(rows);
      noteListed(rows);
      setSessions((current) => keepSameList(current, rows));
      firstPage(listed);
      listedIds.current = new Set(rows.map((session) => session.id));
      // Wherever a chat is named it has the name the list shows (#2829).
      noteSavedTitles(rows.map((session) => [session.id, titleOf(session)] as const));
      const fileless = listed.running ?? [];
      setStarting((current) => {
        const known = new Set(fileless.map((chat) => chat.id));
        // One that began or ended its first reply meanwhile keeps its row until a list has it.
        const heard = current.filter((chat) => !known.has(chat.id) && since.hasHeard(chat.id));
        return keepSameList(current, [...fileless, ...heard]);
      });
      void nameStarting(fileless);
      const busy = since.now([
        ...rows.filter((session) => session.turn === "running").map((session) => session.id),
        ...fileless.map((chat) => chat.id),
      ]);
      setRunning((current) => keepSameSet(current, busy));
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
      afterOutage(client, soon),
      follow(client.subscribe(SessionFileStore, "changed"), (change) => {
        // One deleted elsewhere goes at once: a persistent agent stood under Chats until the list was read again, or as a
        // "New chat" until the agents were.
        setDeleted((current) => {
          if (current.has(change.id) === (change.kind === "removed")) return current;
          const next = new Set(current);
          if (change.kind === "removed") next.add(change.id);
          else next.delete(change.id);
          return next;
        });
        if (change.folder === folder) soon();
      }),
      followRunning(client, (change) => {
        if (change.folder !== folder) return;
        turns.hears(change.id, change.busy);
        if (!change.busy) setSessions((current) => endedFirst(current, change.id));
        setRunning((current) => {
          const next = new Set(current);
          if (change.busy) next.add(change.id);
          else next.delete(change.id);
          return keepSameSet(current, next);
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
        // A turn's start or end can come with a file omp has just written.
        soon();
      }),
      follow(client.subscribe(SessionFileStore, "pauseChanged"), (change) => {
        if (change.folder !== folder) return;
        pauses.hears(change.id, change.pausedAt !== null);
        setPaused((current) => {
          const next = new Set(current);
          if (change.pausedAt === null) next.delete(change.id);
          else next.add(change.id);
          return keepSameSet(current, next);
        });
      }),
      follow(client.subscribe(SessionFileStore, "continueChanged"), (change) => {
        if (change.folder !== folder) return;
        continues.hears(change.id, change.continuesAt !== null);
        setContinuing((current) => {
          const next = new Set(current);
          if (change.continuesAt === null) next.delete(change.id);
          else next.add(change.id);
          return keepSameSet(current, next);
        });
      }),
      // An older chat comes into the list as it is pinned, and leaves it as it is not.
      follow(client.subscribe(SessionPinStore, "changed"), () => soon()),
    ];
    return () => {
      active = false;
      reread.current = async () => undefined;
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [client, folder, firstPage]);

  useCopiesCurrent(client, folder, () => ({
    sessions: listedNow.current,
    pins: pinsRef.current.ids,
  }));

  const [beginsPins] = useState(inOrder);
  const readPins = useCallback(async (): Promise<void> => {
    const isNewest = beginsPins();
    const listed = await client.port(SessionPinStore).list({});
    if (!isNewest()) return;
    const next = {
      ids: new Set(listed.pins.map((pin) => pin.sessionId)),
      revision: listed.revision,
    };
    // At once, for a press that waits on this read (the state reaches the ref only on the next render): a second try was
    // made on the pins of before, and refused like the first.
    pinsRef.current = next;
    keptPins.set([...next.ids]);
    setPins((current) =>
      current.revision === next.revision && keepSameSet(current.ids, next.ids) === current.ids
        ? current
        : next,
    );
  }, [client, beginsPins]);

  useEffect(() => {
    void readPins().catch(() => undefined);
    const stopPins = follow(client.subscribe(SessionPinStore, "changed"), () => {
      void readPins().catch(() => undefined);
    });
    // Back from an outage: pins changed meanwhile, as the list's chats.
    const stopOutage = afterOutage(client, () => void readPins().catch(() => undefined));
    return () => {
      stopPins();
      stopOutage();
    };
  }, [client, readPins]);

  const setPinned = useCallback(
    (id: ThreadId, pinned: boolean): Promise<void> =>
      presses.press(id, pinned, async () => {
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
        // The answer of a read asked for before this one is from before it.
        beginsPins()();
        const ids = new Set(pinsRef.current.ids);
        if (result.pinned) ids.add(id);
        else ids.delete(id);
        // At once, for a press that waits on this one (the state reaches the ref only on the next render).
        pinsRef.current = { ids, revision: result.revision };
        keptPins.set([...ids]);
        setPins(pinsRef.current);
      }),
    [client, readPins, presses, beginsPins],
  );

  // A chat deleted is out of the list from the press on.
  const { gone: goneHere, away } = useGone<ThreadId>();
  const gone = useMemo(
    () => (deleted.size === 0 ? goneHere : new Set([...goneHere, ...deleted])),
    [goneHere, deleted],
  );
  const goneNow = useRef(gone);
  goneNow.current = gone;
  const [names, named] = usePresses<ThreadId, string>();
  const naming = useMemo(() => new Set(named.map(({ on }) => on)), [named]);
  const rename = useCallback(
    (id: ThreadId, name: string): Promise<void> =>
      names.press(id, name, async () => {
        await client
          .port(ChatSessionPort)
          .rename({ threadId: id, name })
          .catch((failure: unknown) => {
            // Deleted meanwhile, which ends the omp that was saving it.
            if (!goneNow.current.has(id)) throw failure;
          });
        await reread.current();
        // An older chat (opened from a search) is named from the older pages: they are read again for the new name.
        if (!listedIds.current.has(id)) readOlder();
      }),
    [client, readOlder, names],
  );
  const remove = useCallback(
    (session: SessionFile): Promise<void> =>
      away(session.id, async () => {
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
        drop(session.id);
        await reread.current();
      }),
    [client, drop, away],
  );
  const asPressed = useCallback(
    (chats: readonly SessionFile[]) =>
      withNames(gone.size === 0 ? chats : chats.filter(({ id }) => !gone.has(id)), named),
    [gone, named],
  );
  const left = useMemo(() => asPressed(sessions), [asPressed, sessions]);
  const begins = useMemo(
    () => (gone.size === 0 ? starting : starting.filter(({ id }) => !gone.has(id))),
    [gone, starting],
  );
  const olderLeft = useMemo(() => asPressed(older), [asPressed, older]);

  return {
    sessions: left,
    starting: begins,
    running,
    paused,
    continuing,
    pinned,
    setPinned,
    rename,
    naming,
    gone,
    asPressed,
    remove,
    older: olderLeft,
    readingOlder,
    readOlder,
  };
}
