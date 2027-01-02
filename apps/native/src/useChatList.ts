/**
 * The server's chats in the folder chosen on this phone (else its launch folder), kept current as the web app's list
 * keeps them (`apps/ui/src/sidebar/useChatList.ts`): read again a moment after a file or a turn changes, and after an
 * outage; pinned chats first. With the chats that run on the server from any folder (`A0.runningChats`): what each does
 * now (working, waiting for you, paused), and the ones running in other folders. A chat's menu acts through it: pin,
 * rename, stop running, add to the to-do list, delete. The folder is chosen as on the web (`apps/ui/src/folders/
 * useFolder.ts`): kept on the phone, and a kept folder the server can no longer open gives way to the launch folder.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  AppPort,
  ChatSessionPort,
  type FolderPath,
  HostMetadataPort,
  RunningChatsPort,
  type RunningSession,
  type SessionFile,
  SessionFileStore,
  SessionPinStore,
  type ThreadId,
  TodosPort,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { noteListed } from "../../ui/src/chat/chatsToMention";
import { readFirstPrompts } from "../../ui/src/chat/firstPrompts";
import { naming, noteHarnesses } from "../../ui/src/chat/harness";
import {
  ENDED_REFRESH_MS,
  GROWN_EVERY_MS,
  GrownChats,
  REFRESH_MS,
} from "../../ui/src/chat/keepCurrent";
import { homeOf } from "../../ui/src/folders/folder";
import { follow } from "../../ui/src/follow";
import { type GoOn, goOn } from "../../ui/src/goOn/goOn";
import { whenLinkQuiet } from "../../ui/src/linkQuiet";
import { pressedSet } from "../../ui/src/pressed";
import { keepSameList, keepSameSet } from "../../ui/src/same";
import { asItCan } from "../../ui/src/serverCan";
import { followRunning } from "../../ui/src/sidebar/followRunning";
import { heardMeanwhile } from "../../ui/src/sidebar/heardMeanwhile";
import { inOrder } from "../../ui/src/sidebar/inOrder";
import { chatsOf, endedFirst, firstPageArgs } from "../../ui/src/sidebar/listArgs";
import { type OlderChats, useOlderChats } from "../../ui/src/sidebar/olderChats";
import { withNames } from "../../ui/src/sidebar/title";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import {
  allowToAll,
  hasPersistentChats,
  type LastingChat,
  setPersistent,
  takeRequests,
  usePersistentChats,
  withOwnRows,
} from "../../ui/src/standing/persistentChats";
import { hasToAll } from "../../ui/src/standing/useToAll";
import { useGone, usePresses } from "../../ui/src/useAtPress";
import { chatCache } from "./chatCache";
import { GROWN_AT_REST_MS, LIST_LIMIT, phoneCopies, refreshChats } from "./chatRefresh";
import { type ChatRow, chatRows, keepRows, lastingRows } from "./chatRows";
import { serverOrigin } from "./connection";
import { keepFolder, keptFolder } from "./keptFolder";

/** How long a burst of file and turn changes is gathered before the list is read again. */
const SETTLE_MS = 250;
/** The first background refresh waits this long after launch, so it does not compete with the list's own first read. */
const FIRST_REFRESH_MS = 15_000;

