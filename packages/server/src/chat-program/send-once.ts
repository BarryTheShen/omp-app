import type { ChatHostError, PromptAnswer } from "@omp-app/contracts/chat-host";

/** The id a request was given by its page; undefined: none. */
export const sendIdOf = (params: unknown): string | undefined => {
  const { sendId } = (params ?? {}) as { readonly sendId?: unknown };
  return typeof sendId === "string" ? sendId : undefined;
};

/** How many messages a host remembers by the id their page gave them. */
const REMEMBERED = 512;

export type HostAnswer =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: ChatHostError };

/**
 * Takes a message once by the id its page gave it (`sendId`). The app sends one again when its answer did not come: its line
 * dropped, or the server was replaced with the answer on its way, which this chat lives through and that server's own memory
 * of it does not. A repeat gets the first one's answer under its own request's id; a first one that failed is forgotten, so
 * its repeat goes through. A Stop and a message taken out of the queue as well: their answer holds what they took out, which
 * is nowhere else.
 */
export class SendOnce {
  readonly #respond: (id: string, answer: HostAnswer) => void;
  readonly #taken = new Map<string, Promise<HostAnswer>>();
  /** The messages whose result is still to come, by the request's id. */
  readonly #open = new Map<string, string>();
  /** Who waits for the answer to a request, by the request's id. */
  readonly #waiting = new Map<string, (answer: HostAnswer) => void>();

  constructor(respond: (id: string, answer: HostAnswer) => void) {
    this.#respond = respond;
  }

  /** Whether this is a repeat of one taken. */
  isRepeat(sendId: string | undefined): boolean {
    return sendId !== undefined && this.#taken.has(sendId);
  }

  /** Runs a message's request, or answers it as the one it repeats was answered. */
  async take(id: string, sendId: string | undefined, run: () => Promise<void>): Promise<void> {
    if (sendId === undefined) return run();
    const first = this.#taken.get(sendId);
    if (first !== undefined) return this.#respond(id, await first);
    const { promise, resolve } = Promise.withResolvers<HostAnswer>();
    this.#taken.set(sendId, promise);
    this.#open.set(id, sendId);
    this.#waiting.set(id, (answer) => {
      if (!answer.ok) this.#taken.delete(sendId);
      if (!answer.ok || (answer.result as Partial<PromptAnswer> | null)?.resultFollows !== true)
        this.#open.delete(id);
      resolve(answer);
    });
    for (const oldest of this.#taken.keys()) {
      if (this.#taken.size <= REMEMBERED) break;
      this.#taken.delete(oldest);
    }
    await run();
  }

  /** A message's result was told (`prompt_result`): none follows a repeat of it, which would be waited for without end. */
  over(id: string): void {
    const sendId = this.#open.get(id);
    this.#open.delete(id);
    if (sendId === undefined || !this.#taken.has(sendId)) return;
    const result: PromptAnswer = { resultFollows: false };
    this.#taken.set(sendId, Promise.resolve({ ok: true, result }));
  }

  /** A request was answered: what repeats it gets the same. */
  answered(id: string, answer: HostAnswer): void {
    const waiting = this.#waiting.get(id);
    this.#waiting.delete(id);
    waiting?.(answer);
  }
}
