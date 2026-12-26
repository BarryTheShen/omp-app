import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import type { ChatController } from "../chat/controller";

/** How many chats stay open after the page moved on from them. */
export const KEPT_CHATS = 8;

interface Kept {
  readonly client: AppClient;
  readonly controller: ChatController;
}

/** A chat that ended, or whose omp stopped, exited or failed, is opened afresh rather than shown as it was. */
function usable(controller: ChatController): boolean {
  const { phase, process } = controller.store.getSnapshot();
  return phase !== "ended" && process !== "stopped" && process !== "exited" && process !== "error";
}

/** A turn runs in it, or it waits for you: what comes of that is told from here (`inbox/feed.ts`). */
function goesOn(controller: ChatController): boolean {
  const { working, requests } = controller.store.getSnapshot();
  return working || requests.length > 0;
}

/**
 * The chats this page keeps open after it moved on from them: the ones left most recently, each with its live events and
 * its transcript, so going back to one shows it at once, as it is now. A kept chat holds no view on the server
 * (`ChatController.park`): another tab may delete it, and the server's idle rule decides how long its omp stays up.
 * Past the limit, one is closed: of those that rest, the one left longest ago. The chat shown is taken from here, and its
 * view back; left, it comes back here.
 */
export class ChatCache {
  readonly #limit: number;
  /** By chat, the one left longest ago first. */
  readonly #kept = new Map<ThreadId, Kept>();
  /** Chats deleted from this page: one let go of afterwards is closed instead. */
  readonly #deleted = new Set<ThreadId>();

  constructor(limit = KEPT_CHATS) {
    this.#limit = limit;
  }

  /** Whether this page holds the chat open on this client: going back to it shows it without reading its file. */
  holds(client: AppClient, threadId: ThreadId): boolean {
    const kept = this.#kept.get(threadId);
    return kept !== undefined && kept.client === client && usable(kept.controller);
  }

  /** The chat's kept controller on this client, the caller's from now on; undefined when none can be used. */
  take(client: AppClient, threadId: ThreadId): ChatController | undefined {
    // Gone to again, it was only stopped.
    this.#deleted.delete(threadId);
    const kept = this.#kept.get(threadId);
    if (kept === undefined) return undefined;
    this.#kept.delete(threadId);
    if (kept.client === client && usable(kept.controller)) {
      void kept.controller.unpark();
      return kept.controller;
    }
    void kept.controller.dispose();
    return undefined;
  }

  /**
   * The page moved on from a chat. One worth coming back to is kept: with an id and something in it, and not ended,
   * stopped or deleted. Anything else is closed, and so is one of those kept once they are more than the limit.
   */
  keep(client: AppClient, controller: ChatController): void {
    const id = controller.threadId;
    const empty = controller.store.getSnapshot().entries.length === 0;
    if (id === null || this.#deleted.has(id) || empty || !usable(controller)) {
      void controller.dispose();
      return;
    }
    const before = this.#kept.get(id);
    if (before !== undefined && before.controller !== controller) void before.controller.dispose();
    this.#kept.delete(id);
    this.#kept.set(id, { client, controller });
    void controller.park();
    if (this.#kept.size <= this.#limit) return;
    const others = [...this.#kept].filter(([each]) => each !== id);
    const over = others.find(([, kept]) => !goesOn(kept.controller)) ?? others[0];
    if (over !== undefined) this.#close(over[0]);
  }

  /**
   * A chat deleted from this page, or stopped: closed now if it is kept, and closed when the page moves on from it if it
   * is shown.
   */
  forget(threadId: ThreadId): void {
    this.#deleted.add(threadId);
    this.#close(threadId);
  }

  #close(threadId: ThreadId): void {
    const kept = this.#kept.get(threadId);
    if (kept === undefined) return;
    this.#kept.delete(threadId);
    void kept.controller.dispose();
  }
}

/** The page's one cache of open chats. */
export const chatCache = new ChatCache();
