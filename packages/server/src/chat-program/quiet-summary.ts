/**
 * Has a persistent agent that has gone quiet with much in it summed up (`summarise_when_quiet`), for a harness that has no
 * such way of its own; omp's is `chat-host/quiet-summary.ts`. A provider forgets what it has read of a chat within the hour,
 * and the next message then has all of it read anew: half a million tokens for one line of news.
 *
 * It waits until that hour is over. A summary made sooner would save nothing: for these harnesses it reads the chat anew as
 * well, and until then the next message costs little.
 */
import type { SummariseWhenQuietParams } from "@omp-app/contracts/chat-host";
import type { ChatMethods } from "./frame";

const LOOK_MS = 60_000;
const QUIET_MS = 60 * LOOK_MS;
/** One that came to nothing is tried once more in the same quiet time. */
const TRIES = 2;

export interface QuietChat {
  /** Nothing runs or waits in it, and it is not paused. */
  readonly idle: () => boolean;
  /** When the last thing was said in it, epoch ms; undefined: nothing was. */
  readonly saidAt: () => number | undefined;
  /** How many tokens it holds; undefined: nobody knows. */
  readonly holds: () => number | undefined;
  /** Sums it up; fails where that came to nothing. */
  readonly sumUp: () => Promise<void>;
  readonly log: (line: string) => void;
}

export class QuietSummary {
  readonly #chat: QuietChat;
  #when: SummariseWhenQuietParams = { above: null };
  #timer: ReturnType<typeof setInterval> | undefined;
  /** The quiet time tried last, by when it began, and how often. */
  #tried = { since: 0, times: 0 };
  #running = false;

  constructor(chat: QuietChat) {
    this.#chat = chat;
  }

  readonly methods = {
    summarise_when_quiet: async (when) => {
      this.end();
      this.#when = when;
      if (when.above !== null)
        this.#timer = setInterval(
          () => void this.#look(),
          Math.min(LOOK_MS, when.quietMs ?? LOOK_MS),
        );
      return {};
    },
  } satisfies ChatMethods;

  end(): void {
    clearInterval(this.#timer);
  }

  async #look(): Promise<void> {
    const { idle, saidAt, holds, sumUp, log } = this.#chat;
    const { above, quietMs = QUIET_MS } = this.#when;
    const since = saidAt();
    if (this.#running || above === null || since === undefined) return;
    if (Date.now() - since < quietMs || !idle() || (holds() ?? 0) <= above) return;
    if (this.#tried.since !== since) this.#tried = { since, times: 0 };
    if (this.#tried.times >= TRIES) return;
    this.#tried.times += 1;
    this.#running = true;
    try {
      await sumUp();
    } catch (error) {
      log(`quiet summary failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.#running = false;
    }
  }
}
