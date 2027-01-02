import { OwnPages } from "./own-pages";
import { type Data, type RelayLine, type RelaySide, textOf } from "./relay-side";

/** A chat's call, as far as the door reads it. */
export interface CdpCall {
  readonly id?: number;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly sessionId?: string;
}

/** A call as it is judged. */
export interface Asked {
  readonly call: CdpCall;
  /** The tab it is for (`tabOf`); null for the browser as a whole. */
  readonly tab: string | null;
  /** It is for a frame of another site in the tab, which the app itself cannot look into. */
  readonly framed: boolean;
  /** omp makes it by itself on every connection: it says nothing of what the chat wants. */
  readonly connects: boolean;
  /** It was held here before now. */
  readonly waited: boolean;
}

/** A call may not go on yet: why, in words for the chat, and what it waits for. */
export interface Wait {
  readonly wait: string;
  readonly for: "answer" | "browser" | "tab";
}

/** Whether a chat's call goes on now, later or not at all; the chat reads why as the error of its call. */
export type Verdict = "go" | Wait | { readonly no: string };

/** Called with the answer of a call that went on; `read` parses it, which a picture's is too big for unasked. */
export type Answered = (read: () => { readonly result?: Record<string, unknown> }) => void;

export interface ChatLineOptions {
  /** As the chat asked for the connection (`?claim=<tab>`). */
  readonly query: string;
  /** The relay its calls go to now; null while no browser is linked. */
  readonly side: () => RelaySide | null;
  readonly judge: (asked: Asked) => Verdict;
  /** Whether the chat hears what happens in the browser: not while the person has taken it over. */
  readonly hears: () => boolean;
  /** Whether the chat is at work: what it runs may call again at any moment. */
  readonly works: () => boolean;
  readonly ownOrigins: () => readonly string[];
  readonly toChat: (data: Data) => void;
  /** Ends the chat's connection: omp makes a new one at its next call, and finds its tab there again. */
  readonly end: () => void;
  /** A call waited long and was refused: the chat knows by now what for. */
  readonly gaveUp?: (wait: Wait) => void;
  /** A call goes to the browser now. */
  readonly went?: (asked: Asked) => Answered | undefined;
  /** A call was refused, for the log. */
  readonly refused?: (call: Pick<CdpCall, "method">, why: string) => void;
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
/** What omp calls on each connection, before the chat does anything there. */
const CONNECTING: ReadonlySet<string> = new Set([
  "Target.getBrowserContexts",
  "Target.setDiscoverTargets",
  "Target.setAutoAttach",
  "Runtime.runIfWaitingForDebugger",
  "OMP.armDownloads",
]);
/** The calls that name the tab they are for, also on a page's session: the relay then does as they say. */
const NAMES_TAB: ReadonlySet<string> = new Set([
  "Target.activateTarget",
  "Target.attachToTarget",
  "Target.closeTarget",
  "Target.getTargetInfo",
]);
/** What a chat hears all the same: a call under way may wait for it, and it tells nothing of what the person does. */
const LOADS =
  /^Page\.(lifecycleEvent|loadEventFired|domContentEventFired|frame(Started|Stopped)Loading)$/;
/** What says which pages and frames are there. */
const PLACES =
  /^(Target\.|Page\.(frame|navigatedWithinDocument)|Runtime\.executionContext|Inspector\.)/;
/** More than this was not for a call that waits. */
const MEANWHILE_MAX = 1_000;
/** An answer of the relay, by its number, which comes first. */
const ANSWER = /^\{"id":(\d+)/;
const numberOf = (answer: Data): number =>
  Number(ANSWER.exec(textOf(answer.slice(0, 24) as Data))?.[1]);

/** A tab's own part of the relay's names for it: the tab and its page are two targets of one tab. */
export const tabOf = (target: unknown): string | null =>
  typeof target === "string" ? (/^(?:TAB|PAGE)(.+)$/.exec(target)?.[1] ?? null) : null;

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
  /** The calls under way whose answer somebody waits for besides the chat. */
  readonly #followed = new Map<number, Answered>();
  /** Where the tabs went while the chat heard nothing, of each only where it is now; null: nothing was kept from it. */
  #meanwhile: Map<string, string> | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** It had the relay and has it no more (`leave`). */
  #left = false;
  #closed = false;

  constructor(options: ChatLineOptions) {
    this.#options = options;
  }

  receive(data: Data): void {
    const call = callOf(data);
    // Not the protocol: the relay says so itself.
    if (call === null) {
      this.#pages?.fromChat(textOf(data));
      return;
    }
    if (!this.#held.some((held) => held.call.sessionId === call.sessionId)) {
      const asked = this.#asked(call, false);
      const verdict = this.#options.judge(asked);
      if (verdict === "go") {
        this.#pass(data, asked);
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

  /**
   * The chat may not use the browser any more: it hears nothing of it from now on. What it still waits for from there is
   * answered with the reason, and the connection stays, so that its next call reads the reason too.
   */
  leave(why: string): void {
    if (this.#relay === null || this.#left) return;
    this.#left = true;
    this.#relay.close();
    for (const call of this.#pages?.calls() ?? []) this.#refuse(call, why);
  }

  /** What held calls wait for may have come: each that may goes on now, in the order they came. */
  look(): void {
    if (this.#meanwhile !== null && this.#options.hears()) this.#hearsAgain();
    const held = this.#held;
    this.#held = [];
    for (const each of held) {
      if (this.#closed) return;
      const { data, call, until } = each;
      if (this.#held.some((before) => before.call.sessionId === call.sessionId)) {
        this.#held.push(each);
        continue;
      }
      const asked = this.#asked(call, true);
      const verdict = this.#options.judge(asked);
      if (verdict === "go") this.#pass(data, asked);
      else if ("no" in verdict) this.#refuse(call, verdict.no);
      else if (Date.now() >= until) {
        this.#refuse(call, verdict.wait);
        this.#options.gaveUp?.(verdict);
      } else this.#held.push(each);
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

  #asked(call: CdpCall, waited: boolean): Asked {
    const { method, params, sessionId } = call;
    const named = sessionId === undefined || NAMES_TAB.has(method) ? tabOf(params?.targetId) : null;
    const tab =
      named ?? (sessionId === undefined ? null : tabOf(this.#pages?.tabOf(sessionId) ?? null));
    const framed = sessionId !== undefined && this.#pages?.inFrame(sessionId) === true;
    return { call, tab, framed, connects: CONNECTING.has(method), waited };
  }

  #pass(data: Data, asked: Asked): void {
    // Allowed again: what omp knows of its tabs is of before.
    if (this.#left) {
      this.#options.end();
      return;
    }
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
          if (this.#closed || this.#left) return;
          if (this.#followed.size > 0) this.#answered(answer);
          this.#pages?.fromRelay(textOf(answer));
        },
        ended: () => {
          if (!this.#closed && !this.#left) this.#options.end();
        },
      });
      this.#relay = relay;
      this.#pages = new OwnPages({
        origins: this.#options.ownOrigins,
        toChat: (message) => this.#tell(message),
        toRelay: (message) => relay.send(message),
      });
    }
    const answered = this.#options.went?.(asked);
    if (answered !== undefined && asked.call.id !== undefined)
      this.#followed.set(asked.call.id, answered);
    this.#pages?.fromChat(textOf(data));
  }

  #tell(message: string): void {
    if (this.#options.hears()) {
      if (this.#meanwhile !== null) this.#hearsAgain();
      this.#options.toChat(message);
      return;
    }
    const { id, method = "", params } = JSON.parse(message) as Partial<CdpCall>;
    if (id !== undefined || LOADS.test(method)) {
      this.#options.toChat(message);
      return;
    }
    this.#meanwhile ??= new Map();
    const { size } = this.#meanwhile;
    if (!PLACES.test(method) || size >= MEANWHILE_MAX) return;
    const { targetId } = (params?.targetInfo ?? {}) as { targetId?: string };
    const key = method === "Target.targetInfoChanged" ? `${targetId}` : `${size} ${method}`;
    this.#meanwhile.delete(key);
    this.#meanwhile.set(key, message);
  }

  /**
   * The chat has the browser again. Its connection ends, so that it looks anew and never hears what the person did; but
   * what it runs just now would fail with it, and is told where the tabs are by now instead.
   */
  #hearsAgain(): void {
    const meanwhile = this.#meanwhile;
    this.#meanwhile = null;
    if (meanwhile === null) return;
    const waits = this.#held.length > 0 || (this.#pages?.calls().length ?? 0) > 0;
    if ((waits || this.#options.works()) && meanwhile.size < MEANWHILE_MAX)
      for (const message of meanwhile.values()) this.#options.toChat(message);
    else this.#options.end();
  }

  #answered(data: Data): void {
    const id = numberOf(data);
    const answered = this.#followed.get(id);
    this.#followed.delete(id);
    answered?.(() => JSON.parse(textOf(data)));
  }

  #refuse(call: Pick<CdpCall, "id" | "method" | "sessionId">, why: string): void {
    this.#options.refused?.(call, why);
    const { id, sessionId } = call;
    const error = { code: -32000, message: why };
    this.#options.toChat(JSON.stringify({ id, ...(sessionId && { sessionId }), error }));
  }
}
