/**
 * The wake-ups of the person's chats (`<app data>/wake-ups.json`), in the order they were set, and until when the times of
 * each were looked at.
 */
import { join } from "node:path";
import { ThreadId, WakeUp, type WakeUpId } from "@omp-app/contracts";
import { z } from "zod";
import { isZone } from "../agents/next-wake";
import type { Logger } from "../logging";
import { readKeptList, writeKept } from "../modules/A1/fs";

const KeptWakeUp = WakeUp.pick({
  id: true,
  days: true,
  at: true,
  zone: true,
  text: true,
  on: true,
  by: true,
  last: true,
  problem: true,
}).extend({
  chat: ThreadId,
  /** A time up to this one rings no more: it rang, or had passed when the wake-up was set. */
  seen: z.number(),
});
export type KeptWakeUp = z.infer<typeof KeptWakeUp>;

export interface WakeUpBookOptions {
  readonly appDataDir: string;
  readonly logger?: Logger;
}

export class WakeUpBook {
  readonly #path: string;
  readonly #logger: Logger | undefined;
  #list: readonly KeptWakeUp[] = [];
  #writing: Promise<void> | null = null;
  #dirty = false;

  private constructor({ appDataDir, logger }: WakeUpBookOptions) {
    this.#path = join(appDataDir, "wake-ups.json");
    this.#logger = logger;
  }

  static async open(options: WakeUpBookOptions): Promise<WakeUpBook> {
    const book = new WakeUpBook(options);
    const read = await readKeptList(book.#path, "wakeUps", (each) => {
      const kept = KeptWakeUp.safeParse(each).data;
      // One in a zone this computer does not know could stop all the others from ringing.
      return kept !== undefined && isZone(kept.zone) ? kept : undefined;
    });
    if (read.damaged) options.logger?.warn("wake_ups.some_not_read", { read: read.entries.length });
    book.#list = read.entries;
    return book;
  }

  list(): readonly KeptWakeUp[] {
    return this.#list;
  }

  of(chat: ThreadId): readonly KeptWakeUp[] {
    return this.#list.filter((each) => each.chat === chat);
  }

  get(id: WakeUpId): KeptWakeUp | undefined {
    return this.#list.find((each) => each.id === id);
  }

  /** Sets one, in the place of the one with its id. On disk once this returns. */
  put(wakeUp: KeptWakeUp): Promise<void> {
    this.#list =
      this.get(wakeUp.id) === undefined
        ? [...this.#list, wakeUp]
        : this.#list.map((each) => (each.id === wakeUp.id ? wakeUp : each));
    return this.#save();
  }

  /** Changes what the app keeps of one that may be gone by now. */
  note(
    id: WakeUpId,
    part: Partial<Pick<KeptWakeUp, "seen" | "last" | "on" | "problem">>,
  ): Promise<void> {
    const wakeUp = this.get(id);
    return wakeUp === undefined ? Promise.resolve() : this.put({ ...wakeUp, ...part });
  }

  remove(id: WakeUpId): Promise<void> {
    this.#list = this.#list.filter((each) => each.id !== id);
    return this.#save();
  }

  /** A chat goes on under another id. */
  move(from: ThreadId, to: ThreadId): Promise<void> {
    this.#list = this.#list.map((each) => (each.chat === from ? { ...each, chat: to } : each));
    return this.#save();
  }

  /** Writes the book as it is once the write under way is done: one after the other, the last one with everything. */
  #save(): Promise<void> {
    this.#dirty = true;
    this.#writing ??= (async () => {
      while (this.#dirty) {
        this.#dirty = false;
        await writeKept(this.#path, { wakeUps: this.#list }).catch((error: unknown) =>
          this.#logger?.warn("wake_ups.not_saved", { error: String(error) }),
        );
      }
      this.#writing = null;
    })();
    return this.#writing;
  }
}