export interface ChatList extends Omit<OlderChats, "older"> {
  /** The newest chats and the pinned ones, however old. */
  readonly rows: readonly ChatRow[];
  /** The folder's other chats, once a search read them (`readOlder`). */
  readonly older: readonly ChatRow[];
  /** Chats running in other folders than the list's. */
  readonly elsewhere: readonly ChatRow[];
  /** The persistent agents, of every folder, in the order they became one; they stand in none of the others. */
  readonly persistent: readonly ChatRow[];
  /** Whether the server can make a chat a persistent agent. */
  readonly canMove: boolean;
  /** Whether one of them can be allowed to message everyone. */
  readonly canToAll: boolean;
  /** Whether it has said which chats are: until then nothing says that there are none. */
  readonly persistentRead: boolean;
  /** False until the first read answered. */
  readonly loaded: boolean;
  readonly problem: string | null;
  readonly refresh: () => Promise<void>;
  /** The folder whose chats the list shows and where a new chat starts: the one chosen, else the server's launch
   * folder; null until the server says it (and nothing was chosen). */
  readonly folder: FolderPath | null;
  /** The home folder on the server's computer, for `~`; null until known. */
  readonly home: FolderPath | null;
  /** Why the folder chosen before is not the one shown; null otherwise. */
  readonly notice: string | null;
  readonly chooseFolder: (folder: FolderPath) => void;
  /** Chooses a folder by its path once the server has found it; rejects with why it could not. */
  readonly openFolder: (folder: FolderPath) => Promise<void>;
  /** The folders that have chats, the most recent first. */
  readonly folders: () => Promise<readonly FolderPath[]>;
  readonly setPinned: (id: ThreadId, pinned: boolean) => Promise<void>;
  /** To Agents, as a persistent agent, or back to Chats. */
  readonly move: (id: ThreadId, toAgents: boolean) => Promise<void>;
  readonly allowToAll: (id: ThreadId, may: boolean) => Promise<void>;
  /** Has the feature requests come to a persistent agent, or to none any more. */
  readonly takeRequests: (id: ThreadId, takes: boolean) => Promise<void>;
  /** Going on with one in another program. */
  readonly going: GoOn;
  readonly rename: (id: ThreadId, name: string) => Promise<void>;
  readonly remove: (row: ChatRow) => Promise<void>;
  /** Ends a running chat's omp; it stays in its folder's list, and opening it starts it again. */
  readonly stop: (id: ThreadId) => Promise<void>;
  readonly addTodo: (row: ChatRow) => Promise<void>;
}

