import type { ThreadId } from "@omp-app/contracts";
import type { Logger } from "../../logging/logger";
import type { ProcessTimer } from "../../process/omp-process";
import type { ProgramMemory } from "../../process/program-memory";

/** How often the chats' programs are looked at. */
export const LOOK_EVERY_MS = 60_000;
/** Every so many looks, what each of them holds goes into the server's log. */
export const LOGGED_EVERY = 10;
/** A program that holds this much has grown: one of 2.4 GB of messages takes 400 MB as it opens. */
export const GROWN_MB = 1_500;
/**
 * A chat nothing was heard of for this long rests. By then no provider keeps its context ready any more (an hour, at the
 * most), so its next message costs the same with a new program as with the old one.
 */
export const RESTED_MS = 60 * 60_000;
/** A program that has grown again this soon after its start needs that much, and is left as it is. */
export const NOT_AGAIN_MS = 6 * 60 * 60_000;
/** From this share of its limit on it is started again at the chat's next rest, however short: past the limit it ends. */
export const NEAR_ITS_LIMIT = 0.7;
/** But not this soon after its last start. */
export const NOT_YET_AGAIN_MS = 30 * 60_000;

/** An open chat: its program, since when that runs, and when the chat was last heard of. */
export interface LookedAtChat {
  readonly threadId: ThreadId;
  readonly pid: number | undefined;
  readonly startedAt: number;
  readonly heardAt: number;
}

export interface ChatMemoryDeps {
  readonly now: () => number;
  readonly timer: ProcessTimer;
  readonly chats: () => readonly LookedAtChat[];
  readonly memoryOf: (pid: number) => ProgramMemory | undefined;
  /** Starts the chat's program again once the chat rests: no turn, no job and no helper of it at work. */
  readonly restart: (threadId: ThreadId) => void;
  readonly logger?: Logger;
}

/**
 * Keeps the chats' programs from growing without end. One that works for days grows, and an engine gives little of it back
 * (4 GB after two days, the owner's own chat): one that has grown is started again from the chat's file while the chat
 * rests, which ends nothing.
 */
export class ChatMemory {
  readonly #deps: ChatMemoryDeps;
  #next: unknown;
  #looks = 0;

  constructor(deps: ChatMemoryDeps) {
    this.#deps = deps;
    this.#later();
  }

  close(): void {
    this.#deps.timer.clearTimeout(this.#next);
  }

  #later(): void {
    this.#next = this.#deps.timer.setTimeout(() => {
      this.#look();
      this.#later();
    }, LOOK_EVERY_MS);
  }

  #look(): void {
    const { chats, logger, memoryOf, now, restart } = this.#deps;
    const held: string[] = [];
    for (const { threadId, pid, startedAt, heardAt } of chats()) {
      const memory = pid === undefined ? undefined : memoryOf(pid);
      if (memory === undefined) continue;
      const { own, highest, limit } = memory;
      held.push(`${threadId.slice(0, 13)} ${own} ${highest}`);
      const runs = now() - startedAt;
      const rests = now() - heardAt;
      const near = limit !== undefined && own >= limit * NEAR_ITS_LIMIT;
      const grown = own >= GROWN_MB && rests >= RESTED_MS;
      if (!(near && runs >= NOT_YET_AGAIN_MS) && !(grown && runs >= NOT_AGAIN_MS)) continue;
      logger?.info("chat_memory.restart", {
        threadId,
        own_mb: own,
        limit_mb: limit ?? null,
        runs_min: Math.round(runs / 60_000),
        rests_min: Math.round(rests / 60_000),
      });
      restart(threadId);
    }
    // Each as its id's first letters, what its program holds now and the most it held, in MB.
    if (this.#looks++ % LOGGED_EVERY === 0 && held.length > 0)
      logger?.info("chat_memory", { chats: held });
  }
}
