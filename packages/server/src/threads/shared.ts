import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ThreadId,
  WORK_THREAD_SHARES_MAX,
  WorkThreadId,
  WorkThreadShares,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { writeFileAtomic } from "../modules/A1/fs";
import { WorkThreadRefused, type WorkThreadStore } from "./store";

/**
 * The chats that share a thread with the one that owns it (the owner, Dec 22: "a share thread or smth that you can add
 * where both agents can edit and share the thread to communicate through it"). Kept beside the threads, not in their
 * timelines: a new kind of entry makes an app from before refuse the thread.
 */
const FILE = "shared.json";

interface Share {
  readonly with: readonly ThreadId[];
  /** Whose a step is, by its name. */
  readonly steps: Readonly<Record<string, ThreadId>>;
}

export class SharedThreads {
  readonly #store: WorkThreadStore;
  readonly #shares = new Map<WorkThreadId, Share>();
  readonly #listeners = new Set<() => void>();
  readonly #stop: () => void;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore) {
    this.#store = store;
    this.#stop = store.subscribe((summary, entry) => {
      const share = this.#shares.get(summary.id);
      if (share === undefined) return;
      // Handed to a chat that shares it: that chat owns it from now on.
      if (entry?.type === "owner" && summary.owner !== null && share.with.includes(summary.owner))
        void this.unshare(summary.id, summary.owner).catch(() => undefined);
      // The steps were named anew: whose the old ones were is no more.
      const names = summary.progress?.steps ?? [];
      if (Object.keys(share.steps).some((name) => !names.includes(name)))
        void this.#set(summary.id, {
          ...share,
          steps: Object.fromEntries(
            Object.entries(share.steps).filter(([name]) => names.includes(name)),
          ),
        }).catch(() => undefined);
    });
  }

  /** The sharing kept in the threads' folder; a file it cannot read shares none. */
  static async open(store: WorkThreadStore): Promise<SharedThreads> {
    const shared = new SharedThreads(store);
    const text = await readFile(join(store.folder, FILE), "utf8").catch(() => "{}");
    try {
      for (const [id, share] of Object.entries(WorkThreadShares.parse(JSON.parse(text)))) {
        const thread = WorkThreadId.safeParse(id);
        if (thread.success && store.read(thread.data) !== null && share.with.length > 0)
          shared.#shares.set(thread.data, { with: share.with, steps: share.steps ?? {} });
      }
    } catch {
      // Not readable: nothing is shared, and the next share writes the file anew.
    }
    return shared;
  }

  close(): void {
    this.#stop();
    this.#listeners.clear();
  }

  /** Hears each change; returns what stops it. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The chats the thread is shared with, the one that owns it aside. */
  with(id: WorkThreadId): readonly ThreadId[] {
    return this.#shares.get(id)?.with ?? [];
  }

  /** Every chat of a thread, the one that leads it first: its owner, or the main chat while no chat owns it. */
  chatsOf(summary: Pick<WorkThreadSummary, "id" | "owner">): readonly ThreadId[] {
    const lead = summary.owner ?? this.#store.mainChat();
    const others = this.with(summary.id);
    return lead === null ? others : [lead, ...others.filter((chat) => chat !== lead)];
  }

  /** For the apps, by thread. */
  all(): WorkThreadShares {
    return Object.fromEntries(
      [...this.#shares].map(([id, { with: chats, steps }]) => [
        id,
        { with: [...chats], ...(Object.keys(steps).length === 0 ? {} : { steps: { ...steps } }) },
      ]),
    );
  }

  /** Shares a thread with one more chat; false when it was shared with it already, or is that chat's own. */
  async share(id: WorkThreadId, chat: ThreadId): Promise<boolean> {
    const summary = this.#store.read(id)?.summary;
    if (summary === undefined) throw new WorkThreadRefused(`There is no thread ${id}.`);
    if (this.chatsOf(summary).includes(chat)) return false;
    const share = this.#shares.get(id) ?? { with: [], steps: {} };
    if (share.with.length >= WORK_THREAD_SHARES_MAX)
      throw new WorkThreadRefused(
        `Thread ${id} is shared with ${WORK_THREAD_SHARES_MAX} chats already, the most there can be.`,
      );
    await this.#set(id, { ...share, with: [...share.with, chat] });
    return true;
  }

  /** Takes a chat off a thread; false when it did not share it. */
  async unshare(id: WorkThreadId, chat: ThreadId): Promise<boolean> {
    const share = this.#shares.get(id);
    if (share?.with.includes(chat) !== true) return false;
    await this.#set(id, {
      with: share.with.filter((one) => one !== chat),
      steps: Object.fromEntries(Object.entries(share.steps).filter(([, whose]) => whose !== chat)),
    });
    return true;
  }

  /** Whose the steps of a thread are, by their names: these, and those said before of the others. */
  async setSteps(id: WorkThreadId, steps: Readonly<Record<string, ThreadId>>): Promise<void> {
    const share = this.#shares.get(id);
    if (share === undefined || Object.keys(steps).length === 0) return;
    await this.#set(id, { ...share, steps: { ...share.steps, ...steps } });
  }

  async #set(id: WorkThreadId, share: Share): Promise<void> {
    if (share.with.length === 0) this.#shares.delete(id);
    else this.#shares.set(id, share);
    for (const listener of this.#listeners) listener();
    // One write after another, each the newest state.
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(join(this.#store.folder, FILE), `${JSON.stringify(this.all())}\n`),
      );
    await this.#writing;
  }
}
