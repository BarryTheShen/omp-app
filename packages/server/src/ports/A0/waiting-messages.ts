import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { ChatHostImage, type QueuedImages } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { readKept, writeKept } from "../../modules/A1/fs";

/** What waits in omp's queue: the messages' texts, and their pictures while one has any (`QueuedImages`). */
export interface WaitingQueue {
  readonly steering: readonly string[];
  readonly followUp: readonly string[];
  readonly images?: QueuedImages;
}

/** What a chat has left to do, for the omp after this one: what waits in its queue, and a reply that is under way. */
export interface KeptWaiting extends WaitingQueue {
  /** When the reader paused the chat (epoch ms); null: a reply was under way, unless `idle`. */
  readonly pausedAt: number | null;
  /** No reply was: what waits is for one that had not begun. */
  readonly idle?: boolean;
  /** omp's goal mode was on. */
  readonly goal: boolean;
  /** How often that reply was cut off before, each time with the app; absent: never. */
  readonly cuts?: number;
  /** The chat's omp is being given it, one after another: it has a part of it by now. */
  readonly giving?: true;
  /** Since when it waits, as far as is known: what the chat's file says from then on was not heard; absent: now. */
  readonly at?: number;
}

/** The same, as it is read back. */
export interface LeftWaiting extends KeptWaiting {
  readonly at: number;
  /** The chat was closed since this server began: what waits does so until somebody opens it. */
  readonly closed?: true;
}

const Texts = z.array(z.string());
const Pictures = z.array(z.array(ChatHostImage));
const Kept = z.object({
  version: z.literal(1),
  steering: Texts,
  followUp: Texts,
  images: z.object({ steering: Pictures, followUp: Pictures }).optional(),
  pausedAt: z.number().nullable(),
  goal: z.boolean(),
  idle: z.boolean().optional(),
  cuts: z.number().optional(),
  giving: z.literal(true).optional(),
  // A server from before kept messages only, without the time.
  at: z.number().default(0),
});

const EXTENSION = ".json";
/** How often in a row a chat goes on by itself: it may be what takes the computer down. */
export const CUTS_TAKEN_UP = 3;

/**
 * The messages that wait in the chats' queues, a file a chat in a folder of the app's data. omp keeps its queue in memory
 * only, and so did the server: a message into a paused chat, or behind a long reply, was gone once the computer had been
 * started again, and nothing said so (the browser's robot, 2026-12-28). A chat whose reply is under way has one too, also
 * with nothing behind it: an agent at work through the night stood still from such a start until somebody wrote to it.
 */
export class WaitingMessages {
  readonly #folder: string;
  readonly #onFailed: (threadId: ThreadId | null, error: unknown) => void;
  /** What waits in chats that have no omp now. */
  readonly #left = new Map<ThreadId, LeftWaiting>();
  /** Those of them whose omp was said to start (`starts`). */
  readonly #starting = new Set<ThreadId>();
  /** The chats that may have a file; null: not read yet. */
  #filed: Set<ThreadId> | null = null;
  /** What is still to be written, null for a file to be removed. */
  readonly #toWrite = new Map<ThreadId, KeptWaiting | null>();
  #writing: Promise<void> | undefined;
  /** Settles once what an earlier server kept is read. */
  readonly read: Promise<void>;

  constructor(folder: string, onFailed: (threadId: ThreadId | null, error: unknown) => void) {
    this.#folder = folder;
    this.#onFailed = onFailed;
    this.read = this.#read();
  }

  async #read(): Promise<void> {
    const filed = new Set<ThreadId>();
    const names = await readdir(this.#folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") this.#onFailed(null, error);
      return [];
    });
    for (const name of names.filter((each) => each.endsWith(EXTENSION))) {
      const threadId = ThreadId.parse(decodeURIComponent(name.slice(0, -EXTENSION.length)));
      filed.add(threadId);
      try {
        const kept = await readKept(this.#file(threadId), null, (saved) => Kept.parse(saved));
        // Taken over meanwhile with its omp still running, which knows best.
        if (kept !== null && !this.#toWrite.has(threadId)) {
          const { version: _, images, giving, cuts = 0, ...rest } = kept;
          if (cuts >= CUTS_TAKEN_UP && rest.steering.length + rest.followUp.length === 0)
            this.keep(threadId, null);
          else
            this.#left.set(threadId, {
              ...rest,
              cuts,
              ...(images === undefined ? {} : { images }),
              ...(giving === undefined ? {} : { giving }),
            });
        }
      } catch (error) {
        this.#onFailed(threadId, error);
      }
    }
    this.#filed = filed;
  }

  /** What waits in chats that have no omp now: an earlier server kept it, or the chat was stopped (`leave`). */
  get left(): ReadonlyMap<ThreadId, LeftWaiting> {
    return this.#left;
  }

  /** The chat was stopped with this waiting in it. */
  leave(threadId: ThreadId, waiting: KeptWaiting): void {
    this.keep(threadId, waiting);
    this.#left.set(threadId, { at: Date.now(), ...waiting, closed: true });
  }

  /**
   * Such a chat's omp is about to start. Counted before it does, as that may be what takes the computer down. And should
   * this server end first, the next one finds that omp there, with none or a part of what waits. A start that failed and
   * is tried again counts once.
   */
  async starts(threadId: ThreadId): Promise<void> {
    await this.read;
    const left = this.#left.get(threadId);
    if (left === undefined) return;
    if (this.#starting.has(threadId)) return this.written();
    const cuts = (left.cuts ?? 0) + (left.pausedAt === null ? 1 : 0);
    const starting: LeftWaiting = { ...left, cuts, giving: true };
    this.keep(threadId, starting);
    this.#left.set(threadId, starting);
    this.#starting.add(threadId);
    await this.written();
  }

  /** What waits in such a chat, for its new omp; it stays in its file until the chat keeps something else. */
  take(threadId: ThreadId): LeftWaiting | undefined {
    const kept = this.#left.get(threadId);
    this.#left.delete(threadId);
    this.#starting.delete(threadId);
    return kept;
  }

  /** What waits in the chat now; null: nothing. */
  keep(threadId: ThreadId, waiting: KeptWaiting | null): void {
    this.#left.delete(threadId);
    this.#starting.delete(threadId);
    const filed = this.#filed?.has(threadId) ?? true;
    if (waiting === null && !filed && !this.#toWrite.has(threadId)) return;
    // Since when it waits is now, not when it is written: what is said in between does not wait.
    this.#toWrite.set(threadId, waiting === null ? null : { at: Date.now(), ...waiting });
    this.#writing ??= this.#write();
  }

  /** Settles once all is written. */
  async written(): Promise<void> {
    await this.#writing;
  }

  async #write(): Promise<void> {
    await this.read;
    // A chat that keeps something else while its file is written comes once more, at the end.
    for (const [threadId, waiting] of this.#toWrite) {
      this.#toWrite.delete(threadId);
      try {
        if (waiting === null) {
          await rm(this.#file(threadId), { force: true });
          this.#filed?.delete(threadId);
        } else {
          this.#filed?.add(threadId);
          await writeKept(this.#file(threadId), { version: 1, ...waiting });
        }
      } catch (error) {
        this.#onFailed(threadId, error);
      }
    }
    // In the same moment the loop saw no more: what is kept from now on starts a write of its own.
    this.#writing = undefined;
  }

  #file(threadId: ThreadId): string {
    return join(this.#folder, `${encodeURIComponent(threadId)}${EXTENSION}`);
  }
}
