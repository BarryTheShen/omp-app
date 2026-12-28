import { appendFile, readFile, stat } from "node:fs/promises";
import { writeFileAtomic } from "../../modules/A1/fs/atomic-file";
import { WallFile } from "./spec";

/** The days an agent's dollars are for. */
export const SPENT_WITHIN_MS = 7 * 24 * 60 * 60_000;

interface Spent {
  readonly at: number;
  readonly chat: string;
  readonly dollars: number;
}

/**
 * What an agent's chats use of the models, in dollars by their prices: a line for each answer (when, whose, how much). The
 * walls' keepers write it, as every answer goes through their hands, and no agent can reach it.
 */
export class SpentBook {
  readonly #file: string;
  #lines: Spent[] = [];
  #read = 0;
  #looking: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  /** Takes in what was written since the last look. */
  look(): Promise<void> {
    // One that failed is its caller's: the next look starts anew from where the last good one ended.
    const before = this.#looking.catch(() => undefined);
    this.#looking = before.then(async () => {
      const size = (await stat(this.#file).catch(() => null))?.size ?? 0;
      if (size < this.#read) {
        this.#read = 0;
        this.#lines = [];
      }
      if (size === this.#read) return;
      const text = await Bun.file(this.#file).slice(this.#read, size).text();
      // A line that is being written is for the next look.
      const whole = text.slice(0, text.lastIndexOf("\n") + 1);
      this.#read += Buffer.byteLength(whole);
      for (const line of whole.split("\n")) {
        const [at, chat = "", dollars] = line.split(" ");
        if (Number(dollars) > 0)
          this.#lines.push({ at: Number(at), chat, dollars: Number(dollars) });
      }
    });
    return this.#looking;
  }

  /** All of the last seven days, by the last look. */
  week(now: number): number {
    return sumOf(this.#lines.filter(({ at }) => at > now - SPENT_WITHIN_MS));
  }

  /** All of one chat's that is still in the book. */
  of(chat: string): number {
    return sumOf(this.#lines.filter((each) => each.chat === chat));
  }

  /** Drops what no sum of seven days needs, at a server's start; each job keeps its own. */
  async forget(now: number): Promise<void> {
    await this.look();
    const kept = this.#lines.filter(({ at }) => at > now - 2 * SPENT_WITHIN_MS);
    if (kept.length === this.#lines.length) return;
    await writeFileAtomic(this.#file, kept.map(lineOf).join(""));
  }
}

const sumOf = (lines: readonly Spent[]): number =>
  lines.reduce((sum, { dollars }) => sum + dollars, 0);
const lineOf = ({ at, chat, dollars }: Spent): string => `${at} ${chat} ${dollars}\n`;

/** The keeper's side: writes down what its chat uses, and knows when the agent has nothing left. */
export class Purse {
  readonly #wallFile: string;
  readonly #file: string;
  readonly #book: SpentBook;
  /** The dollars the agent's page allows for seven days, as it says now; null: no end. */
  readonly #allowed: () => Promise<number | null>;
  #chat: string | undefined;
  #writing: Promise<void> = Promise.resolve();
  /** What is not in the book yet: a new chat gets its id a moment after it began. */
  #due: { readonly at: number; readonly dollars: number }[] = [];

  constructor(wallFile: string, { spent, chat }: WallFile, allowed: () => Promise<number | null>) {
    this.#wallFile = wallFile;
    this.#file = spent;
    this.#book = new SpentBook(spent);
    this.#allowed = allowed;
    this.#chat = chat;
  }

  async isEmpty(): Promise<boolean> {
    const allowed = await this.#allowed();
    if (allowed === null) return false;
    await this.#writing;
    await this.#book.look();
    const due = this.#due.reduce((sum, { dollars }) => sum + dollars, 0);
    return this.#book.week(Date.now()) + due >= allowed;
  }

  /** One answer's price. */
  pay(dollars: number): void {
    if (!(dollars > 0)) return;
    this.#due.push({ at: Date.now(), dollars });
    this.#writing = this.#writing.then(() => this.#write()).catch(() => undefined);
  }

  /** The last line's end. */
  written(): Promise<void> {
    return this.#writing;
  }

  async #write(): Promise<void> {
    // The server writes a new chat's id into the wall's file once the chat has it.
    this.#chat ??= WallFile.parse(JSON.parse(await readFile(this.#wallFile, "utf8"))).chat;
    const chat = this.#chat;
    if (chat === undefined) return;
    const due = [...this.#due];
    await appendFile(this.#file, due.map((each) => lineOf({ ...each, chat })).join(""), {
      mode: 0o600,
    });
    this.#due.splice(0, due.length);
  }
}
