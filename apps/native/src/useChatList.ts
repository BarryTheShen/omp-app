/**
 * The server's chats in its launch folder, kept current as the web app's list keeps them (`apps/ui/src/sidebar/
 * useChatList.ts`): read again a moment after a file or a turn changes, and after an outage; pinned chats first.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  type FolderPath,
  type RunningSession,
  type SessionFile,
  SessionFileStore,
  SessionPinStore,
  type ThreadId,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../../ui/src/follow";

/** How long a burst of file and turn changes is gathered before the list is read again. */
const SETTLE_MS = 250;
const LIMIT = 50;

/** One row of the list: a chat with a file, or one whose first reply runs (omp writes its file after that reply). */
export interface ChatRow {
  readonly id: ThreadId;
  readonly title: string;
  readonly updatedAt: string | null;
  readonly running: boolean;
  readonly pinned: boolean;
}

export interface ChatList {
  readonly rows: readonly ChatRow[];
  /** False until the first read answered. */
  readonly loaded: boolean;
  readonly problem: string | null;
  readonly refresh: () => Promise<void>;
  /** The server's launch folder, where the list's chats are and a new chat starts; null until the server says it. */
  readonly folder: FolderPath | null;
}

/** A chat's name as the web list shows it: the name it was given, else its first message. */
export const titleOf = (session: SessionFile): string =>
  session.displayTitle ?? session.title ?? session.firstPrompt ?? "Untitled chat";

export function useChatList(client: AppClient): ChatList {
  const [folder, setFolder] = useState<FolderPath | null>(null);
  const [sessions, setSessions] = useState<readonly SessionFile[]>([]);
  const [starting, setStarting] = useState<readonly RunningSession[]>([]);
  const [running, setRunning] = useState<ReadonlySet<ThreadId>>(new Set());
  const [pinned, setPinned] = useState<ReadonlySet<ThreadId>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [refresh, setRefresh] = useState<() => Promise<void>>(() => async () => undefined);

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

  useEffect(() => {
    if (folder === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      const [listed, pins] = await Promise.all([
        client.port(SessionFileStore).listSessions({ folder, limit: LIMIT }),
        client.port(SessionPinStore).list({}),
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
      setPinned(new Set(pins.pins.map((pin) => pin.sessionId)));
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
    setRefresh(() => readNow);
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
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [client, folder]);

  const listedIds = new Set(sessions.map((session) => session.id));
  const rows: ChatRow[] = [
    ...starting
      .filter((chat) => !listedIds.has(chat.id) && !chat.id.startsWith("provisional-"))
      .map((chat) => ({
        id: chat.id,
        title: "New chat",
        updatedAt: null,
        running: true,
        pinned: false,
      })),
    ...sessions.map((session) => ({
      id: session.id,
      title: titleOf(session),
      updatedAt: session.updatedAt,
      running: running.has(session.id),
      pinned: pinned.has(session.id),
    })),
  ];
  // Pinned first, each part newest first as the server lists them.
  rows.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return { rows, loaded, problem, refresh, folder };
}
