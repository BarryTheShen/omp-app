import type { AppClient } from "@omp-app/client";
import {
  type ChatHelpers,
  HELPERS_SECTION,
  HelpersOfChats,
  type SessionFilePath,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { endedAgent, type KnownAgent } from "../agents/endedAgent";
import { HELPER_ROWS, helperRows, inPlace } from "../agents/helpers";
import { useMinute } from "../panels/workbench/threads";
import { useWaitProbe } from "../perf/waits";
import { useStatusSection } from "../status/useStatus";

/**
 * How many helpers each chat has, as the server tells it: nothing is asked for them. None on a server from before them,
 * nor for a chat whose omp is.
 */
export function useHelperCounts(client: AppClient): ReadonlyMap<ThreadId, ChatHelpers> {
  const { value } = useStatusSection<unknown>(client, "app", HELPERS_SECTION);
  return useMemo(() => {
    const told = HelpersOfChats.safeParse(value);
    return new Map(told.success ? told.data.map((chat) => [chat.threadId, chat]) : []);
  }, [value]);
}

/** Whether a mouse is over the chat list. Its own store, so that only the rows that hold still for it draw again. */
export class PointerOver {
  #over = false;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly get = (): boolean => this.#over;

  readonly set = (over: boolean): void => {
    if (over === this.#over) return;
    this.#over = over;
    for (const listener of this.#listeners) listener();
  };
}

/**
 * The chat's unfolded rows: who works, followed for as long as they show, and those that ended last. `watched`: whether
 * somebody can see them (the phone's list stays drawn in its shut drawer); else nothing is followed or read.
 */
export function useHelperRows(
  client: AppClient,
  { threadId, sessionFile, working, recent }: ChatHelpers,
  pointer: PointerOver,
  watched = true,
): {
  readonly rows: readonly KnownAgent[];
  /** How many helpers the chat ever had; null until read. */
  readonly total: number | null;
  /** Rows still to come, for which there is room already. */
  readonly coming: number;
  readonly now: number;
} {
  const { value: live, live: told } = useStatusSection<readonly SubagentSnapshot[] | null>(
    client,
    watched ? `chat:${threadId}` : null,
    "subagents",
  );
  const ended = useEnded(client, sessionFile, recent - working, watched);
  const now = Math.max(useMinute(), Date.now());
  const over = useSyncExternalStore(pointer.subscribe, pointer.get);
  const shown = useRef<readonly KnownAgent[]>([]);
  const read = ended !== null && told;
  const settled = useRef(false);
  const next = helperRows(live ?? [], ended?.agents ?? [], shown.current, { working, now });
  // They hold still under a mouse once they are all there.
  shown.current = over && settled.current ? inPlace(shown.current, next) : next;
  settled.current ||= read;
  useWaitProbe(client, "chat list: helpers", watched && !read, "chat list");
  return {
    rows: shown.current,
    total: ended?.total ?? null,
    coming: read ? 0 : Math.max(0, Math.min(HELPER_ROWS, recent) - shown.current.length),
    now,
  };
}

interface Ended {
  readonly agents: readonly KnownAgent[];
  readonly total: number;
}

/** The newest ended ones, read as the rows unfold and again as their number (`count`) changes. */
function useEnded(
  client: AppClient,
  sessionFile: SessionFilePath,
  count: number,
  watched: boolean,
): Ended | null {
  const [ended, setEnded] = useState<Ended | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another count is what asks for them again
  useEffect(() => {
    if (!watched) return;
    let active = true;
    client
      .port(SessionFileStore)
      .listSubagents({ sessionFile, newest: HELPER_ROWS })
      .then(
        ({ transcripts, total }) => {
          if (active)
            setEnded({
              agents: transcripts.flatMap(endedAgent),
              total: total ?? transcripts.length,
            });
        },
        // Those that work show all the same; the next change asks again.
        () => {
          if (active) setEnded((before) => before ?? { agents: [], total: 0 });
        },
      );
    return () => {
      active = false;
    };
  }, [client, sessionFile, count, watched]);
  return ended;
}
