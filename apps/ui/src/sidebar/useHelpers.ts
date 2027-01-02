import type { AppClient } from "@omp-app/client";
import {
  type ChatHelpers,
  HELPERS_SECTION,
  HelpersOfChats,
  type ThreadId,
} from "@omp-app/contracts";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { useMemo, useRef, useSyncExternalStore } from "react";
import type { KnownAgent } from "../agents/endedAgent";
import { helperRows, inPlace } from "../agents/helpers";
import { useMinute } from "../panels/workbench/threads";
import { useWaitProbe } from "../perf/waits";
import { useStatusSection } from "../status/useStatus";
import { keptHelpers } from "./keptHelpers";
import type { ListHold } from "./listHold";

const NONE: readonly KnownAgent[] = [];

/**
 * The chats that have helpers at work, as the server tells it: nothing is asked for them. None on a server from before
 * them, nor for a chat whose omp is.
 */
export function useHelperCounts(client: AppClient): ReadonlyMap<ThreadId, ChatHelpers> {
  const { value } = useStatusSection<unknown>(client, "app", HELPERS_SECTION);
  return useMemo(() => {
    const told = HelpersOfChats.safeParse(value);
    return new Map(
      (told.success ? told.data : []).flatMap((chat) =>
        chat.working > 0 ? [[chat.threadId, chat] as const] : [],
      ),
    );
  }, [value]);
}

/**
 * The same as the list shows them: for as long as somebody aims at something in the list, so that nothing moves under the
 * mouse, a chat whose last helper has ended keeps its line and its rows, and one whose first has begun has none yet.
 */
export function useListedCounts(
  told: ReadonlyMap<ThreadId, ChatHelpers>,
  hold: ListHold,
): ReadonlyMap<ThreadId, ChatHelpers> {
  const shown = useRef(told);
  const keeps = useRef(false);
  // The list is drawn again as the hand leaves, where something was kept for it, and not for every move of the mouse.
  useSyncExternalStore(hold.subscribe, () => keeps.current && hold.get());
  const held = hold.get();
  const over = held ? [...shown.current.values()].filter((chat) => !told.has(chat.threadId)) : [];
  const listed = [...told].filter(([id]) => !held || shown.current.has(id));
  keeps.current = over.length > 0 || listed.length < told.size;
  shown.current = keeps.current
    ? new Map([...listed, ...over.map((chat) => [chat.threadId, { ...chat, working: 0 }] as const)])
    : told;
  return shown.current;
}

/**
 * The chat's unfolded rows: who works, followed for as long as they show. `watched`: whether somebody can see them (the
 * phone's list stays drawn in its shut drawer); else nothing is followed.
 */
export function useHelperRows(
  client: AppClient,
  { threadId, working }: ChatHelpers,
  hold: ListHold,
  watched = true,
): {
  readonly rows: readonly KnownAgent[];
  /** Rows still to come, for which there is room already. */
  readonly coming: number;
  readonly now: number;
} {
  // Nothing until it is known who works: null where no omp runs.
  const { value, live } = useStatusSection<readonly SubagentSnapshot[] | null>(
    client,
    watched ? `chat:${threadId}` : null,
    "subagents",
    keptHelpers(client),
  );
  const now = Math.max(useMinute(), Date.now());
  const held = useSyncExternalStore(hold.subscribe, hold.get);
  const shown = useRef(NONE);
  /** How many rows there is room for: as many as the chat's line says, until the server has named them. */
  const room = useRef(0);
  const settled = useRef(false);
  const known = value ?? NONE;
  const next = helperRows(known, shown.current);
  if (held && settled.current && room.current > 0) {
    // For a hand the rows hold still once the server has named them, and the room that is left fills up.
    const there = new Set(shown.current.map(({ id }) => id));
    const come = next.filter(({ id }) => !there.has(id));
    shown.current = [...inPlace(shown.current, known), ...come].slice(0, room.current);
  } else {
    shown.current = next;
    room.current = live ? next.length : Math.max(working, next.length);
  }
  settled.current ||= live;
  useWaitProbe(client, "chat list: helpers", watched && value === undefined, "chat list");
  return { rows: shown.current, coming: room.current - shown.current.length, now };
}
