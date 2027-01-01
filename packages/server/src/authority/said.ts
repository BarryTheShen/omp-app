/**
 * What the user wrote themselves, under the server's seal (`seal.ts`): in threads, whose own files say who wrote an entry
 * but can be written by any program here, and in chats, whose files do not even say it. Kept beside both
 * (`<app data>/seal/threads/<thread>.jsonl`, `<app data>/said/<chat>.jsonl`), so an older server meets no field it does
 * not know.
 */
import { appendFile, mkdir, readFile, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  chatOfAddress,
  chatsNamedIn,
  splitHostContext,
  ThreadId,
  type WorkThreadEntry,
  type WorkThreadId,
} from "@omp-app/contracts";
import { z } from "zod";
import type { Logger } from "../logging";
import { writeFileAtomic } from "../modules/A1/fs";
import type { Seal } from "./seal";

/** What a chat keeps at most: the older half goes then. */
const MOST_BYTES = 5 * 1024 * 1024;

const SealedEntry = z.object({ id: z.string(), seal: z.string() });
const SaidLine = z.object({
  at: z.number(),
  words: z.string(),
  chats: z.array(ThreadId).optional(),
  seal: z.string(),
});
type SaidLine = z.infer<typeof SaidLine>;

/** Something the user wrote in a chat. */
export interface Said {
  readonly at: number;
  readonly words: string;
  /** The chats it names with @; left out when there are none. */
  readonly chats?: readonly ThreadId[] | undefined;
}

/** What the user said in a chat, as far as it carries the seal. */
export interface SaidIn {
  /** The newest that fits. */
  newest(fits: (said: Said) => boolean): Said | undefined;
}

/** The same text for the same content, in whatever order its fields came. */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, held]) => held !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, held]) => [name, stable(held)]),
  );
}
const entryText = (thread: WorkThreadId, entry: WorkThreadEntry): string =>
  JSON.stringify(stable(["thread", thread, entry]));
const saidText = (chat: ThreadId, { at, words, chats }: Said): string =>
  JSON.stringify(["chat", chat, at, words, ...(chats === undefined ? [] : [chats])]);

/** Whether an entry holds words of the user's: what they wrote or answered, not a question they skipped. */
export const isUsersWords = (entry: WorkThreadEntry): boolean =>
  entry.by.kind === "person" &&
  (entry.type === "created" ||
    entry.type === "message" ||
    (entry.type === "answer" && !entry.answer.skipped));

async function linesOf<T>(path: string, read: z.ZodType<T>): Promise<T[]> {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  return text.split("\n").flatMap((line) => {
    if (line === "") return [];
    try {
      const { data } = read.safeParse(JSON.parse(line));
      return data === undefined ? [] : [data];
    } catch {
      // A line cut by a power loss is none.
      return [];
    }
  });
}

export interface UsersWordsOptions {
  readonly appDataDir: string;
  readonly seal: Seal;
  readonly logger?: Logger;
  readonly now?: () => number;
}

export class UsersWords {
  readonly #threads: string;
  readonly #chats: string;
  readonly #seal: Seal;
  readonly #logger: Logger | undefined;
  readonly #now: () => number;
  /** Entries of the user's that wait for the seal to open. */
  readonly #unsealed = new Set<string>();
  /** One write after the other. */
  #writing: Promise<unknown> = Promise.resolve();

  constructor(options: UsersWordsOptions) {
    this.#threads = join(options.appDataDir, "seal", "threads");
    this.#chats = join(options.appDataDir, "said");
    this.#seal = options.seal;
    this.#logger = options.logger;
    this.#now = options.now ?? Date.now;
  }