export function useChatList(client: AppClient): ChatList {
  // The list as the server sent it last shows at once (over a slow link its answers take seconds to minutes), and its
  // answers replace it as they come.
  const cache = useMemo(() => {
    // A new client is a new connection, maybe to another server.
    void client;
    return chatCache(serverOrigin());
  }, [client]);
  const [launchFolder, setLaunchFolder] = useState<FolderPath | null>(
    () => cache.launch()?.folder ?? null,
  );
  const [chosen, setChosen] = useState<FolderPath | null>(() => keptFolder());
  const [home, setHome] = useState<FolderPath | null>(() => cache.launch()?.home ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const folder = chosen ?? launchFolder;
  const [sessions, setSessions] = useState<readonly SessionFile[]>(
    () => (folder === null ? null : cache.list(folder))?.sessions ?? [],
  );
  const [starting, setStarting] = useState<readonly RunningSession[]>(
    () => (folder === null ? null : cache.list(folder))?.running ?? [],
  );
  const [running, setRunning] = useState<ReadonlySet<ThreadId>>(new Set());
  // The chats the app continues after their usage limit; a server older than that list has none to give.
  const [continuing, setContinuing] = useState<ReadonlySet<ThreadId>>(new Set());
  // The pins' revision is "" until they are first read (the kept ones show meanwhile); a pin read first then.
  const [pins, setPins] = useState<{ ids: ReadonlySet<ThreadId>; revision: string }>(() => ({
    ids: new Set((folder === null ? null : cache.list(folder))?.pins ?? []),
    revision: "",
  }));
  const pinsNow = useRef(pins);
  pinsNow.current = pins;
  // A pin shows at the press; one press after another goes out: each names the revision the one before it made.
  const [presses, pressed] = usePresses<ThreadId, boolean>({ oneLane: true });
  const pinned = useMemo(() => pressedSet(pins.ids, pressed), [pins.ids, pressed]);
  // The chats running on the server, from every folder, with what each does (the web app's own list).
  const runningChats = useRunningChats(client);
  const [loaded, setLoaded] = useState(() => folder !== null && cache.list(folder) !== null);
  const [problem, setProblem] = useState<string | null>(null);
  const reread = useRef<() => Promise<void>>(async () => undefined);
  const past = useOlderChats(client, folder);
  const { readingOlder, readOlder, firstPage, drop } = past;
  /** The rows as they were drawn last. */
  const kept = useRef<Pick<ChatList, "rows" | "elsewhere" | "older" | "persistent">>({
    rows: [],
    elsewhere: [],
    older: [],
    persistent: [],
  });
  const lasting = usePersistentChats(client);
  const { read: persistentRead } = lasting;
  const canMove = hasPersistentChats(client);
  const canToAll = hasToAll(client);

  // The server's launch folder: asked again after a failure once the link is back (or after an outage), so a launch
  // during a blip does not leave the list empty until the app is killed.
  useEffect(() => {
    let active = true;
    let known = false;
    const ask = (): void => {
      client
        .port(AppPort)
        .serverInfo({})
        .then(
          (info) => {
            if (!active) return;
            known = true;
            setProblem(null);
            setLaunchFolder(info.launchFolder);
            const was = cache.launch();
            cache.keepLaunch({
              folder: info.launchFolder,
              home: was?.folder === info.launchFolder ? was.home : null,
            });
            client
              .port(HostMetadataPort)
              .read({ folder: info.launchFolder })
              .then((shown) => {
                const at = homeOf(info.launchFolder, shown.displayPath);
                cache.keepLaunch({ folder: info.launchFolder, home: at });
                if (active) setHome(at);
              })
              .catch(() => undefined);
          },
          (error: unknown) =>
            active && setProblem(error instanceof Error ? error.message : String(error)),
        );
    };
    ask();
    const stops = [
      client.onConnectionState((event) => {
        if (event.state === "open" && !known) ask();
      }),
      client.onOutage(() => {
        if (!known) ask();
      }),
    ];
    return () => {
      active = false;
      for (const stop of stops) stop();
    };
  }, [client, cache]);

  // A folder chosen before that the server can no longer open (moved, deleted) gives way to the launch folder. Only the
  // server's answer counts: a link down at launch keeps the choice.
  useEffect(() => {
    if (chosen === null) return;
    let active = true;
    client
      .port(HostMetadataPort)
      .read({ folder: chosen })
      .catch((failure: unknown) => {
        if (!active || !(failure instanceof AppFailure)) return;
        keepFolder(null);
        setChosen(null);
        setNotice(
          `Could not open the last selected folder, ${chosen}. Using the server's folder instead.`,
        );
      });
    return () => {
      active = false;
    };
  }, [client, chosen]);

  /** The chats the server said were deleted. */
  const [deleted, setDeleted] = useState<ReadonlySet<ThreadId>>(() => new Set());
  const [beginsPins] = useState(inOrder);
  const readPins = useCallback(async (): Promise<void> => {
    const isNewest = beginsPins();
    const listed = await client.port(SessionPinStore).list({});
    if (!isNewest()) return;
    const next = {
      ids: new Set(listed.pins.map((pin) => pin.sessionId)),
      revision: listed.revision,
    };
    // At once, for a pin that waits on this read (the state reaches the ref only on the next render).
    pinsNow.current = next;
    setPins((was) =>
      was.revision === next.revision && keepSameSet(was.ids, next.ids) === was.ids ? was : next,
    );
  }, [client, beginsPins]);

  // The folder shown keeps a new chat ready on the server, so New chat's first message does not wait for its omp, as
  // the web's page asks; an older server refuses, and the list goes on.
  useEffect(() => {
    if (folder === null) return;
    client
      .port(ChatSessionPort)
      .prepareNew({ folderPath: folder })
      .catch(() => undefined);
  }, [client, folder]);

  useEffect(() => {
    if (folder === null) return;
    // Another folder's list starts with its own chats as kept (else empty), never with the last folder's chats.
    const kept = cache.list(folder);
    noteHarnesses([...(kept?.sessions ?? []), ...(kept?.running ?? [])]);
    setSessions(kept?.sessions ?? []);
    noteListed(kept?.sessions ?? []);
    setStarting(kept?.running ?? []);
    setLoaded(kept !== null);
    if (kept !== null)
      setPins((current) =>
        current.revision === "" ? { ids: new Set(kept.pins), revision: "" } : current,
      );
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begins = inOrder();
    const turns = heardMeanwhile();
    const read = async (): Promise<void> => {
      const isNewest = begins();
      const since = turns.asks();
      void client
        .port(SessionFileStore)
        .listContinuing({ folder })
        .then(
          (listed) =>
            active &&
            setContinuing((was) => keepSameSet(was, new Set(listed.chats.map((chat) => chat.id)))),
          () => undefined,
        );
      const words = () => firstPageArgs(client);
      const asked = JSON.stringify(words());
      const [listed] = await Promise.all([
        asItCan(words, (args) =>
          client.port(SessionFileStore).listSessions({ folder, limit: LIST_LIMIT, ...args }),
        ),
        readPins(),
      ]);
      if (!isNewest()) return;
      const chats = chatsOf(listed);
      noteHarnesses([...chats, ...(listed.running ?? [])]);
      cache.keepList(folder, {
        sessions: chats,
        running: listed.running ?? [],
        pins: [...pinsNow.current.ids],
      });
      if (!active) return;
      // Asked before the server had said what it can do (a first start): once more, for the pinned ones, and for those of
      // other programs than omp.
      if (asked !== JSON.stringify(words())) soon();
      firstPage(listed);
      // What a read brought again is no news: nothing is drawn for it.
      setSessions((was) => keepSameList(was, chats));
      noteListed(chats);
      setStarting((was) => keepSameList(was, listed.running ?? []));
      // Chats another device just started show their first message until omp writes their file, as the web's rows do.
      void readFirstPrompts(
        client,
        (listed.running ?? []).map((chat) => chat.id),
      ).then((named) => {
        if (active && named) setStarting((current) => [...current]);
      });
      setRunning((was) =>
        keepSameSet(
          was,
          since.now([
            ...chats.filter((each) => each.turn === "running").map((each) => each.id),
            ...(listed.running ?? []).map((chat) => chat.id),
          ]),
        ),
      );
      setLoaded(true);
      setProblem(null);
    };
    const readNow = (): Promise<void> =>
      read().catch((error: unknown) => {
        if (active) setProblem(error instanceof Error ? error.message : String(error));
      });
    const soon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => void readNow(), SETTLE_MS);
    };
    void readNow();
    reread.current = readNow;
    const stops = [
      client.onOutage(() => soon()),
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
          if (current.has(change.id) === change.busy) return current;
          const next = new Set(current);
          if (change.busy) next.add(change.id);
          else next.delete(change.id);
          return next;
        });
        soon();
      }),
      follow(client.subscribe(SessionPinStore, "changed"), () => soon()),
    ];
    return () => {
      active = false;
      reread.current = async () => undefined;
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [client, cache, folder, readPins, firstPage]);

  // The kept chats refreshed in the background: 15 s after launch, every 5 minutes, when the app comes back to the front
  // (at most once a minute, after what is on screen), and soon after a chat's turn ends (its reply is in its file then:
  // a chat opened next shows it at once, without waiting on the link). One refresh at a time; one asked for while
  // another runs follows it. Also while the app goes on behind others (`stayConnected.ts`): it is current on the return.
  useEffect(() => {
    if (folder === null) return;
    let running = false;
    let again = false;
    let last = 0;
    const run = (): void => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      last = Date.now();
      refreshChats(client, cache, folder)
        .catch(() => undefined)
        .finally(() => {
          running = false;
          if (again) {
            again = false;
            run();
          }
        });
    };
    const first = setTimeout(run, FIRST_REFRESH_MS);
    const every = setInterval(run, REFRESH_MS);
    let stopBack: (() => void) | undefined;
    const back = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      stopBack?.();
      stopBack = whenLinkQuiet(client, () => {
        if (Date.now() - last > 60_000) run();
      });
    });
    let ended: ReturnType<typeof setTimeout> | undefined;
    const stopEnded = followRunning(client, (change) => {
      if (change.folder !== folder || change.busy) return;
      clearTimeout(ended);
      ended = setTimeout(run, ENDED_REFRESH_MS);
    });
    return () => {
      clearTimeout(first);
      clearTimeout(ended);
      clearInterval(every);
      back.remove();
      stopBack?.();
      stopEnded();
    };
  }, [client, cache, folder]);

  // The chats that grow meanwhile, in any folder (the running ones' new steps), every few seconds in one read: a switch
  // to one shows where it is now, not where it was.
  useEffect(() => {
    const grown = new GrownChats(client, phoneCopies(client, cache));
    const every = setInterval(() => {
      if (AppState.currentState !== "active" && Date.now() - grown.readAt < GROWN_AT_REST_MS)
        return;
      grown.read();
    }, GROWN_EVERY_MS);
    const back = AppState.addEventListener("change", (state) => {
      if (state === "active") grown.read();
    });
    const stopChanged = follow(client.subscribe(SessionFileStore, "changed"), (change) => {
      if (change.kind === "removed") grown.remove(change.id);
      else grown.add(change);
    });
    return () => {
      clearInterval(every);
      back.remove();
      stopChanged();
    };
  }, [client, cache]);

  const setPinned = useCallback(
    (id: ThreadId, pinned: boolean): Promise<void> =>
      presses.press(id, pinned, async () => {
        if (pinsNow.current.revision === "") await readPins();
        const set = () =>
          client
            .port(SessionPinStore)
            .set({ sessionId: id, pinned, expectedRevision: pinsNow.current.revision });
        let result: Awaited<ReturnType<typeof set>>;
        try {
          result = await set();
        } catch (error) {
          // Pinned elsewhere meanwhile (omp's terminal, another device): read the pins again and try once more.
          if (!(error instanceof AppFailure && error.appError.code === "conflict")) throw error;
          await readPins();
          result = await set();
        }
        // The answer of a read asked for before this one is from before it.
        beginsPins()();
        const ids = new Set(pinsNow.current.ids);
        if (result.pinned) ids.add(id);
        else ids.delete(id);
        // At once, as in `readPins`: the next press waits on this one.
        pinsNow.current = { ids, revision: result.revision };
        setPins(pinsNow.current);
      }),
    [client, readPins, presses, beginsPins],
  );

  const move = useCallback(
    async (id: ThreadId, toAgents: boolean): Promise<void> => {
      await setPersistent(client, id, toAgents);
    },
    [client],
  );
  const allow = useCallback(
    async (id: ThreadId, may: boolean): Promise<void> => {
      await allowToAll(client, id, may);
    },
    [client],
  );
  const take = useCallback(
    async (id: ThreadId, takes: boolean): Promise<void> => {
      await takeRequests(client, id, takes);
    },
    [client],
  );

  // A chat deleted is out of the list from the press on.
  const { gone: goneHere, away } = useGone<ThreadId>();
  const gone = useMemo(
    () => (deleted.size === 0 ? goneHere : new Set([...goneHere, ...deleted])),
    [goneHere, deleted],
  );
  const goneNow = useRef(gone);
  goneNow.current = gone;
  // One renamed has its new name from the press on.
  const [names, named] = usePresses<ThreadId, string>();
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
        if (kept.current.older.some((row) => row.id === id)) readOlder();
      }),
    [client, readOlder, names],
  );
  const remove = useCallback(
    async (row: ChatRow): Promise<void> => {
      const { file } = row;
      if (file === null)
        throw new Error("This chat has no file yet because its first reply is still running.");
      await away(row.id, async () => {
        await client
          .port(SessionFileStore)
          .deleteSession({ folder: file.folder, sessionFile: file.sessionFile })
          .catch((failure: unknown) => {
            // Gone already: another device deleted it, or this page did and the link lost the answer.
            if (!(failure instanceof AppFailure && failure.appError.code === "not_found"))
              throw failure;
          });
        cache.forget(row.id);
        drop(row.id);
        await reread.current();
      });
    },
    [client, cache, drop, away],
  );

  const stop = useCallback(
    async (id: ThreadId): Promise<void> => {
      await client.port(RunningChatsPort).stop({ threadId: id });
    },
    [client],
  );

  const addTodo = useCallback(
    async (row: ChatRow): Promise<void> => {
      await client.port(TodosPort).add({
        title: row.title,
        chat: { threadId: row.id, folder: row.elsewhere ?? folder, title: row.title },
      });
    },
    [client, folder],
  );

  const refresh = useCallback(() => reread.current(), []);
  const chooseFolder = useCallback((next: FolderPath): void => {
    keepFolder(next);
    setNotice(null);
    setChosen(next);
  }, []);
  const openFolder = useCallback(
    async (next: FolderPath): Promise<void> => {
      await client.port(HostMetadataPort).read({ folder: next });
      chooseFolder(next);
    },
    [client, chooseFolder],
  );
  const folders = useCallback(
    () =>
      client
        .port(SessionFileStore)
        .listFolders({ limit: LIST_LIMIT, ...naming(client) })
        .then((result) => result.folders),
    [client],
  );

  const { rows, elsewhere, older, persistent } = useMemo(() => {
    const now = { folder, running, pinned, runningChats, continuing, persistent: lasting.ids };
    const left = withNames(
      sessions.filter((session) => !gone.has(session.id)),
      named,
    );
    const begins = starting.filter((chat) => !gone.has(chat.id));
    const made = chatRows({ ...now, sessions: left, starting: begins });
    const listed = new Set(sessions.map((session) => session.id));
    const rest = past.older.filter((session) => !listed.has(session.id) && !gone.has(session.id));
    kept.current = {
      rows: keepRows(kept.current.rows, made.rows),
      elsewhere: keepRows(kept.current.elsewhere, made.elsewhere),
      older: keepRows(
        kept.current.older,
        chatRows({ ...now, sessions: withNames(rest, named), starting: [] }).rows,
      ),
      persistent: keepRows(
        kept.current.persistent,
        lastingRows(
          withOwnRows(lasting.chats, [...sessions, ...past.older]).flatMap(
            (each): LastingChat[] => {
              if (gone.has(each.chat)) return [];
              return each.session === null
                ? [each]
                : withNames([each.session], named).map((session) => ({ ...each, session }));
            },
          ),
          now,
        ),
      ),
    };
    return kept.current;
  }, [
    folder,
    sessions,
    past.older,
    gone,
    named,
    starting,
    running,
    pinned,
    runningChats,
    continuing,
    lasting,
  ]);
  // One object for as long as nothing in it changes: the list is drawn again for another.
  return useMemo(
    () => ({
      rows,
      elsewhere,
      older,
      persistent,
      canMove,
      canToAll,
      persistentRead,
      readingOlder,
      readOlder,
      loaded,
      problem,
      refresh,
      folder,
      home,
      notice,
      chooseFolder,
      openFolder,
      folders,
      setPinned,
      move,
      allowToAll: allow,
      takeRequests: take,
      going: goOn(client),
      rename,
      remove,
      stop,
      addTodo,
    }),
    [
      rows,
      elsewhere,
      older,
      persistent,
      canMove,
      canToAll,
      persistentRead,
      readingOlder,
      readOlder,
      loaded,
      problem,
      refresh,
      folder,
      home,
      notice,
      chooseFolder,
      openFolder,
      folders,
      setPinned,
      move,
      allow,
      take,
      client,
      rename,
      remove,
      stop,
      addTodo,
    ],
  );
}
