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

/** Tells the inbox what changed between the last running list (`was`) and this one; returns what it knows now. */
export function feedInbox(
  target: Pick<Inbox, "setWaiting" | "add">,
  was: Known,
  running: readonly RunningChat[],
  currentId: ThreadId | null,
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
    if (
      was.get(each.threadId)?.state === "working" &&
      each.state === "idle" &&
      each.threadId !== currentId
    )
      target.add(chat, { kind: "done" });
  }
  // A chat that left the running list waits for nobody any more.
  for (const [id, known] of was) if (!now.has(id)) target.setWaiting(known.chat, false);
  return now;
}

export function useInboxFeed(running: readonly RunningChat[], currentId: ThreadId | null): void {
  const was = useRef<Known>(new Map());
  useEffect(() => {
    was.current = feedInbox(inbox, was.current, running, currentId);
  }, [running, currentId]);
  // Looking at a chat clears what it finished with.
  useEffect(() => {
    inbox.seen(currentId);
  }, [currentId]);
}
