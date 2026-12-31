import type { ThreadId } from "@omp-app/contracts";

/** A read on its way: what was heard since it was asked for. */
export interface Asked {
  /** Whether a chat was told of since. */
  readonly hasHeard: (id: ThreadId) => boolean;
  /** The chats of the answer as they are by now. */
  readonly now: (answered: Iterable<ThreadId>) => Set<ThreadId>;
}

/**
 * For chats that are read as a list and told of one by one as they change (which work, which are paused). An answer says
 * what was so as the server read it, and news of a change can pass it on the way: a chat that had come to rest worked
 * again until the next read. So what was heard since the read was asked for stands over its answer.
 */
export function heardMeanwhile(): {
  readonly hears: (id: ThreadId, is: boolean) => void;
  readonly asks: () => Asked;
} {
  let heard = 0;
  const last = new Map<ThreadId, { readonly at: number; readonly is: boolean }>();
  return {
    hears: (id, is) => {
      heard += 1;
      last.set(id, { at: heard, is });
    },
    asks: () => {
      const from = heard;
      return {
        hasHeard: (id) => (last.get(id)?.at ?? 0) > from,
        now: (answered) => {
          const ids = new Set(answered);
          for (const [id, { at, is }] of last) {
            if (at <= from) continue;
            if (is) ids.add(id);
            else ids.delete(id);
          }
          return ids;
        },
      };
    },
  };
}
