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
  type RunningChat,
  RunningChatsPort,
  type RunningSession,
  type SessionFile,
  SessionFileStore,
  SessionPinStore,
  type ThreadId,
  TodosPort,
} from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { homeOf } from "../../ui/src/folders/folder";
import { follow } from "../../ui/src/follow";
import { type ChatRow, chatRows } from "./chatRows";
import { keepFolder, keptFolder } from "./keptFolder";

/** How long a burst of file and turn changes is gathered before the list is read again. */
const SETTLE_MS = 250;
export const LIST_LIMIT = 50;

export interface ChatList {
  readonly rows: readonly ChatRow[];
  /** Chats running in other folders than the list's. */
  readonly elsewhere: readonly ChatRow[];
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
  readonly rename: (id: ThreadId, name: string) => Promise<void>;
  readonly remove: (row: ChatRow) => Promise<void>;
  /** Ends a running chat's omp; it stays in its folder's list, and opening it starts it again. */
  readonly stop: (id: ThreadId) => Promise<void>;
  readonly addTodo: (row: ChatRow) => Promise<void>;
}

export function useChatList(client: AppClient): ChatList {
  const [launchFolder, setLaunchFolder] = useState<FolderPath | null>(null);
  const [chosen, setChosen] = useState<FolderPath | null>(() => keptFolder());
  const [home, setHome] = useState<FolderPath | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const folder = chosen ?? launchFolder;
  const [sessions, setSessions] = useState<readonly SessionFile[]>([]);
  const [starting, setStarting] = useState<readonly RunningSession[]>([]);
  const [running, setRunning] = useState<ReadonlySet<ThreadId>>(new Set());
  // The pins' revision is "" until they are first read; a pin read first then.
  const [pins, setPins] = useState<{ ids: ReadonlySet<ThreadId>; revision: string }>({
    ids: new Set(),
    revision: "",
  });
  const pinsNow = useRef(pins);
  pinsNow.current = pins;
  const [runningChats, setRunningChats] = useState<readonly RunningChat[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const reread = useRef<() => Promise<void>>(async () => undefined);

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
            client
              .port(HostMetadataPort)
              .read({ folder: info.launchFolder })
              .then((shown) => active && setHome(homeOf(info.launchFolder, shown.displayPath)))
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
  }, [client]);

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
          `The folder chosen before, ${chosen}, could not be opened. This is the server's folder.`,
        );
      });
    return () => {
      active = false;
    };
  }, [client, chosen]);

  // The chats running on the server, from every folder, with what each does.
  useEffect(() => {
    let active = true;
    const read = () =>
      client
        .port(RunningChatsPort)
        .list({})
        .then((list) => active && setRunningChats(list.chats))
        .catch(() => undefined);
    void read();
    const stops = [
      client.onOutage(() => void read()),
      follow(client.subscribe(RunningChatsPort, "changed"), () => void read()),
    ];
    return () => {
      active = false;
      for (const stop of stops) stop();
    };
  }, [client]);

  const readPins = useCallback(async (): Promise<void> => {
    const listed = await client.port(SessionPinStore).list({});
    const next = {
      ids: new Set(listed.pins.map((pin) => pin.sessionId)),
      revision: listed.revision,
    };
    // At once, for a pin that waits on this read (the state reaches the ref only on the next render).
    pinsNow.current = next;
    setPins(next);
  }, [client]);

  useEffect(() => {
    if (folder === null) return;
    // Another folder's list starts empty, never with the last folder's chats.
    setSessions([]);
    setStarting([]);
    setLoaded(false);
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      const [listed] = await Promise.all([
        client.port(SessionFileStore).listSessions({ folder, limit: LIST_LIMIT }),
        readPins(),
      ]);
      if (!active) return;
      setSessions(listed.sessions);
      setStarting(listed.running ?? []);
      setRunning(
        new Set([
          ...listed.sessions.filter((each) => each.turn === "running").map((each) => each.id),
          ...(listed.running ?? []).map((chat) => chat.id),
        ]),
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
  }, [client, folder, readPins]);

  const setPinned = useCallback(
    async (id: ThreadId, pinned: boolean): Promise<void> => {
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
      setPins((current) => {
        const ids = new Set(current.ids);
        if (result.pinned) ids.add(id);
        else ids.delete(id);
        return { ids, revision: result.revision };
      });
    },
    [client, readPins],
  );

  const rename = useCallback(
    async (id: ThreadId, name: string): Promise<void> => {
      await client.port(ChatSessionPort).rename({ threadId: id, name });
      await reread.current();
    },
    [client],
  );

  const remove = useCallback(
    async (row: ChatRow): Promise<void> => {
      if (row.file === null)
        throw new Error("This chat has no file yet: its first reply still runs.");
      await client
        .port(SessionFileStore)
        .deleteSession({ folder: row.file.folder, sessionFile: row.file.sessionFile });
      await reread.current();
    },
    [client],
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

  const { rows, elsewhere } = chatRows({
    folder,
    sessions,
    starting,
    running,
    pinned: pins.ids,
    runningChats,
  });
  return {
    rows,
    elsewhere,
    loaded,
    problem,
    refresh: () => reread.current(),
    folder,
    home,
    notice,
    chooseFolder: (next) => {
      keepFolder(next);
      setNotice(null);
      setChosen(next);
    },
    openFolder: async (next) => {
      await client.port(HostMetadataPort).read({ folder: next });
      keepFolder(next);
      setNotice(null);
      setChosen(next);
    },
    folders: () =>
      client
        .port(SessionFileStore)
        .listFolders({ limit: LIST_LIMIT })
        .then((result) => result.folders),
    setPinned,
    rename,
    remove,
    stop,
    addTodo,
  };
}
