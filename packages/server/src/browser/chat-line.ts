import { OwnPages } from "./own-pages";
import { type Data, type RelayLine, type RelaySide, textOf } from "./relay-side";

/** A chat's call, as far as the door reads it. */
export interface CdpCall {
  readonly id?: number;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly sessionId?: string;
}

/**
 * Whether a chat's call goes on now. `wait`: later, as soon as it may; `no`: not at all. Both say why, in words for the
 * chat, which reads them as the error of its call.
 */
export type Verdict = "go" | { readonly wait: string } | { readonly no: string };

export interface ChatLineOptions {
  /** As the chat asked for the connection (`?claim=<tab>`). */
  readonly query: string;
  /** The relay its calls go to now; null while no browser is linked. */
  readonly side: () => RelaySide | null;
  readonly judge: (call: CdpCall) => Verdict;
  readonly isOwnPage: (url: string) => boolean;
  readonly toChat: (data: Data) => void;
  /** Ends the chat's connection: omp makes a new one at its next call, and finds its tab there again. */
  readonly end: () => void;
  /** A call was refused, for the log. */
  readonly refused?: (call: CdpCall, why: string) => void;
  readonly holdMs?: number;
}

interface Held {
  readonly data: Data;
  readonly call: CdpCall;
  readonly until: number;
}

/**
 * How long a call waits before the chat is told why: omp gives up on its own after 30 seconds, in words that name
 * neither the reason nor what to do.
 */
export const HOLD_MS = 20_000;
const LOOK_AGAIN_MS = 250;

function callOf(data: Data): CdpCall | null {
  try {
    const call: unknown = JSON.parse(textOf(data));
    return typeof (call as CdpCall | null)?.method === "string" ? (call as CdpCall) : null;
  } catch {
    return null;
  }
}

/**
 * One connection of a chat to the person's own browser. A call that may not go on yet (the browser is away, the person
 * is asked or uses the tab themselves) waits here, and with it what the chat calls on the same page after it; it goes
 * on by itself, or is refused in words once it waited long. The relay is joined with the first call that goes on.
 */
export class ChatLine {
  readonly #options: ChatLineOptions;
  #side: RelaySide | null = null;
  #relay: RelayLine | null = null;
  #pages: OwnPages | null = null;
  #held: Held[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;

  constructor(options: ChatLineOptions) {
    this.#options = options;
  }

  receive(data: Data): void {
    const call = callOf(data);
    // Not the protocol: the relay says so itself.
    if (call === null) {
      this.#pages?.fromChat(data);
      return;
    }
    if (!this.#held.some((held) => held.call.sessionId === call.sessionId)) {
      const verdict = this.#options.judge(call);
      if (verdict === "go") {
        this.#pass(data);
        return;
      }
      if ("no" in verdict) {
        this.#refuse(call, verdict.no);
        return;
      }
    }
    this.#held.push({ data, call, until: Date.now() + (this.#options.holdMs ?? HOLD_MS) });
    this.#lookSoon();
  }

  /** What held calls wait for may have come: each that may goes on now, in the order they came. */
  look(): void {
    const held = this.#held;
    this.#held = [];
    for (const each of held) {
      if (this.#closed) return;
      const { data, call, until } = each;
      if (this.#held.some((before) => before.call.sessionId === call.sessionId)) {
        this.#held.push(each);
        continue;
      }
      const verdict = this.#options.judge(call);
      if (verdict === "go") this.#pass(data);
      else if ("no" in verdict) this.#refuse(call, verdict.no);
      else if (Date.now() >= until) this.#refuse(call, verdict.wait);
      else this.#held.push(each);
    }
    this.#lookSoon();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#held = [];
    this.#relay?.close();
  }

  #lookSoon(): void {
    clearTimeout(this.#timer);
    if (this.#held.length > 0 && !this.#closed)
      this.#timer = setTimeout(() => this.look(), LOOK_AGAIN_MS);
  }

  #pass(data: Data): void {
    const side = this.#options.side();
    if (side !== null && side !== this.#side) {
      // Another browser than the one its tabs are in.
      if (this.#side !== null) {
        this.#options.end();
        return;
      }
      this.#side = side;
      const relay = side.open(this.#options.query, {
        receive: (answer) => {
          if (!this.#closed) this.#pages?.fromRelay(answer);
        },
        ended: () => {
          if (!this.#closed) this.#options.end();
        },
      });
      this.#relay = relay;
      this.#pages = new OwnPages({
        isOwn: this.#options.isOwnPage,
        toChat: this.#options.toChat,
        toRelay: (call) => relay.send(call),
      });
    }
    this.#pages?.fromChat(data);
  }

  #refuse(call: CdpCall, why: string): void {
    this.#options.refused?.(call, why);
    const { id, sessionId } = call;
    const error = { code: -32000, message: why };
    this.#options.toChat(JSON.stringify({ id, ...(sessionId && { sessionId }), error }));
  }
}
