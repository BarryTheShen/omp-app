import { join } from "node:path";
import {
  type ThreadId,
  WORK_THREAD_SHARES_MAX,
  type WorkThreadEntry,
  type WorkThreadId,
  WorkThreadShares,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import { WorkThreadRefused, type WorkThreadStore } from "./store";

/**
 * The chats that share a thread with the one that owns it (the owner, Dec 22: "a share thread or smth that you can add
 * where both agents can edit and share the thread to communicate through it"). Kept beside the threads, not in their
 * timelines: a new kind of entry makes an app from before refuse the thread.
 */
const FILE = "shared.json";
/**
 * Beside the threads in the file, once those a chat opened for another before they were shared from the start are in it
 * (`#withAskers`): a server from before reads it as a thread there is not.
 */
const ASKERS = "askers";

/** The chat that opened a thread for another one; null for a chat's own thread, and for one the person opened. */
export function askerOf(first: WorkThreadEntry | undefined): ThreadId | null {
  if (first?.type !== "created" || first.by.kind !== "chat" || first.owner === null) return null;
  return first.by.threadId === first.owner ? null : first.by.threadId;
}

/**
 * The chat that opened a thread for an agent, as the job's own chat takes it up: it was nobody's until then. Null for any
 * other thread, and once it has been taken up before.
 */
function giverOf(entries: readonly WorkThreadEntry[]): ThreadId | null {
  const [first] = entries;
  if (first?.type !== "created" || first.by.kind !== "chat" || first.owner !== null) return null;
  return entries.filter(({ type }) => type === "owner").length === 1 ? first.by.threadId : null;
}

interface Share {
  readonly with: readonly ThreadId[];
  /** Whose a step is, by its name. */
  readonly steps: Readonly<Record<string, ThreadId>>;
}

export class SharedThreads {
  readonly #store: WorkThreadStore;
  readonly #shares = new Map<WorkThreadId, Share>();
  /** Those this version cannot read, or whose thread it cannot: written back as they were. */
  readonly #unread = new Map<string, unknown>();
  readonly #listeners = new Set<() => void>();
  readonly #stop: () => void;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore) {
    this.#store = store;
    this.#stop = store.subscribe((summary, entry) => {
      // Opened by one chat for another: it stands in the Workbench of both from the start (the owner, Dec 26: "share
      // threads should show up on both of the agents workbenches rather only on one").
      const asker =
        entry?.type === "created"
          ? askerOf(entry)
          : entry?.type === "owner"
            ? giverOf(store.read(summary.id)?.entries ?? [])
            : null;
      if (asker !== null) void this.share(summary.id, asker).catch(() => undefined);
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

  /** The sharing kept in the threads' folder; what it cannot read of it stays in the file. */
  static async open(store: WorkThreadStore): Promise<SharedThreads> {
    const shared = new SharedThreads(store);
    const kept = await readKeptEntries(
      join(store.folder, FILE),
      "record",
      WorkThreadShares.valueType,
    );
    for (const [id, share] of kept?.unread ?? []) shared.#unread.set(id, share);
    for (const [id, share] of kept?.read ?? []) {
      const summary = store.read(id as WorkThreadId)?.summary;
      if (summary === undefined) shared.#unread.set(id, share);
      else if (share.with.length > 0)
        shared.#shares.set(summary.id, { ...share, steps: share.steps ?? {} });
    }
    // Its own entry is among those of no thread.
    if (!shared.#unread.has(ASKERS)) await shared.#withAskers();
    return shared;
  }

  /** Shares the threads chats opened for each other before that did it by itself; once, as one may be taken off since. */
  async #withAskers(): Promise<void> {
    for (const summary of this.#store.list()) {
      const asker = askerOf(this.#store.read(summary.id)?.entries[0]);
      const share = this.#shares.get(summary.id) ?? { with: [], steps: {} };
      if (asker === null || this.chatsOf(summary).includes(asker)) continue;
      if (share.with.length < WORK_THREAD_SHARES_MAX)
        this.#shares.set(summary.id, { ...share, with: [...share.with, asker] });
    }
    await this.#write().catch(() => undefined);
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

  /**
   * Shares a thread with one more chat, and has it on the disk; false when it was shared with it already, or is that
   * chat's own.
   */
  async share(id: WorkThreadId, chat: ThreadId): Promise<boolean> {
    const summary = this.#store.read(id)?.summary;
    if (summary === undefined) throw new WorkThreadRefused(`There is no thread ${id}.`);
    if (this.chatsOf(summary).includes(chat)) {
      await this.#writing.catch(() => undefined);
      return false;
    }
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
      ...share,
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
    await this.#write();
  }

  /** Writes the file; one write after another, each the newest state. */
  async #write(): Promise<void> {
    const file = join(this.#store.folder, FILE);
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(
          file,
          `${JSON.stringify({ [ASKERS]: { with: [] }, ...Object.fromEntries([...this.#unread, ...this.#shares]) })}\n`,
        ),
      );
    await this.#writing;
  }
}
