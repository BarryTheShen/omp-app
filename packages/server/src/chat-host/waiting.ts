/**
 * Messages that come into a chat that is paused and at rest. omp began a turn for the first of them and held it before it
 * showed what the turn begins with: the message stood nowhere, only the device that sent it knew that one waits, and
 * nobody could take it back. They wait here instead, and stand in the chat's state and its queue reports as those in
 * omp's queue do. Each starts as it would have, once the chat goes on.
 */
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type { QueueSnapshot } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import type { QueuedImages, QueuedMessage } from "@omp-app/contracts/chat-host";

type QueueName = "steering" | "followUp";

interface WaitingMessage extends QueuedMessage {
  readonly queue: QueueName;
  /** Starts it in the chat that goes on; false when omp did not take it. */
  readonly start: () => Promise<boolean>;
  /** It was taken back. */
  readonly taken: () => void;
}

/** What the messages here need to know of the chat. */
export interface WaitingChat {
  readonly paused: () => boolean;
  readonly streams: () => boolean;
  /** What waits is another than before: the chat's viewers hear it. */
  readonly changed: () => void;
}

export class Waiting {
  readonly #chat: WaitingChat;
  #messages: readonly WaitingMessage[] = [];
  /** The one whose turn began: omp's now, but omp may prepare that turn for seconds before the chat shows it. */
  #beginning: WaitingMessage | undefined;
  #goesOn = false;

  constructor(chat: WaitingChat) {
    this.#chat = chat;
  }

  get size(): number {
    return this.#messages.length;
  }

  add(message: WaitingMessage): void {
    this.#messages = [...this.#messages, message];
    this.#chat.changed();
  }

  /** Takes one back, out of its queue. */
  take(text: string, queue: QueueName): QueuedMessage | undefined {
    const found = this.#left().find((each) => each.text === text && each.queue === queue);
    if (found !== undefined) this.#takeBack([found]);
    return found;
  }

  /** Takes all of them back. */
  clear(): Readonly<Record<QueueName, readonly QueuedMessage[]>> {
    const left = this.#left();
    if (left.length > 0) this.#takeBack(left);
    return {
      steering: left.filter(({ queue }) => queue === "steering"),
      followUp: left.filter(({ queue }) => queue === "followUp"),
    };
  }

  /** omp's queue, with these in it: behind the messages a reply took already, before the others, which came later. */
  with<Queue extends QueueSnapshot & { readonly images?: QueuedImages }>(queue: Queue): Queue {
    if (this.#messages.length === 0) return queue;
    const steering = this.#messages.filter((each) => each.queue === "steering");
    const followUp = this.#messages.filter((each) => each.queue === "followUp");
    const put = <Each>(of: readonly Each[], these: readonly Each[], at = 0): Each[] => [
      ...of.slice(0, at),
      ...these,
      ...of.slice(at),
    ];
    const pictures = ({ images }: WaitingMessage) => images ?? [];
    const pictured = queue.images !== undefined || this.#messages.some(({ images }) => images);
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

  /** The chat goes on: the first begins a turn, the others go into it. */
  async goOn(): Promise<void> {
    if (this.#goesOn) return;
    this.#goesOn = true;
    try {
      for (;;) {
        const next = this.#left()[0];
        // Paused again meanwhile, the rest wait on.
        if (next === undefined || this.#chat.paused()) return;
        if (this.#chat.streams()) {
          // omp's own queue has it next, and says so.
          this.#messages = this.#messages.filter((each) => each !== next);
          if (!(await next.start())) this.#chat.changed();
          continue;
        }
        this.#beginning = next;
        if (!(await next.start())) this.#shown(next);
      }
    } finally {
      this.#goesOn = false;
    }
  }

  /** The turn that began shows its message, or is over without it: it waits no longer. Call after the event was sent. */
  observe(event: AgentSessionEvent): void {
    if (event.type !== "message_start" && event.type !== "agent_end") return;
    if (this.#beginning !== undefined) this.#shown(this.#beginning);
  }

  #left(): readonly WaitingMessage[] {
    return this.#messages.filter((each) => each !== this.#beginning);
  }

  #shown(message: WaitingMessage): void {
    if (this.#beginning !== message) return;
    this.#beginning = undefined;
    this.#messages = this.#messages.filter((each) => each !== message);
    this.#chat.changed();
  }

  #takeBack(these: readonly WaitingMessage[]): void {
    this.#messages = this.#messages.filter((each) => !these.includes(each));
    this.#chat.changed();
    for (const each of these) each.taken();
  }
}
