import {
  type ChatHelpers,
  HELPERS_RECENT_MS,
  type SessionFilePath,
  ThreadId,
} from "@omp-app/contracts";
import { type ChatEvent, HelpersEvent } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { readKept, writeKept } from "./modules/A1/fs";

/** The ends kept of one chat, the latest: an agent's host behind its wall may name as many as it likes. */
const ENDS_KEPT = 1_000;

/** An end is let go no closer to its age than this. */
const AGE_LOOK_MS = 60_000;

const Kept = z.object({
  version: z.literal(1),
  /** When it was written: what worked then has ended since, at the earliest then. */
  at: z.number(),
  chats: z.record(
    z.string(),
    z.object({
      file: z.string().min(1),
      working: z.array(z.string()),
      ended: HelpersEvent.shape.ended.element.array(),
    }),
  ),
});
type Kept = z.infer<typeof Kept>;

type End = HelpersEvent["ended"][number];

interface Chat {
  file: SessionFilePath;
  working: ReadonlySet<string>;
  /** When who works last changed. */
  at: number;
  /** Those that ended and do not work again, by id. */
  readonly ended: Map<string, End>;
}

function keepLatest(ended: Map<string, End>): void {
  if (ended.size <= ENDS_KEPT) return;
  const oldest = [...ended.values()].sort((a, b) => a.at - b.at).slice(0, ended.size - ENDS_KEPT);
  for (const { id } of oldest) ended.delete(id);
}

interface Logger {
  warn(event: string, fields: Record<string, string>): void;
}

/**
 * Which helpers (omp's subagents) each chat has at work, for its row in the chat list, and what those of the last day came
 * to, for the list of all of them. A chat's host says who works at each start and end; here the ends are kept over the end
 * of its omp and of this server, which both forget them. One whose omp is gone has ended, whether or not it could say so.
 * A host from before says nothing: its chat has no helpers here.
 */
export class ChatHelpersBook {
  readonly #path: string;
  readonly #now: () => number;
  readonly #logger: Logger | undefined;
  readonly #chats = new Map<ThreadId, Chat>();
  readonly #listeners = new Set<() => void>();
  #ageing: ReturnType<typeof setTimeout> | undefined;
  #writing: Promise<void> | undefined;
  #writeAgain = false;
  #closed = false;

  private constructor(path: string, now: () => number, logger: Logger | undefined) {
    this.#path = path;
    this.#now = now;
    this.#logger = logger;
  }

