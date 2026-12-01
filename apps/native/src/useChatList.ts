/**
 * The server's chats in its launch folder, kept current as the web app's list keeps them (`apps/ui/src/sidebar/
 * useChatList.ts`): read again a moment after a file or a turn changes, and after an outage; pinned chats first. With
 * the chats that run on the server from any folder (`A0.runningChats`): what each does now (working, waiting for you,
 * paused), and the ones running in other folders. A chat's menu acts through it: pin, rename, stop running, add to the
 * to-do list, delete.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  AppPort,
  ChatSessionPort,
  type FolderPath,
  type RunningChat,
  RunningChatsPort,
  type RunningSession,
  type SessionFile,
  type SessionFilePath,
  SessionFileStore,
  SessionPinStore,
  type ThreadId,
  TodosPort,
} from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { follow } from "../../ui/src/follow";

/** How long a burst of file and turn changes is gathered before the list is read again. */
const SETTLE_MS = 250;
export const LIST_LIMIT = 50;

/** What a chat does now, for its mark: omp waits for your answer, it is paused, or a turn runs. */
export type ChatMark = "waiting" | "paused" | "running" | null;

/** One row of the list: a chat with a file, or one whose first reply runs (omp writes its file after that reply). */
export interface ChatRow {
  readonly id: ThreadId;
  readonly title: string;
  readonly updatedAt: string | null;
  readonly running: boolean;
  readonly pinned: boolean;
  readonly mark: ChatMark;
  /** Its folder, when another than the list's (a chat running elsewhere). */
  readonly elsewhere: FolderPath | null;
  /** Its file, for Delete; null before omp wrote it. */
  readonly file: { readonly folder: FolderPath; readonly sessionFile: SessionFilePath } | null;
}

export interface ChatList {
  readonly rows: readonly ChatRow[];
  /** Chats running in other folders than the list's. */
  readonly elsewhere: readonly ChatRow[];
  /** False until the first read answered. */
  readonly loaded: boolean;
  readonly problem: string | null;
  readonly refresh: () => Promise<void>;
  /** The server's launch folder, where the list's chats are and a new chat starts; null until the server says it. */
  readonly folder: FolderPath | null;
  readonly setPinned: (id: ThreadId, pinned: boolean) => Promise<void>;
  readonly rename: (id: ThreadId, name: string) => Promise<void>;
  readonly remove: (row: ChatRow) => Promise<void>;
  /** Ends a running chat's omp; it stays in its folder's list, and opening it starts it again. */
  readonly stop: (id: ThreadId) => Promise<void>;
  readonly addTodo: (row: ChatRow) => Promise<void>;
}

/** A chat's name as the web list shows it: the name it was given, else its first message. */
export const titleOf = (session: SessionFile): string =>
  session.displayTitle ?? session.title ?? session.firstPrompt ?? "Untitled chat";

/** A running chat's mark from its state; an idle one has none. */
export function markOf(state: RunningChat["state"] | undefined, running: boolean): ChatMark {
  if (state === "waiting") return "waiting";
  if (state === "paused") return "paused";
  if (state === "working" || running) return "running";
  return null;
}

/**
 * The list's rows from what the server said: chats starting first (no file yet), then the saved ones, pinned first;
 * each with its mark. `elsewhere` holds the chats running in other folders.
 */
export function chatRows(input: {
  readonly folder: FolderPath | null;
  readonly sessions: readonly SessionFile[];
  readonly starting: readonly RunningSession[];
  readonly running: ReadonlySet<ThreadId>;
  readonly pinned: ReadonlySet<ThreadId>;
  readonly runningChats: readonly RunningChat[];
}): { rows: ChatRow[]; elsewhere: ChatRow[] } {
  const states = new Map(input.runningChats.map((chat) => [chat.threadId, chat.state]));
  const listedIds = new Set(input.sessions.map((session) => session.id));
  const rows: ChatRow[] = [
    ...input.starting
      .filter((chat) => !listedIds.has(chat.id) && !chat.id.startsWith("provisional-"))
      .map(
        (chat): ChatRow => ({
          id: chat.id,
          title: "New chat",
          updatedAt: null,
          running: true,
          pinned: false,
          mark: markOf(states.get(chat.id), true),
          elsewhere: null,
          file: null,
        }),
      ),
    ...input.sessions.map(
      (session): ChatRow => ({
        id: session.id,
        title: titleOf(session),
        updatedAt: session.updatedAt,
        running: input.running.has(session.id) || states.has(session.id),
        pinned: input.pinned.has(session.id),
        mark: markOf(states.get(session.id), input.running.has(session.id)),
        elsewhere: null,
        file: { folder: session.cwd, sessionFile: session.sessionFile },
      }),
    ),
  ];
  // Pinned first, each part newest first as the server lists them.
  rows.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const shown = new Set(rows.map((row) => row.id));
  const elsewhere = input.runningChats
    .filter((chat) => chat.folder !== input.folder && !shown.has(chat.threadId))
    .map(
      (chat): ChatRow => ({
        id: chat.threadId,
        title: chat.title ?? "New chat",
        updatedAt: null,
        running: true,
        pinned: input.pinned.has(chat.threadId),
        mark: markOf(chat.state, true),
        elsewhere: chat.folder,
        file:
          chat.sessionFile === null ? null : { folder: chat.folder, sessionFile: chat.sessionFile },
      }),
    );
  return { rows, elsewhere };
}

export function useChatList(client: AppClient): ChatList {
  const [folder, setFolder] = useState<FolderPath | null>(null);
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
            setFolder(info.launchFolder);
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
    setPinned,
    rename,
    remove,
    stop,
    addTodo,
  };
}
