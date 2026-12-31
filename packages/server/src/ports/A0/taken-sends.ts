import { z } from "zod";
import { readKept, writeKept } from "../../modules/A1/fs";

/** How many sends are remembered, across chats. A client sends one again within a day; later it goes back to its box. */
export const REMEMBERED_SENDS = 512;

/** A client gives a send up after a day, by its own clock. What a Stop or an Edit handed back has its pictures in it. */
const KEPT_FOR_MS = 26 * 60 * 60_000;

/** When a page first sent this, by its own clock (epoch ms), as its id says (`newSendId` of the apps); null: it does not. */
export function sentAt(sendId: string): number | null {
  const [, at] = /^send-([0-9a-z]{8})-/.exec(sendId) ?? [];
  return at === undefined ? null : Number.parseInt(at, 36);
}

const Kept = z.object({
  version: z.literal(1),
  sends: z.array(z.object({ id: z.string(), answer: z.unknown() })),
});

/**
 * The messages taken lately, by the id each was sent with (`sendId`), and what was answered: one sent again is not said
 * again. A client sends one again when it did not hear the answer, also when it is opened the next time, hours later. The
 * server and the chat's omp, which know it from memory, may both have been started again by then, and the chat had the
 * message twice, with a reply to each. So the answers are in a file of the app's data too, where there is one (`file`).
 */
export class TakenSends {
  readonly #file: string | undefined;
  readonly #safe: () => Promise<void>;
  readonly #onFailed: (error: unknown) => void;
  /** Each send and its answer, one still to come included; the oldest first. */
  readonly #answers = new Map<string, Promise<unknown>>();
  /** Those answered, as the file holds them. */
  #answered: { readonly id: string; readonly answer?: unknown }[] = [];
  /** What an earlier server kept is still being read. */
  #reading: Promise<void> | undefined;
  #writing: Promise<void> | undefined;
  #changed = false;

  /** `safe`: settles once the messages taken so far are kept; only then may one be said to be here (`WaitingMessages`). */
  constructor(
    file: string | undefined,
    safe: () => Promise<void>,
    onFailed: (error: unknown) => void,
  ) {
    this.#file = file;
    this.#safe = safe;
    this.#onFailed = onFailed;
    if (file !== undefined)
      this.#reading = this.#read(file).finally(() => {
        this.#reading = undefined;
      });
  }

  async #read(file: string): Promise<void> {
    try {
      const kept = await readKept(file, null, (saved) => Kept.parse(saved));
      this.#answered = kept?.sends ?? [];
      for (const { id, answer } of this.#answered) this.#answers.set(id, Promise.resolve(answer));
    } catch (error) {
      this.#onFailed(error);
    }
  }

  /**
   * Sends one; a repeat of it gets the first one's answer (`repeated` hears of it). One that failed is forgotten. `kept`:
   * for the servers after this one too.
   */
  once(
    id: string,
    send: () => Promise<unknown>,
    repeated: () => void,
    kept = true,
  ): Promise<unknown> {
    if (this.#reading !== undefined)
      return this.#reading.then(() => this.once(id, send, repeated, kept));
    const known = this.#answers.get(id);
    if (known !== undefined) {
      repeated();
      return known;
    }
    const answer = send();
    this.#answers.set(id, answer);
    for (const oldest of this.#answers.keys()) {
      if (this.#answers.size <= REMEMBERED_SENDS) break;
      this.#answers.delete(oldest);
    }
    answer.then(
      (value) => {
        if (kept) this.#keep(id, value);
      },
      () => {
        if (this.#answers.get(id) === answer) this.#answers.delete(id);
      },
    );
    return answer;
  }

  /** Settles once all is written. */
  async written(): Promise<void> {
    await this.#writing;
  }

  #keep(id: string, answer: unknown): void {
    if (this.#file === undefined) return;
    const since = Date.now() - KEPT_FOR_MS;
    this.#answered = [...this.#answered, { id, answer }]
      .filter((send) => (sentAt(send.id) ?? since) >= since)
      .slice(-REMEMBERED_SENDS);
    this.#changed = true;
    this.#writing ??= this.#write(this.#file);
  }

  async #write(file: string): Promise<void> {
    while (this.#changed) {
      this.#changed = false;
      const sends = this.#answered;
      try {
        await this.#safe();
        await writeKept(file, { version: 1, sends });
      } catch (error) {
        this.#onFailed(error);
      }
    }
    // In the same moment the loop saw no more: what is kept from now on starts a write of its own.
    this.#writing = undefined;
  }
}
