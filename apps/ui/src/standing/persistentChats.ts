/**
 * The chats that are persistent agents, for the chat lists: kept current, with what was pressed in them at once. For the
 * web and the iPhone app, no DOM.
 */
import type { AppClient } from "@omp-app/client";
import {
  PERSISTENT_CHATS_SECTION,
  type PersistentChat,
  PersistentChatsPort,
  PersistentChatsResult,
  type SessionFile,
  type ThreadId,
} from "@omp-app/contracts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { noteHarnesses } from "../chat/harness";
import { noteSavedTitles } from "../chat/savedTitles";
import { checkedBy, lastSeen } from "../lastSeen";
import { type Press, Pressed } from "../pressed";
import { keepSameList } from "../same";
import { titleOf } from "../sidebar/title";
import { useStatusSection } from "../status/useStatus";

/** What the apps call it, wherever a chat is made one or a normal chat again. */
export const PERSISTENT = {
  agent: "Persistent agent",
  chat: "Chat",
  toAgents: "Move to Agents",
  toChats: "Move to Chats",
  /** What a new chat's choice makes of it. */
  means: "Its work goes on for good: it stands under Agents.",
  none: "None yet. Start one with New chat, or move a chat here from its menu.",
  /** The right to send a message to all, in the menu of one. */
  mayToAll: "May message everyone",
} as const;

/** Whether the server has them: one from before has no mark for a chat. */
export const hasPersistentChats = (client: Pick<AppClient, "hasCapability">): boolean =>
  client.hasCapability("host.persistent-chats");

const kept = lastSeen<PersistentChatsResult>("persistent-chats", checkedBy(PersistentChatsResult));

/** What was pressed on a chat, in its row, its title's menu or a new chat, until the server has it. */
const pressed = new Pressed<ThreadId, boolean>();
/** The same of the right to message everyone. */
const allowed = new Pressed<ThreadId, boolean>();

/** Makes a chat a persistent agent, or a normal chat again: at once here. Rejects with the server's reason. */
export function setPersistent(
  client: AppClient,
  chat: ThreadId,
  persistent: boolean,
): Promise<null> {
  return pressed.press(chat, persistent, () =>
    client.port(PersistentChatsPort).set({ chat, persistent }),
  );
}

/** Allows a persistent agent messages to all, or no longer: at once here. Rejects with the server's reason. */
export function allowToAll(client: AppClient, chat: ThreadId, toAll: boolean): Promise<null> {
  return allowed.press(chat, toAll, () => client.port(PersistentChatsPort).allow({ chat, toAll }));
}

/** A new chat that was to be one has its first message: it is one now, and says so in the chat when that failed. */
export function beginPersistent(
  client: AppClient,
  chat: ThreadId,
  { addNotice }: { readonly addNotice: (text: string, kind: "error") => void },
): void {
  setPersistent(client, chat, true).catch((failure: unknown) =>
    addNotice(
      `This chat was not made a persistent agent: ${failure instanceof Error ? failure.message : String(failure)} Its menu in the chat list has “${PERSISTENT.toAgents}”.`,
      "error",
    ),
  );
}

/** One of them as a list shows it: its row, or null while it has none. */
export type LastingChat = Pick<PersistentChat, "chat" | "session" | "toAll">;

/** The list as the presses make it: one pressed out is gone, one pressed in stands last; `allows`: what each may. */
export function lastingChats(
  told: readonly PersistentChat[],
  presses: readonly Press<ThreadId, boolean>[],
  allows: readonly Press<ThreadId, boolean>[] = [],
): readonly LastingChat[] {
  let shown: readonly LastingChat[] = told;
  for (const { on, as } of presses) {
    if (!as) shown = shown.filter(({ chat }) => chat !== on);
    else if (!shown.some(({ chat }) => chat === on))
      shown = [...shown, { chat: on, session: null, toAll: false }];
  }
  for (const { on, as } of allows)
    shown = shown.map((each) => (each.chat === on ? { ...each, toAll: as } : each));
  return shown;
}

/**
 * The persistent agents in the order they became one, and their ids; none from a server that has none. A chat's row is the
 * server's; one that a list of the app has too is newer there.
 */
export function usePersistentChats(client: AppClient): {
  readonly chats: readonly LastingChat[];
  readonly ids: ReadonlySet<ThreadId>;
  /** Whether they are known, here or from the last time: until then nothing says that there are none. */
  readonly read: boolean;
} {
  const { value } = useStatusSection<unknown>(client, "app", PERSISTENT_CHATS_SECTION);
  const told = useMemo(() => {
    const parsed = PersistentChatsResult.safeParse(value);
    return parsed.success ? parsed.data : null;
  }, [value]);
  const [before] = useState(() => kept.get()?.chats ?? null);
  const shown = useRef<readonly PersistentChat[]>(before ?? []);
  if (told !== null) shown.current = keepSameList(shown.current, told.chats);
  useEffect(() => {
    if (told === null) return;
    kept.set(told);
    noteHarnesses(told.chats.map(({ chat, harness }) => ({ id: chat, harness })));
    // One of another folder is in no list that tells its name (#2829).
    noteSavedTitles(
      told.chats.flatMap(({ chat, session }) =>
        session === null ? [] : [[chat, titleOf(session)] as const],
      ),
    );
  }, [told]);
  const all = shown.current;
  const read = told !== null || before !== null;
  const presses = useSyncExternalStore(pressed.subscribe, pressed.getSnapshot);
  const allows = useSyncExternalStore(allowed.subscribe, allowed.getSnapshot);
  return useMemo(() => {
    const chats = lastingChats(all, presses, allows);
    return { chats, ids: new Set(chats.map(({ chat }) => chat)), read };
  }, [all, presses, allows, read]);
}

/** Each of them with its row as the app's own list has it, where it does: with the name just given to it. */
export function withOwnRows(
  chats: readonly LastingChat[],
  sessions: readonly SessionFile[],
): readonly LastingChat[] {
  if (chats.length === 0) return chats;
  const own = new Map(sessions.map((session) => [session.id, session]));
  return chats.map((each) => ({ ...each, session: own.get(each.chat) ?? each.session }));
}

const AGENT_KEY = "omp-app:new-chat-is-agent";

/**
 * Keeps in the tab that the new chat of the message box `box` begins as a persistent agent. Loaded again, or opened
 * afresh as the server came back, it was a plain chat again, and its first message went as one.
 */
export function noteAgent(box: string, is: boolean): void {
  try {
    if (is) sessionStorage.setItem(AGENT_KEY, box);
    else if (isNotedAgent(box)) sessionStorage.removeItem(AGENT_KEY);
  } catch {
    // No session storage: the choice holds for as long as the page.
  }
}

export function isNotedAgent(box: string): boolean {
  try {
    return sessionStorage.getItem(AGENT_KEY) === box;
  } catch {
    return false;
  }
}
