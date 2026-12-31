/**
 * Which chats are persistent agents (`<app data>/persistent-chats.json`), since when, which of them may send messages to
 * all and which one takes the feature requests for the app, and what waits for a chat's next turn: that the person made it
 * one, and the news of its threads that came after it was summarised in a quiet hour.
 */
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { LeaveNoticeParams } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import type { Logger } from "../logging";
import { readKeptList, writeKept } from "../modules/A1/fs";
import type { ToTell } from "../ports/A0/context";

/** How much news waits for one chat; what is older stands in the threads it came from. */
export const NEWS_MAX = 20;

const Marked = z.object({
  chat: ThreadId,
  since: z.int().nonnegative(),
  /** It was summarised in a quiet hour, and has had no turn since. */
  asleep: z.boolean(),
  /** The person allows it messages to all. */
  toAll: z.boolean(),
  /** The other chats' feature requests come to it; absent in what a version before wrote. */
  requests: z.boolean().default(false),
});
type Marked = z.infer<typeof Marked>;

const Waiting = LeaveNoticeParams.extend({
  chat: ThreadId,
  /** `mark`: that it is a persistent agent now, or no longer; `news`: of a thread. */
  about: z.enum(["mark", "news"]),
});
type Waiting = z.infer<typeof Waiting>;

export interface PersistentBookOptions {
  readonly appDataDir: string;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly logger?: Logger;
}

export class PersistentBook {
  readonly #path: string;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #logger: Logger | undefined;
  readonly #listeners = new Set<(chat: ThreadId) => void>();
  /** In the order they became one. */
  #marked: Marked[] = [];
  /** The oldest first. */
  #waiting: Waiting[] = [];
  #writing: Promise<void> | null = null;
  #dirty = false;

  private constructor(options: PersistentBookOptions) {
    this.#path = join(options.appDataDir, "persistent-chats.json");
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? (() => crypto.randomUUID());
    this.#logger = options.logger;
  }

