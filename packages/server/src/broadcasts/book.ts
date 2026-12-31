/**
 * The messages to all agents and chats (`<app data>/broadcasts.json`): what was sent, how long it counts, and who has it.
 * One of the user's, and one of an agent's that quotes them, stands under the server's seal (`authority/seal.ts`): what a
 * program wrote into the file never reaches a chat as their word.
 */
import { join } from "node:path";
import {
  AgentId,
  type Broadcast,
  BroadcastBy,
  BroadcastId,
  BroadcastTo,
  isBroadcastOver,
  ThreadId,
  WorkThreadQuote,
} from "@omp-app/contracts";
import { z } from "zod";
import type { SaidIn } from "../authority/said";
import type { Seal } from "../authority/seal";
import type { Logger } from "../logging";
import { readKeptList, writeKept } from "../modules/A1/fs";

/** How many are kept; the ones that still count are, however many. */
const KEPT_MAX = 50;
/** How many of the last jobs that read one are kept with it: each job is a new chat, and one may count for years. */
const JOBS_MAX = 200;

const KeptBroadcast = z.object({
  id: BroadcastId,
  by: BroadcastBy,
  /** The chat that sent it, which does not get its own; null: the user. */
  from: ThreadId.nullable(),
  text: z.string(),
  /** The user's own words under an agent's, as they were found when it was sent. */
  quotes: z.array(WorkThreadQuote),
  to: BroadcastTo,
  at: z.number(),
  until: z.number().nullable(),
  takenBackAt: z.number().nullable(),
  /** The time zone its times are written in. */
  zone: z.string(),
  /** What sent it, by an id of its own: sent again, it is this one. */
  call: z.string(),
  /** On one with words of the user's (`theirs`); null on the others, and on one sent while no device was paired. */
  seal: z.string().nullable(),
  /** Who has it: the agents, their jobs' chats among them, and the user's own chats. */
  agents: z.array(AgentId),
  jobs: z.array(ThreadId),
  chats: z.array(ThreadId),
});
export type KeptBroadcast = z.infer<typeof KeptBroadcast>;

/** Whether words of the user's stand in it: it is theirs, or an agent's that quotes them. */
const theirs = ({ by, quotes }: Pick<KeptBroadcast, "by" | "quotes">): boolean =>
  by.kind === "person" || quotes.length > 0;

/** Whoever sent it, whatever its name was then. */
const senderId = (by: BroadcastBy): string =>
  by.kind === "agent" ? `agent ${by.agent}` : by.kind === "chat" ? `chat ${by.chat}` : by.kind;

/** What is sealed of one: all that a chat is told of it. */
const textOf = ({ id, by, text, quotes, to, at, until, zone }: KeptBroadcast): string =>
  JSON.stringify(["broadcast", id, by, text, quotes, to.agents, to.chats, at, until, zone]);

/** What a send says; the book adds the rest. */
export type NewBroadcast = Pick<
  KeptBroadcast,
  "by" | "from" | "text" | "quotes" | "to" | "until" | "zone" | "call"
>;

export interface BroadcastBookOptions {
  readonly appDataDir: string;
  readonly seal: Pick<Seal, "counts" | "holds" | "sign" | "whenNew">;
  readonly now?: () => number;
  readonly logger?: Logger;
}

export class BroadcastBook {
  readonly #path: string;
  readonly #seal: BroadcastBookOptions["seal"];
  readonly #now: () => number;
  readonly #logger: Logger | undefined;
  readonly #listeners = new Set<() => void>();
  /** The oldest first. */
  #all: KeptBroadcast[] = [];
  #writing: Promise<void> | null = null;
  #dirty = false;

  private constructor({ appDataDir, seal, now = Date.now, logger }: BroadcastBookOptions) {
    this.#path = join(appDataDir, "broadcasts.json");
    this.#seal = seal;
    this.#now = now;
    this.#logger = logger;
  }

