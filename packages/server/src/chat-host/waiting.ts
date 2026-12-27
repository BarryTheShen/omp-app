/**
 * Messages that come into a chat that is paused and at rest. omp began a turn for the first of them and held it before it
 * showed what the turn begins with: the message stood nowhere, only the device that sent it knew that one waits, and
 * nobody could take it back. They wait here instead, and stand in the chat's state and its queue reports as those in
 * omp's queue do. Each starts as it would have, once the chat goes on; one that omp then refuses waits on.
 */
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type { QueueSnapshot } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import { SKILL_PROMPT_MESSAGE_TYPE } from "@oh-my-pi/pi-coding-agent/session/messages";
import type { QueuedImages, QueuedMessage } from "@omp-app/contracts/chat-host";

type QueueName = "steering" | "followUp";

/** How omp was done with a message: a command of an extension answered it, omp refused it, or neither. */
export type Done = "answered" | "refused" | "done";

interface WaitingMessage extends QueuedMessage {
  readonly queue: QueueName;
  /**
   * Gives it to omp in the chat that goes on; resolves once omp took or refused it. `done` is to be called once omp is done
   * with it, its turn included, and says whether the message waits on here: then its result is still owed.
   */
  readonly start: (done: (how: Done) => boolean) => Promise<void>;
  /** It was taken back. */
  readonly taken: () => void;
}

/** What the messages here need to know of the chat. */
export interface WaitingChat {
  readonly paused: () => boolean;
  readonly pause: () => void;
  readonly streams: () => boolean;
  /** Whether omp has it in its own queue. */
  readonly queued: (message: WaitingMessage) => boolean;
  /** Takes it out of omp's own queue; false when it is not there any more. */
  readonly takeQueued: (message: WaitingMessage) => boolean;
  /** What waits is another than before: the chat's viewers hear it. */
  readonly changed: () => void;
}

interface Entry {
  readonly message: WaitingMessage;
  /**
   * - `waits`: here.
   * - `begins`: omp prepares its turn, for seconds at times, before the chat shows it. Never two at once.
   * - `stopped`: that turn is being stopped.
   * - `goes`: on its way into omp's own queue.
   * - `queued`: there, behind a turn that `begins`. Should omp refuse that one, this one comes back.
   */
  at: "waits" | "begins" | "stopped" | "goes" | "queued";
}

export class Waiting {
  readonly #chat: WaitingChat;
  /** In the order they came, which they keep. */
  #entries: readonly Entry[] = [];
  #goesOn = false;
  /** omp is done with the one that `begins`. */
  #turnDone: Promise<void> = Promise.resolve();

  constructor(chat: WaitingChat) {
    this.#chat = chat;
  }

  get size(): number {
    return this.#shown().length;
  }

  add(message: WaitingMessage): void {
    this.#entries = [...this.#entries, { message, at: "waits" }];
    this.#chat.changed();
  }