  static async open(options: PersistentBookOptions): Promise<PersistentBook> {
    const book = new PersistentBook(options);
    const marked = await readKeptList(book.#path, "chats", (each) => Marked.safeParse(each).data);
    const waiting = await readKeptList(
      book.#path,
      "waiting",
      (each) => Waiting.safeParse(each).data,
    );
    if (marked.damaged || waiting.damaged)
      options.logger?.warn("persistent.some_not_read", { read: marked.entries.length });
    book.#marked = [...marked.entries];
    book.#waiting = [...waiting.entries];
    return book;
  }

  has(chat: ThreadId): boolean {
    return this.#marked.some((each) => each.chat === chat);
  }

  list(): readonly Omit<Marked, "asleep">[] {
    return this.#marked;
  }

  /** Hears of each chat that becomes one, is none any more, or may do something else. */
  subscribe(listener: (chat: ThreadId) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Makes a chat one, or a normal chat again; `say`: what it is told with its next turn. Whether that is a change. */
  set(chat: ThreadId, persistent: boolean, say: Pick<Waiting, "source" | "text"> | null): boolean {
    if (this.has(chat) === persistent) return false;
    this.#marked = persistent
      ? [
          ...this.#marked,
          { chat, since: this.#now(), asleep: false, toAll: false, requests: false },
        ]
      : this.#marked.filter((each) => each.chat !== chat);
    // Changed back before it was told: there is nothing to tell.
    const untold = this.#waiting.filter((each) => each.chat === chat && each.about === "mark");
    if (untold.length > 0) this.#waiting = this.#waiting.filter((each) => !untold.includes(each));
    else if (say !== null) this.#add(chat, "mark", say);
    this.#save();
    for (const listener of this.#listeners) listener(chat);
    return true;
  }

  mayTellAll(chat: ThreadId): boolean {
    return this.#marked.some((each) => each.chat === chat && each.toAll);
  }

  /** Allows it messages to all, or no longer. False: it is no persistent agent. */
  allow(chat: ThreadId, toAll: boolean): boolean {
    if (!this.has(chat)) return false;
    if (this.mayTellAll(chat) === toAll) return true;
    this.#marked = this.#marked.map((each) => (each.chat === chat ? { ...each, toAll } : each));
    this.#save();
    for (const listener of this.#listeners) listener(chat);
    return true;
  }

  /** The chat the feature requests go to. */
  takesRequests(): ThreadId | null {
    return this.#marked.find((each) => each.requests)?.chat ?? null;
  }

  /** Has them come to this one alone, or to none any more. False: it is no persistent agent. */
  takeRequests(chat: ThreadId, requests: boolean): boolean {
    if (!this.has(chat)) return false;
    const before = this.takesRequests();
    if ((before === chat) === requests) return true;
    this.#marked = this.#marked.map((each) => ({
      ...each,
      requests: requests && each.chat === chat,
    }));
    this.#save();
    for (const listener of this.#listeners) listener(chat);
    return true;
  }

  /** The chat goes on under another id; marked under both, it is one agent, which may do what either may. */
  move(from: ThreadId, to: ThreadId): void {
    const its = <Each extends { readonly chat: ThreadId }>(each: Each): Each =>
      each.chat === from ? { ...each, chat: to } : each;
    if (!this.has(from) && !this.#waiting.some(({ chat }) => chat === from)) return;
    const old = this.#marked.find((each) => each.chat === from);
    const there = this.#marked.find((each) => each.chat === to);
    this.#marked =
      old === undefined || there === undefined
        ? this.#marked.map(its)
        : this.#marked.flatMap((each) => {
            if (each === there) return [];
            if (each !== old) return [each];
            return [
              {
                chat: to,
                since: Math.min(old.since, there.since),
                asleep: old.asleep || there.asleep,
                toAll: old.toAll || there.toAll,
                requests: old.requests || there.requests,
              },
            ];
          });
    this.#waiting = this.#waiting.map(its);
    this.#save();
    for (const listener of this.#listeners) listener(to);
  }

  /** Whether news waits for its next turn: it was summarised in a quiet hour, and nothing has woken it since. */
  sleeps(chat: ThreadId): boolean {
    return this.#marked.some((each) => each.chat === chat && each.asleep);
  }

  setAsleep(chat: ThreadId, asleep: boolean): void {
    if (!this.#marked.some((each) => each.chat === chat && each.asleep !== asleep)) return;
    this.#marked = this.#marked.map((each) => (each.chat === chat ? { ...each, asleep } : each));
    this.#save();
  }

  /** Keeps news for a chat's next turn; the oldest gives way once too much waits, and the chat is told so. */
  keepNews(chat: ThreadId, news: Pick<Waiting, "source" | "text">): void {
    this.#add(chat, "news", news);
    const its = this.#waiting.filter((each) => each.chat === chat && each.about === "news");
    const over = new Set(its.slice(0, Math.max(0, its.length - NEWS_MAX)));
    this.#waiting = this.#waiting.filter((each) => !over.has(each));
    this.#save();
  }

  readonly toTell: ToTell = {
    waiting: (chat) =>
      this.#waiting
        .filter((each) => each.chat === chat)
        .map(({ id, source, text }) => ({ id, source, text })),
    told: (chat, id) => {
      const left = this.#waiting.filter((each) => each.chat !== chat || each.id !== id);
      if (left.length === this.#waiting.length) return;
      this.#waiting = left;
      this.#save();
    },
  };

  /** The last write's end (tests). */
  saved(): Promise<void> {
    return this.#writing ?? Promise.resolve();
  }

  #add(
    chat: ThreadId,
    about: Waiting["about"],
    { source, text }: Pick<Waiting, "source" | "text">,
  ): void {
    this.#waiting = [...this.#waiting, { chat, id: this.#newId(), about, source, text }];
  }

  /** Writes the book as it is once the write under way is done: one after the other, the last one with everything. */
  #save(): void {
    this.#dirty = true;
    this.#writing ??= (async () => {
      while (this.#dirty) {
        this.#dirty = false;
        await writeKept(this.#path, { chats: this.#marked, waiting: this.#waiting }).catch(
          (error: unknown) => this.#logger?.warn("persistent.not_saved", { error: String(error) }),
        );
      }
      this.#writing = null;
    })();
  }
}
