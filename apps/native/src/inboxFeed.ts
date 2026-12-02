/**
 * The inbox on the phone (the web app's `Inbox`, `apps/ui/src/inbox/inbox.ts`), fed from the chats running on the
 * server: a chat that waits for you is a row for as long as it waits; a chat whose turn ends while you are in another
 * chat is a "Done" row until you look at it or clear the inbox. The web app feeds it from the chats open in the page;
 * the phone has one chat open, so the server's running list tells it about the others.
 */
import type { RunningChat, ThreadId } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import { type Inbox, type InboxChat, inbox } from "../../ui/src/inbox/inbox";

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
      target.add(chat, { kind: "done" });
      tell({ chat, state: "done" });
    } else if (before !== "waiting" && each.state === "waiting") tell({ chat, state: "waiting" });
  }
  // A chat that left the running list waits for nobody any more.
  for (const [id, known] of was) if (!now.has(id)) target.setWaiting(known.chat, false);
  return now;
}

/**
 * Feeds the inbox from the running chats; `tell` hears the news for the banner. The first list after the app opens is
 * no news: what it holds was there before.
 */
export function useInboxFeed(
  running: readonly RunningChat[],
  currentId: ThreadId | null,
  tell: (news: News) => void,
): void {
  const was = useRef<Known | null>(null);
  const told = useRef(tell);
  told.current = tell;
  useEffect(() => {
    was.current = feedInbox(inbox, was.current ?? new Map(), running, currentId, (news) => {
      if (was.current !== null) told.current(news);
    });
  }, [running, currentId]);
  // Looking at a chat clears what it finished with.
  useEffect(() => {
    inbox.seen(currentId);
  }, [currentId]);
}
