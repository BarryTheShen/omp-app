/**
 * Which chats a persistent agent may bring into a thread, which wakes them (`mayWake`, `threads/agent.ts`): the other
 * persistent agents, and a normal chat once the user named it to this agent with @, in a message or in a thread of the
 * agent's. By itself it wakes none: a normal chat may have rested for weeks, and is then read anew from its first word.
 */
import { chatsNamedIn, type ThreadId, type WorkThreadSummary } from "@omp-app/contracts";
import { isUsersWords, type UsersWords } from "../authority/said";
import type { WorkThreadStore } from "../threads/store";

/** How long a chat counts as named: what the user wanted of it then is done, or they name it again. */
const NAMED_MS = 7 * 24 * 60 * 60 * 1000;

export interface WakesOptions {
  readonly isPersistent: (chat: ThreadId) => boolean;
  readonly words: Pick<UsersWords, "namedIn" | "holds">;
  readonly threads: Pick<WorkThreadStore, "list" | "read">;
  /** The chats that work in a thread. */
  readonly chatsOf: (thread: WorkThreadSummary) => readonly ThreadId[];
  readonly now?: () => number;
}

/** For one call of a chat's: whether it may wake another. What the user named to it is read once, and only if it counts. */
export function createWakes(options: WakesOptions) {
  const { isPersistent, words, threads, chatsOf, now = Date.now } = options;
  const namedTo = async (agent: ThreadId): Promise<ReadonlySet<ThreadId>> => {
    const since = now() - NAMED_MS;
    const named = new Set(await words.namedIn(agent, since));
    for (const thread of threads.list()) {
      if (thread.updatedAt < since || !chatsOf(thread).includes(agent)) continue;
      for (const entry of threads.read(thread.id)?.entries ?? []) {
        if (entry.at < since || !isUsersWords(entry)) continue;
        const chats = chatsNamedIn(JSON.stringify(entry));
        if (chats.length > 0 && (await words.holds(thread.id, entry)))
          for (const { chat } of chats) named.add(chat);
      }
    }
    return named;
  };
  return (chat: ThreadId) => {
    let named: Promise<ReadonlySet<ThreadId>> | undefined;
    return async (other: ThreadId): Promise<boolean> => {
      if (!isPersistent(chat) || isPersistent(other)) return true;
      named ??= namedTo(chat);
      return (await named).has(other);
    };
  };
}
