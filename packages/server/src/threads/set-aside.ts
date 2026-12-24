import type { ThreadId, WorkThreadId, WorkThreadSummary } from "@omp-app/contracts";
import type { PutAway } from "./put-away";
import type { WorkThreadStore } from "./store";

/**
 * How long nothing happens in a thread and in its chat before its open questions no longer count as waiting on the
 * person. 29 of 58 were older than two weeks, most asked by chats that were long over (2026-12-23).
 */
export const SET_ASIDE_MS = 3 * 24 * 60 * 60 * 1000;
/** How often it is looked at: a chat taken up again has its questions back within these minutes. */
export const LOOK_EVERY_MS = 5 * 60 * 1000;

/** When a chat last did something (epoch ms); null for one that is gone. */
export type LastActiveOf = (threadId: ThreadId) => Promise<number | null>;

/**
 * The open threads whose questions are set aside: nothing was written in the thread for three days and its chat did
 * nothing for as long. They stay as they are and can be answered; they only stop counting as waiting on the person, until
 * something is written there or the chat goes on. A chat still used keeps its questions counted, however old: its agent
 * settles them. One whose time cannot be read counts as used. A question the person put away and that came back counts as
 * written then: they asked for it.
 */
export async function setAsideNow(
  store: WorkThreadStore,
  lastActiveOf: LastActiveOf,
  now: () => number,
  away?: Pick<PutAway, "backAt">,
): Promise<Set<WorkThreadId>> {
  const old = (thread: WorkThreadSummary): boolean =>
    thread.state === "open" &&
    thread.unanswered > 0 &&
    now() - Math.max(thread.updatedAt, away?.backAt(thread.id) ?? 0) >= SET_ASIDE_MS;
  const ownerOf = (thread: WorkThreadSummary): ThreadId | null => thread.owner ?? store.mainChat();
  const owners = new Set(store.list().filter(old).map(ownerOf));
  const quiet = new Set<ThreadId | null>([null]);
  for (const owner of owners) {
    if (owner === null) continue;
    const active = await lastActiveOf(owner).catch(() => now());
    if (active === null || now() - active >= SET_ASIDE_MS) quiet.add(owner);
  }
  // The list as it is now: something may have been written while the chats' times were read.
  return new Set(
    store
      .list()
      .filter((thread) => old(thread) && quiet.has(ownerOf(thread)))
      .map((thread) => thread.id),
  );
}