  /** Takes one back, out of its queue. */
  take(text: string, queue: QueueName): QueuedMessage | undefined {
    const found = this.#entries.find(
      ({ at, message }) => at === "waits" && message.text === text && message.queue === queue,
    );
    if (found !== undefined) this.#takeBack([found]);
    return found?.message;
  }

  /** Takes all of them back, for a stop. What omp has in its queue it gives back itself. */
  clear(): Readonly<Record<QueueName, readonly QueuedMessage[]>> {
    const left = this.#entries.filter(({ at }) => at === "waits");
    const turn = this.#turn();
    if (turn !== undefined) turn.at = "stopped";
    this.#entries = this.#entries.filter(({ at }) => at !== "queued");
    if (left.length > 0) this.#takeBack(left);
    const of = (name: QueueName) =>
      left.flatMap(({ message }) => (message.queue === name ? [message] : []));
    return { steering: of("steering"), followUp: of("followUp") };
  }

  /** The one whose turn a stop ended before the chat showed it. */
  stopped(): readonly QueuedMessage[] {
    const stopped = this.#entries.filter(({ at }) => at === "stopped");
    this.#drop(...stopped);
    return stopped.map(({ message }) => message);
  }

  /** omp's queue, with these in it: behind the messages a reply took already, before the others, which came later. */
  with<Queue extends QueueSnapshot & { readonly images?: QueuedImages }>(queue: Queue): Queue {
    const messages = this.#shown();
    if (messages.length === 0) return queue;
    const steering = messages.filter((each) => each.queue === "steering");
    const followUp = messages.filter((each) => each.queue === "followUp");
    const put = <Each>(of: readonly Each[], these: readonly Each[], at = 0): Each[] => [
      ...of.slice(0, at),
      ...these,
      ...of.slice(at),
    ];
    const pictures = ({ images }: WaitingMessage) => images ?? [];
    const pictured = queue.images !== undefined || messages.some(({ images }) => images);
    return {
      ...queue,
      steering: put(
        queue.steering,
        steering.map(({ text }) => text),
        queue.liveSteered,
      ),
      followUp: put(
        queue.followUp,
        followUp.map(({ text }) => text),
      ),
      ...(queue.richText === undefined
        ? {}
        : {
            richText: {
              steering: put(
                queue.richText.steering,
                steering.map(() => undefined),
                queue.liveSteered,
              ),
              followUp: put(
                queue.richText.followUp,
                followUp.map(() => undefined),
              ),
            },
          }),
      ...(pictured
        ? {
            images: {
              steering: put(
                queue.images?.steering ?? queue.steering.map(() => []),
                steering.map(pictures),
                queue.liveSteered,
              ),
              followUp: put(
                queue.images?.followUp ?? queue.followUp.map(() => []),
                followUp.map(pictures),
              ),
            },
          }
        : {}),
    };
  }

  /**
   * The chat goes on: the first begins a turn, the others go into it. One that omp refuses, as when nobody is signed in to
   * the model's provider any more, waits on, and with it those behind it, which omp would refuse next: the chat is paused
   * again.
   */
  async goOn(): Promise<void> {
    if (this.#goesOn) return;
    this.#goesOn = true;
    try {
      for (;;) {
        const next = this.#entries.find(({ at }) => at === "waits");
        // Paused again meanwhile, the rest wait on.
        if (next === undefined || this.#chat.paused()) return;
        const turn = this.#turn();
        if (this.#chat.streams()) {
          next.at = "goes";
          await next.message.start((how) => this.#done(next, how));
          this.#wentIn(next, turn);
        } else if (turn === undefined) {
          const { promise, resolve } = Promise.withResolvers<void>();
          this.#turnDone = promise;
          next.at = "begins";
          await next.message.start((how) => {
            resolve();
            return this.#done(next, how);
          });
        } else {
          // A command that takes its time: the next comes after it.
          await this.#turnDone;
        }
      }
    } finally {
      this.#goesOn = false;
    }
  }

  /** The turn that began shows its message, which waits no longer. Call after the event was sent. */
  observe(event: AgentSessionEvent): void {
    if (event.type !== "message_start") return;
    const { message } = event;
    if (
      message.role !== "user" &&
      !(message.role === "custom" && message.customType === SKILL_PROMPT_MESSAGE_TYPE)
    )
      return;
    // Nor can omp refuse those behind it any more.
    this.#drop(
      ...this.#entries.filter(({ at }) => at === "begins" || at === "stopped" || at === "queued"),
    );
  }

  #turn(): Entry | undefined {
    return this.#entries.find(({ at }) => at === "begins");
  }

  /** What stands here for the chat's viewers: the rest is in omp's queue, or on its way there. */
  #shown(): readonly WaitingMessage[] {
    return this.#entries.flatMap(({ at, message }) =>
      at === "waits" || at === "begins" ? [message] : [],
    );
  }

  /** One went into omp's own queue, behind the turn that began when it left. */
  #wentIn(entry: Entry, turn: Entry | undefined): void {
    if (entry.at !== "goes") return;
    entry.at = "queued";
    if (turn === undefined || !this.#entries.includes(turn)) this.#drop(entry);
    else if (turn.at === "waits") this.#waitOn(turn);
  }

  /** omp is done with one; true when that one waits on. */
  #done(entry: Entry, how: Done): boolean {
    // The chat shows it by now.
    if (!this.#entries.includes(entry)) return false;
    // Stopped, or in omp's queue.
    if (entry.at !== "begins" && !(entry.at === "goes" && how === "refused")) return false;
    // A run that began by itself meanwhile may have it in its queue.
    if (how === "answered" || (how === "done" && this.#chat.queued(entry.message))) {
      this.#drop(entry);
      return false;
    }
    this.#waitOn(entry);
    return true;
  }

  #waitOn(refused: Entry): void {
    refused.at = "waits";
    const behind = this.#entries.filter(({ at }) => at === "queued");
    for (const each of behind) if (this.#chat.takeQueued(each.message)) each.at = "waits";
    this.#entries = this.#entries.filter(({ at }) => at !== "queued");
    this.#chat.pause();
    this.#chat.changed();
  }

  #drop(...entries: readonly Entry[]): void {
    if (entries.length === 0) return;
    this.#entries = this.#entries.filter((each) => !entries.includes(each));
    this.#chat.changed();
  }

  #takeBack(entries: readonly Entry[]): void {
    this.#drop(...entries);
    for (const { message } of entries) message.taken();
  }
}