  /** An entry of a thread that came over a device; sealed when it holds the user's words and the device counts. */
  posted(thread: WorkThreadId, entry: WorkThreadEntry, deviceId: string | null): void {
    if (!isUsersWords(entry) || !this.#seals(deviceId)) return;
    const text = entryText(thread, entry);
    this.#unsealed.add(text);
    this.#seal.whenOpen(() => {
      this.#unsealed.delete(text);
      this.#sealEntries(thread, [entry]);
    });
  }

  /** The user's entries as they stand in a thread when the seal is made: from before anything was sealed. */
  asFound(thread: WorkThreadId, entries: readonly WorkThreadEntry[]): void {
    const theirs = entries.filter(isUsersWords);
    if (theirs.length > 0) this.#seal.whenOpen(() => this.#sealEntries(thread, theirs));
  }

  /** A message sent in a chat over a device: what was typed, without what the app put in beside it. */
  sent(chat: ThreadId, message: string, deviceId: string | null): void {
    const { text, mentions } = splitHostContext(message);
    const words = text.trim();
    if (words === "" || !this.#seal.counts(deviceId)) return;
    // A command keeps the links in its line; any other message has them in the block after it.
    const chats = [
      ...chatsNamedIn(words).map((named) => named.chat),
      ...(mentions?.items ?? []).flatMap(({ uri = "" }) => chatOfAddress(uri) ?? []),
    ];
    this.#keepOnceOpen(chat, [{ at: this.#now(), words, ...(chats.length > 0 && { chats }) }]);
  }

  /** Whether the entry carries the seal, as it stands there now. */
  async holds(thread: WorkThreadId, entry: WorkThreadEntry): Promise<boolean> {
    if (!isUsersWords(entry)) return false;
    // Without a paired device nothing is sealed, and the server's own page is the user's.
    if (this.#seal.counts(null)) return true;
    const text = entryText(thread, entry);
    if (this.#unsealed.has(text)) return true;
    await this.#writing;
    const sealed = await linesOf(this.#sealedPath(thread), SealedEntry);
    return sealed.some(({ id, seal }) => id === entry.id && this.#seal.holds(text, seal));
  }

  /** What the user said in a chat and carries the seal; without a paired device, all that was kept. */
  async inChat(chat: ThreadId): Promise<SaidIn> {
    await this.#writing;
    const lines = await linesOf(this.#saidPath(chat), SaidLine);
    return {
      // The seal last: a look at one takes 0.05 ms, the server does nothing else meanwhile, and a chat holds thousands.
      newest: (fits) => lines.findLast((line) => fits(line) && this.#holdsIn(chat, line)),
    };
  }

  /** The chats the user named with @ in this chat since then. */
  async namedIn(chat: ThreadId, since: number): Promise<readonly ThreadId[]> {
    await this.#writing;
    const lines = await linesOf(this.#saidPath(chat), SaidLine);
    return lines.flatMap((line) =>
      line.chats !== undefined && line.at >= since && this.#holdsIn(chat, line) ? line.chats : [],
    );
  }

  /**
   * The user goes on with a chat in a new one: whom they named in the first counts as named in that too, as long as it
   * did. Without their words: those were said in the first.
   */
  async goneOnWith(from: ThreadId, to: ThreadId): Promise<void> {
    await this.#writing;
    const said = await linesOf(this.#saidPath(from), SaidLine);
    const named = said.flatMap((line) =>
      line.chats !== undefined && this.#holdsIn(from, line)
        ? [{ at: line.at, words: "", chats: line.chats }]
        : [],
    );
    if (named.length > 0) this.#keepOnceOpen(to, named);
  }

  /** A chat got its lasting id. */
  async moved(from: ThreadId, to: ThreadId): Promise<void> {
    await this.#writing;
    const said = await linesOf(this.#saidPath(from), SaidLine);
    const theirs = said.filter((line) => this.#holdsIn(from, line));
    if (theirs.length > 0) this.#keepOnceOpen(to, theirs);
    this.forgotten(from);
  }

  /** The chat was deleted. */
  forgotten(chat: ThreadId): void {
    this.#write(() => rm(this.#saidPath(chat), { force: true }));
  }

  /** Settles once all is written. */
  settled(): Promise<unknown> {
    return this.#writing;
  }

  #holdsIn(chat: ThreadId, line: SaidLine): boolean {
    return this.#seal.counts(null) || this.#seal.holds(saidText(chat, line), line.seal);
  }

  /** Whether words over this device are sealed: only a device's are, and only one that counts. */
  #seals(deviceId: string | null): boolean {
    return deviceId !== null && this.#seal.counts(deviceId);
  }

  #sealEntries(thread: WorkThreadId, entries: readonly WorkThreadEntry[]): void {
    const lines = entries.map((entry) => ({
      id: entry.id,
      seal: this.#seal.sign(entryText(thread, entry)),
    }));
    this.#write(() => append(this.#sealedPath(thread), lines));
  }

  /** Without a paired device there is no seal: such lines count until there is one. */
  #keepOnceOpen(chat: ThreadId, said: readonly Said[]): void {
    if (this.#seal.counts(null)) this.#keep(chat, said, () => "");
    else this.#seal.whenOpen(() => this.#keep(chat, said, (text) => this.#seal.sign(text)));
  }

  #keep(chat: ThreadId, said: readonly Said[], sealOn: (text: string) => string): void {
    const path = this.#saidPath(chat);
    const lines = said.map((each) => ({ ...each, seal: sealOn(saidText(chat, each)) }));
    this.#write(async () => {
      await append(path, lines);
      if ((await stat(path)).size <= MOST_BYTES) return;
      const all = await linesOf(path, SaidLine);
      await writeFileAtomic(path, jsonLines(all.slice(Math.ceil(all.length / 2))));
    });
  }

  #write(work: () => Promise<unknown>): void {
    this.#writing = this.#writing.then(work).catch((error: unknown) => {
      this.#logger?.warn("said.save_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }

  #sealedPath(thread: WorkThreadId): string {
    return join(this.#threads, `${thread}.jsonl`);
  }

  #saidPath(chat: ThreadId): string {
    return join(this.#chats, `${encodeURIComponent(chat)}.jsonl`);
  }
}

const jsonLines = (lines: readonly object[]): string =>
  lines.map((line) => `${JSON.stringify(line)}\n`).join("");

async function append(path: string, lines: readonly object[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await appendFile(path, jsonLines(lines), { mode: 0o600 });
}
