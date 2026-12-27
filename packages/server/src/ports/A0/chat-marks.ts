import type { ThreadId } from "@omp-app/contracts";
import { readKept, writeKept } from "../../modules/A1/fs";

/** What is kept of the chats that go on by themselves, for when the server's computer was restarted: their omp is gone then. */
export interface KeptMarks<Mark> {
  readonly chats: ReadonlyMap<ThreadId, Mark>;
  /** Those of them the reader has paused, which only their omp knew. */
  readonly paused: ReadonlySet<ThreadId>;
}

export interface MarksFile<Mark> {
  /** Empty when nothing was kept. */
  readonly load: () => Promise<KeptMarks<Mark>>;
  readonly save: (marks: KeptMarks<Mark>) => Promise<void>;
}

/**
 * `{ "version": 1, "chats": { "<thread id>": <mark> }, "paused": ["<thread id>"] }`; `read` gives a chat's mark as it was
 * kept, or null for one that is none.
 */
export function marksFile<Mark>(
  path: string,
  read: (kept: unknown) => Mark | null,
): MarksFile<Mark> {
  return {
    load: () =>
      readKept(path, { chats: new Map(), paused: new Set() } as KeptMarks<Mark>, (kept) => {
        const saved = kept as {
          readonly version?: unknown;
          readonly chats?: unknown;
          readonly paused?: unknown;
        };
        const entries =
          saved.version === 1 && typeof saved.chats === "object" ? (saved.chats ?? {}) : {};
        const chats = new Map<ThreadId, Mark>();
        for (const [threadId, value] of Object.entries(entries)) {
          const mark = read(value);
          if (mark !== null) chats.set(threadId as ThreadId, mark);
        }
        const paused = Array.isArray(saved.paused) ? (saved.paused as ThreadId[]) : [];
        return { chats, paused: new Set(paused.filter((threadId) => chats.has(threadId))) };
      }),
    save: ({ chats, paused }) =>
      writeKept(path, { version: 1, chats: Object.fromEntries(chats), paused: [...paused] }),
  };
}

/** The chats the reader has paused, as whoever keeps marks hears of it. */
export class PausedChats {
  readonly #paused = new Set<ThreadId>();

  /** Whether this is news. */
  set(threadId: ThreadId, paused: boolean): boolean {
    if (this.#paused.has(threadId) === paused) return false;
    if (paused) this.#paused.add(threadId);
    else this.#paused.delete(threadId);
    return true;
  }

  has(threadId: ThreadId): boolean {
    return this.#paused.has(threadId);
  }

  move(from: ThreadId, to: ThreadId): void {
    if (this.#paused.delete(from)) this.#paused.add(to);
  }

  /** Those of `chats` that are paused. */
  of(chats: Iterable<ThreadId>): Set<ThreadId> {
    return new Set([...chats].filter((threadId) => this.#paused.has(threadId)));
  }
}