  static async open(options: BroadcastBookOptions): Promise<BroadcastBook> {
    const book = new BroadcastBook(options);
    const { seal, logger } = options;
    const { entries, damaged } = await readKeptList(
      book.#path,
      "broadcasts",
      (entry) => KeptBroadcast.safeParse(entry).data,
    );
    if (damaged) logger?.warn("broadcasts.some_not_read", { read: entries.length });
    book.#all = [...entries];
    // Under a new seal each stands as it is found, as what the user wrote before does.
    let isNew = false;
    seal.whenNew(() => {
      isNew = true;
      book.#all = book.#all.map((kept) => book.#sealed(kept));
      book.#save();
    });
    if (isNew || seal.counts(null)) return book;
    const vouched = book.#all.filter(
      (kept) => !theirs(kept) || seal.holds(textOf(kept), kept.seal ?? ""),
    );
    if (vouched.length < book.#all.length) {
      logger?.warn("broadcasts.not_the_users", { left_out: book.#all.length - vouched.length });
      book.#all = vouched;
      book.#save();
    }
    return book;
  }

  /** The last ones, the newest first. */
  list(): Broadcast[] {
    return this.#all.map(shown).reverse();
  }

  /** The ones somebody may still get, the oldest first. */
  counting(): readonly KeptBroadcast[] {
    const now = this.#now();
    return this.#all.filter((kept) => !isBroadcastOver(kept, now));
  }

  has(call: string): boolean {
    return this.#all.some((kept) => kept.call === call);
  }

  /** What this one sent since then. */
  sentBy(who: BroadcastBy, since: number): readonly KeptBroadcast[] {
    const its = senderId(who);
    return this.#all.filter(({ by, at }) => at > since && senderId(by) === its);
  }

  /** The user's own that this chat has, as words they said in it: it may quote them. */
  saidIn(chat: ThreadId): SaidIn {
    const theirs = this.#all
      .filter(
        ({ by, chats, jobs }) =>
          by.kind === "person" && (chats.includes(chat) || jobs.includes(chat)),
      )
      .map(({ at, text }) => ({ at, words: text }));
    return { newest: (fits) => theirs.findLast(fits) };
  }

  /** Keeps a new one; one sent again under its `call` is the first. */
  add(sent: NewBroadcast): { readonly broadcast: Broadcast; readonly isNew: boolean } {
    const before = this.#all.find((kept) => kept.call === sent.call);
    if (before !== undefined) return { broadcast: shown(before), isNew: false };
    const kept = this.#sealed({
      ...sent,
      id: crypto.randomUUID(),
      at: this.#now(),
      takenBackAt: null,
      seal: null,
      agents: [],
      jobs: [],
      chats: [],
    });
    this.#all.push(kept);
    this.#dropOldest();
    this.#changed();
    return { broadcast: shown(kept), isNew: true };
  }

  /** Nobody who has not got it gets it any more; null when there is none of this id. */
  takeBack(id: BroadcastId): Broadcast | null {
    const kept = this.#all.find((each) => each.id === id);
    if (kept === undefined) return null;
    if (kept.takenBackAt === null) {
      kept.takenBackAt = this.#now();
      this.#changed();
    }
    return shown(kept);
  }

  /** An agent has it, in the chat of this job. */
  agentHas(id: BroadcastId, agent: AgentId, job: ThreadId): void {
    const kept = this.#all.find((each) => each.id === id);
    if (kept === undefined || kept.jobs.includes(job)) return;
    kept.jobs = [...kept.jobs, job].slice(-JOBS_MAX);
    if (!kept.agents.includes(agent)) kept.agents.push(agent);
    this.#changed();
  }

  chatHas(id: BroadcastId, chat: ThreadId): void {
    const kept = this.#all.find((each) => each.id === id);
    if (kept === undefined || kept.chats.includes(chat)) return;
    kept.chats.push(chat);
    this.#changed();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Settles once all is written. */
  async written(): Promise<void> {
    while (this.#writing !== null) await this.#writing;
  }

  /** Of more than are kept, the oldest that nobody gets any more go. */
  #dropOldest(): void {
    const now = this.#now();
    let tooMany = this.#all.length - KEPT_MAX;
    this.#all = this.#all.filter((kept) => {
      if (tooMany <= 0 || !isBroadcastOver(kept, now)) return true;
      tooMany -= 1;
      return false;
    });
  }

  #sealed(kept: KeptBroadcast): KeptBroadcast {
    const seal = !theirs(kept) || this.#seal.counts(null) ? null : this.#seal.sign(textOf(kept));
    return { ...kept, seal };
  }

  #changed(): void {
    this.#save();
    for (const listener of [...this.#listeners]) listener();
  }

  /** One write at a time; what changes meanwhile goes with the next. */
  #save(): void {
    this.#dirty = true;
    this.#writing ??= this.#write().finally(() => {
      this.#writing = null;
      // Changed in the moment between the last look and this.
      if (this.#dirty) this.#save();
    });
  }

  async #write(): Promise<void> {
    while (this.#dirty) {
      this.#dirty = false;
      await writeKept(this.#path, { broadcasts: this.#all }).catch((error: unknown) => {
        this.#logger?.warn("broadcasts.save_failed", { error: String(error) });
      });
    }
  }
}

/** One as the apps read it. */
function shown({
  id,
  call,
  by,
  text,
  quotes,
  to,
  at,
  until,
  takenBackAt,
  agents,
  chats,
}: KeptBroadcast): Broadcast {
  return {
    id,
    call,
    by,
    text,
    quotes,
    to,
    at,
    until,
    takenBackAt,
    agents: [...agents],
    chats: chats.length,
  };
}
