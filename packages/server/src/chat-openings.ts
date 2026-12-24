import type { StreamKey } from "@omp-app/contracts";
import type { AnswerOrder, AskedCall } from "./answer-order";

/** How long the events of a chat that opens wait for the read of its newest entries to be asked for. */
const ASKED_WITHIN_MS = 300;
/** How long they wait at most, from then on, for its answer. */
const ANSWERED_WITHIN_MS = 1_700;
/** An open whose events are not followed within this long is of a page that follows them some other way. */
const FOLLOWED_WITHIN_MS = 5_000;

interface Opening {
  /** The reads of its newest entries that are under way. */
  reads: number;
  /** Its events wait on the link. */
  waits: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/** The link's hold on one stream's events. */
export interface HeldEvents {
  readonly hold: (stream: StreamKey) => void;
  readonly release: (stream: StreamKey) => void;
}

/**
 * The chats one client is opening. A page asks for all of a chat at once: its open, its state, its newest entries and its
 * events from the start (`host.open-early`), and it keeps the events aside until the entries are in. The events were ready
 * first, all that the server still held of the running turn, and took the link: the open's own answer came one round trip
 * later than it could, the entries two (the owner's phone, Dec 24: 1.4 s where a round trip took 0.3).
 *
 * So while a chat opens its answers go first and its events wait, until its newest entries have gone out. From then on
 * its answers keep their place among its events (`AnswerOrder.chatOf`).
 */
export class ChatOpenings {
  readonly #order: AnswerOrder;
  readonly #events: HeldEvents;
  readonly #opening = new Map<StreamKey, Opening>();
  /** The reads of newest entries that count for a chat that opens. */
  readonly #reads = new Map<AskedCall, StreamKey>();

  constructor(order: AnswerOrder, events: HeldEvents) {
    this.#order = order;
    this.#events = events;
  }

  /** The client asked `call`; `follows` are the streams it follows. */
  asked(call: AskedCall, follows: ReadonlyMap<StreamKey, unknown>): void {
    const opens = this.#order.opens(call);
    // A chat followed already is taken up again after a lost link: its page shows its events as they come.
    if (opens !== undefined && !follows.has(opens) && !this.#opening.has(opens)) {
      this.#opening.set(opens, {
        reads: 0,
        waits: false,
        timer: this.#endsIn(opens, FOLLOWED_WITHIN_MS),
      });
      return;
    }
    if (this.#opening.size === 0 || !this.#order.readsNewest(call)) return;
    const stream = this.#order.chatOf(call, this.#opening);
    const opening = stream === undefined ? undefined : this.#opening.get(stream);
    if (stream === undefined || opening === undefined) return;
    opening.reads += 1;
    this.#reads.set(call, stream);
  }

  /** The client follows `stream` from now on, and gets its events from the start or only those it missed. */
  followed(stream: StreamKey, fromStart: boolean): void {
    const opening = this.#opening.get(stream);
    if (opening === undefined) return;
    if (!fromStart) {
      this.end(stream);
      return;
    }
    clearTimeout(opening.timer);
    opening.waits = true;
    this.#events.hold(stream);
    opening.timer = setTimeout(() => {
      if (opening.reads === 0) this.end(stream);
      else opening.timer = this.#endsIn(stream, ANSWERED_WITHIN_MS);
    }, ASKED_WITHIN_MS);
    opening.timer.unref?.();
  }

  /** The stream the answer to `call` must not overtake; none for a chat that opens. */
  behind(call: AskedCall, follows: ReadonlyMap<StreamKey, unknown>): StreamKey | undefined {
    if (this.#opening.size > 0 && this.#order.chatOf(call, this.#opening) !== undefined)
      return undefined;
    return this.#order.chatOf(call, follows);
  }

  /** `call` is through: its answer, or why there is none, went out. */
  answered(call: AskedCall, ok: boolean): void {
    const read = this.#reads.get(call);
    this.#reads.delete(call);
    if (read !== undefined) this.end(read);
    const opened = ok ? undefined : this.#order.opens(call);
    if (opened !== undefined) this.end(opened);
  }

  /** The chat is open, or left: its events go, and its answers keep their place among them. */
  end(stream: StreamKey): void {
    const opening = this.#opening.get(stream);
    if (opening === undefined) return;
    clearTimeout(opening.timer);
    this.#opening.delete(stream);
    if (opening.waits) this.#events.release(stream);
  }

  close(): void {
    for (const { timer } of this.#opening.values()) clearTimeout(timer);
    this.#opening.clear();
    this.#reads.clear();
  }

  #endsIn(stream: StreamKey, ms: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.end(stream), ms);
    timer.unref?.();
    return timer;
  }
}
