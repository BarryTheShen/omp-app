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

/**
 * Tells the inbox what changed between the last running list (`was`) and this one; returns what it knows now. `tell`
 * hears of each chat other than the one on screen that starts waiting for you or ends its turn: the banner's news.
 */
export function feedInbox(
  target: Pick<Inbox, "setWaiting" | "add">,
  was: Known,
  running: readonly RunningChat[],
  currentId: ThreadId | null,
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
    if (each.threadId === currentId) continue;
    if (before === "working" && each.state === "idle") {
      if (isAgentFolder(each.folder)) continue;
      target.add(chat, { kind: "done" });
      tell({ chat, state: "done" });
    } else if (before !== "waiting" && each.state === "waiting") tell({ chat, state: "waiting" });
  }
  // A chat that left the running list waits for nobody any more.
  for (const [id, known] of was) if (!now.has(id)) target.setWaiting(known.chat, false);
  return now;
}

/**
 * Whether the chat in front is looked at while this page is on show: its own, or its questions over it. Under another one
 * (the dashboard, settings, a file) nobody sees it, and what it asked was told nowhere: as it is open here, the server
 * does not push it.
 */
export const showsChat = (page: string | undefined): boolean =>
  page === "Chat" || page === "Questions";

/**
 * Feeds the inbox from the running chats; `tell` hears the news for the banner. The first list after the app opens is
 * no news: what it holds was there before.
 */
export function useInboxFeed(
  client: AppClient | null,
  running: readonly RunningChat[],
  currentId: ThreadId | null,
  tell: (news: News) => void,
): void {
  const was = useRef<Known | null>(null);
  const told = useRef(tell);
  told.current = tell;
  useEffect(() => {
    const before = was.current;
    const banner = new Set<ThreadId>();
    was.current = feedInbox(inbox, before ?? new Map(), running, currentId, (news) => {
      if (before === null) return;
      banner.add(news.chat.threadId);
      told.current(news);
    });
    if (AppState.currentState === "active") keepKnownChats(was.current);
    if (client !== null) traceChanges(client, before, was.current, currentId, banner);
  }, [client, running, currentId]);
  // Looking at a chat clears what it finished with.
  useEffect(() => {
    inbox.seen(currentId);
  }, [currentId]);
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
