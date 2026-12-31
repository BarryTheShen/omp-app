/**
 * The chats whose person has read what their last turn ended with, on any device (`A0.app.reportRead`). A browser at home
 * said "Done" of every chat that had been read on the phone meanwhile.
 */
import { chatSessionEventStream, type ReadReport, type ThreadId } from "@omp-app/contracts";
import type { EventReplayHub } from "./replay";

/** The most chats kept, the ones read last. */
const MOST_READ = 500;

export class ReadChats {
  readonly #replay: Pick<EventReplayHub, "latestSeq">;
  readonly #isBusy: (threadId: ThreadId) => boolean;
  readonly #read = new Set<ThreadId>();
  readonly #listeners = new Set<() => void>();

  constructor(replay: Pick<EventReplayHub, "latestSeq">, isBusy: (threadId: ThreadId) => boolean) {
    this.#replay = replay;
    this.#isBusy = isBusy;
  }

  /** One said late is of a turn before the one that runs, or that ended since. */
  report({ threadId, shown }: ReadReport): void {
    if (this.#isBusy(threadId) || shown < this.#replay.latestSeq(chatSessionEventStream(threadId)))
      return;
    const isNews = !this.#read.delete(threadId);
    this.#read.add(threadId);
    for (const oldest of this.#read) {
      if (this.#read.size <= MOST_READ) break;
      this.#read.delete(oldest);
    }
    if (isNews) this.#changed();
  }

  /** The chat works: what it ends with is still to be read. */
  works(threadId: ThreadId): void {
    if (this.#read.delete(threadId)) this.#changed();
  }

  list(): readonly ThreadId[] {
    return [...this.#read];
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