  /** What was kept in `path`; what worked as it was written counts as ended until its host says otherwise. */
  static async open(
    path: string,
    options: { readonly now?: () => number; readonly logger?: Logger } = {},
  ): Promise<ChatHelpersBook> {
    const book = new ChatHelpersBook(path, options.now ?? Date.now, options.logger);
    try {
      const kept = await readKept<Kept | null>(path, null, (saved) => Kept.parse(saved));
      for (const [id, { file, working, ended }] of Object.entries(kept?.chats ?? {}))
        book.#chats.set(ThreadId.parse(id), {
          file: file as SessionFilePath,
          working: new Set(),
          at: 0,
          ended: new Map(
            [...ended, ...working.map((each) => ({ id: each, at: kept?.at ?? 0 }))].map((end) => [
              end.id,
              end,
            ]),
          ),
        });
    } catch (failure) {
      options.logger?.warn("helpers.load_failed", { error: String(failure) });
    }
    book.#age();
    return book;
  }

  /** What a chat's host said of its helpers. An agent's host runs behind a wall: what is no such event is passed over. */
  onEvent(threadId: ThreadId, file: SessionFilePath, event: ChatEvent): void {
    const said = HelpersEvent.safeParse(event);
    if (!said.success) return;
    const now = this.#now();
    const chat = this.#chats.get(threadId) ?? { file, working: new Set(), at: 0, ended: new Map() };
    chat.file = file;
    const working = new Set(said.data.working);
    for (const end of said.data.ended)
      chat.ended.set(end.id, { ...end, at: Math.min(end.at, now) });
    // One that worked and is not named as ended: its session was left.
    for (const id of chat.working)
      if (!working.has(id) && !chat.ended.has(id)) chat.ended.set(id, { id, at: now });
    for (const id of working) chat.ended.delete(id);
    if (working.size !== chat.working.size || said.data.working.some((id) => !chat.working.has(id)))
      chat.at = now;
    chat.working = working;
    keepLatest(chat.ended);
    this.#chats.set(threadId, chat);
    this.#changed();
  }

  /** The chat's omp is gone, or has gone on to another session: those that worked have ended. */
  left(threadId: ThreadId): void {
    const chat = this.#chats.get(threadId);
    if (chat === undefined || chat.working.size === 0) return;
    const at = this.#now();
    for (const id of chat.working) chat.ended.set(id, { id, at });
    chat.working = new Set();
    chat.at = at;
    keepLatest(chat.ended);
    this.#changed();
  }

  /** Whether a helper of the chat works now. */
  works(threadId: ThreadId): boolean {
    return (this.#chats.get(threadId)?.working.size ?? 0) > 0;
  }

  /** The chats that have helpers at work. */
  list(): ChatHelpers[] {
    const since = this.#now() - HELPERS_RECENT_MS;
    return [...this.#chats].flatMap(([threadId, { file, working, at, ended }]) => {
      if (working.size === 0) return [];
      const over = [...ended.values()].reduce((sum, end) => sum + (end.at > since ? 1 : 0), 0);
      const recent = working.size + over;
      return [{ threadId, sessionFile: file, working: working.size, recent, at }];
    });
  }

  /** The ends known of the chat with this file, by the helper's id. */
  endsOf(file: string): ReadonlyMap<string, End> {
    for (const chat of this.#chats.values()) if (chat.file === file) return chat.ended;
    return new Map();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Settles once all is written. */
  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#ageing);
    this.#listeners.clear();
    await this.#writing;
  }

  #changed(): void {
    if (this.#closed) return;
    this.#age();
    for (const listener of [...this.#listeners]) listener();
    this.#write();
  }

  /** Lets go of the ends that are a day old, and looks again as the next one is. */
  #age(): void {
    clearTimeout(this.#ageing);
    const now = this.#now();
    let next = Number.POSITIVE_INFINITY;
    for (const [threadId, { working, ended }] of this.#chats) {
      for (const { id, at } of ended.values()) {
        const left = at + HELPERS_RECENT_MS - now;
        if (left <= 0) ended.delete(id);
        else next = Math.min(next, left);
      }
      if (working.size + ended.size === 0) this.#chats.delete(threadId);
    }
    if (next === Number.POSITIVE_INFINITY) return;
    this.#ageing = setTimeout(
      () => {
        this.#age();
        this.#write();
      },
      Math.max(next, AGE_LOOK_MS),
    );
    this.#ageing.unref?.();
  }

  /** One write at a time, each the newest state: many helpers start and end at once. */
  #write(): void {
    if (this.#writing !== undefined) {
      this.#writeAgain = true;
      return;
    }
    this.#writing = (async () => {
      do {
        this.#writeAgain = false;
        const kept: Kept = {
          version: 1,
          at: this.#now(),
          chats: Object.fromEntries(
            [...this.#chats].map(([threadId, { file, working, ended }]) => [
              threadId,
              { file, working: [...working], ended: [...ended.values()] },
            ]),
          ),
        };
        await writeKept(this.#path, kept).catch((failure: unknown) =>
          this.#logger?.warn("helpers.save_failed", { error: String(failure) }),
        );
      } while (this.#writeAgain);
    })().finally(() => {
      this.#writing = undefined;
      // Changed in the moment between the last look and this.
      if (this.#writeAgain) this.#write();
    });
  }
}
