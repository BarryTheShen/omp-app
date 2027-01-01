/**
 * The inbox on the phone (the web app's `Inbox`, `apps/ui/src/inbox/inbox.ts`), fed from the chats running on the
 * server: a chat that waits for you is a row for as long as it waits; a chat whose turn ends while you are in another
 * chat is a "Done" row until you look at it or clear the inbox. The web app feeds it from the chats open in the page;
 * the phone has one chat open, so the server's running list tells it about the others. An agent's chat says what came of
 * its job in its thread: only its waiting is told here.
 */
import type { AppClient } from "@omp-app/client";
import type { RunningChat, ThreadId } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { type Inbox, type InboxChat, inbox } from "../../ui/src/inbox/inbox";
import { isAgentFolder } from "../../ui/src/standing/useAgents";
import { keepKnownChats } from "./knownChats";

/** What the feed knew of each running chat at the last list. */
export type Known = ReadonlyMap<
  ThreadId,
  { readonly state: RunningChat["state"]; readonly chat: InboxChat }
>;

/** What a banner says of another chat: it waits for you now, or its turn just ended. */
export type News = { readonly chat: InboxChat; readonly state: "waiting" | "done" };

/** What the person has in front of them. */
export interface Front {
  /** The chat that is looked at: nothing is told of it. */
  readonly chat: ThreadId | null;
  /** Those beside it, or right behind a page of their own: that their turn ended is seen without being told. */
  readonly near: readonly ThreadId[];
}
export const NOTHING_IN_FRONT: Front = { chat: null, near: [] };

/**
 * Tells the inbox what changed between the last running list (`was`) and this one; returns what it knows now. `tell`
 * hears of each chat not in front (`front`) that starts waiting for you or ends its turn: the banner's news.
 */
export function feedInbox(
  target: Pick<Inbox, "setWaiting" | "add">,
  was: Known,
  running: readonly RunningChat[],
  front: Front,
  tell: (news: News) => void = () => {},
): Known {
  const now = new Map<ThreadId, { state: RunningChat["state"]; chat: InboxChat }>();
  for (const each of running) {
    if (each.sessionFile === null) continue;
    const chat: InboxChat = {
      threadId: each.threadId,
      sessionFile: each.sessionFile,
      title: each.title ?? "New chat",
    };
    now.set(each.threadId, { state: each.state, chat });
    target.setWaiting(chat, each.state === "waiting");
    const before = was.get(each.threadId)?.state;
    if (each.threadId === front.chat) continue;
    if (before === "working" && each.state === "idle") {
      if (isAgentFolder(each.folder) || front.near.includes(each.threadId)) continue;
      target.add(chat, { kind: "done" });
      tell({ chat, state: "done" });
    } else if (before !== "waiting" && each.state === "waiting") tell({ chat, state: "waiting" });
  }
  // A chat that left the running list waits for nobody any more.
  for (const [id, known] of was) if (!now.has(id)) target.setWaiting(known.chat, false);
  return now;
}

/** A page over the chats, as the navigator holds it. */
export interface PageOver {
  readonly name: string;
  readonly params?: object | undefined;
}

/**
 * What is in front with these pages over each other, `current` the open chat and `beside` the others on show with it. The
 * chat is looked at on its own page and in the questions over it. A page that belongs to a chat (a thread, a subagent,
 * what it has to do) has it right behind; a file belongs to the page it was opened from. Under any other page (the
 * dashboard, settings) nobody sees the chat, and what it asked was told nowhere: as it is open here, the server does not
 * push it.
 */
export function inFront(
  pages: readonly PageOver[],
  current: ThreadId | null,
  beside: readonly ThreadId[],
): Front {
  const page = pages.findLast(({ name }) => name !== "File" && name !== "Files");
  if (page === undefined || page.name === "Chat") {
    if (page === pages.at(-1)) return { chat: current, near: beside };
    return { chat: null, near: current === null ? beside : [current, ...beside] };
  }
  if (page.name === "Questions") return { chat: current, near: [] };
  const of = page.params as { chat?: ThreadId; chatId?: ThreadId | null } | undefined;
  const chat = of?.chatId ?? of?.chat;
  return { chat: null, near: chat === undefined ? [] : [chat] };
}

/**
 * Feeds the inbox from the running chats; `tell` hears the news for the banner. The first list after the app opens is
 * no news: what it holds was there before.
 */
export function useInboxFeed(
  client: AppClient | null,
  running: readonly RunningChat[],
  front: Front,
  tell: (news: News) => void,
): void {
  const was = useRef<Known | null>(null);
  const told = useRef(tell);
  told.current = tell;
  useEffect(() => {
    const before = was.current;
    const banner = new Set<ThreadId>();
    was.current = feedInbox(inbox, before ?? new Map(), running, front, (news) => {
      if (before === null) return;
      banner.add(news.chat.threadId);
      told.current(news);
    });
    if (AppState.currentState === "active") keepKnownChats(was.current);
    if (client !== null) traceChanges(client, before, was.current, front.chat, banner);
  }, [client, running, front]);
  // Looking at a chat clears what it finished with.
  useEffect(() => {
    inbox.seen(front.chat);
  }, [front.chat]);
}

const traced: number[] = [];
const MOST_TRACED_PER_MINUTE = 30;

/**
 * Each running chat whose state changed in this list, to the server's log (an `inbox-feed` trace): from and to which
 * state, whether it was the chat on screen, whether the banner was told, and whether this was the first list (no news).
 * A banner that never showed (the simulator's f18 flow, Dec 18 on) is found by where its news stopped.
 */
function traceChanges(
  client: AppClient,
  before: Known | null,
  now: Known,
  currentId: ThreadId | null,
  banner: ReadonlySet<ThreadId>,
): void {
  for (const [id, { state }] of now) {
    const was = before?.get(id)?.state ?? "none";
    if (was === state) continue;
    const at = Date.now();
    while (traced.length > 0 && at - (traced[0] ?? 0) >= 60_000) traced.shift();
    if (traced.length >= MOST_TRACED_PER_MINUTE) return;
    traced.push(at);
    client.noteTrace({
      marks: { listed: now.size },
      gaps: [],
      supported: [
        "inbox-feed",
        "native",
        `from-${was}`,
        `to-${state}`,
        id === currentId ? "on-screen" : "elsewhere",
        banner.has(id) ? "banner-told" : "banner-quiet",
        ...(before === null ? ["first-list"] : []),
      ],
    });
  }
}
