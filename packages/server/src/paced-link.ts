import type { ServerFrame, StreamKey } from "@omp-app/contracts";
import { eventOf, isWhole, joinedUpdate } from "./event-pieces";

type EventFrame = Extract<ServerFrame, { type: "event" }>;

/** How much of the chats' events waits on the line beyond what fills it: an answer is behind at most this much of them. */
const QUEUE_MS = 400;
/** What may be on its way before the link is known: it doubles with each round trip, as TCP's own start does. */
const START_BYTES = 24 * 1024;
const LEAST_BYTES = 12 * 1024;
const MOST_BYTES = 8 * 1024 * 1024;
/**
 * Answers are what the person waits for. They are not held for one another: a page's start answers, given out one round
 * trip after the other, took 20 s on a line that loses packets, and 8 s all at once (Dec 22). Only past this much, or
 * this long at the link's speed, does the next one wait here, where a small one can still pass it.
 */
const ANSWERS_BYTES = 128 * 1024;
const ANSWERS_MS = 1_500;
/** A lost packet makes one round trip slow and says little of the link: its best of this long counts. */
const RATE_FOR_MS = 8_000;
/** Nothing sent for this long: a ping then meets no queue, and its round trip is the link's own. */
const IDLE_MS = 1_000;
/** However many answers wait, one of the chats' events goes at least this often. */
const STARVED_MS = 3_000;
/** A client that never answers a ping cannot be paced: it gets everything at once, as before. */
const UNANSWERED_MS = 45_000;
/**
 * A link that has answered nothing for this long stands still, as that of a phone iOS froze behind other apps, whose
 * socket stays open. No event of a chat goes on it until it answers, and of those that wait, more than these few are let
 * go of. The app took them one by one when it was back, half an hour of a busy chat in a thousand frames, and an iPhone
 * drew nothing for 3 s (Dec 26); with one sent now and then in between, each told of a gap of its own, and it read the
 * chat again 56 times (Dec 27). It reads the chat again once, in one answer.
 */
const STANDS_STILL_MS = 20_000;
const FEW_FRAMES = 32;
/** A ping follows what is sent at least this often, however much room there is: its silence shows a link that stands still. */
const PING_WITHIN_MS = 5_000;
/** On a link that carries, only too little: more than the hub keeps for a client that comes back (`replay.ts`). */
const MOST_FRAMES = 256;

/** The chats' own events: the only traffic heavy enough to hold a link. */
const CHAT_STREAMS = "A0.chatSession/event/";
/** The pictures of the app's own browser: only the newest is worth anything. */
const PICTURES = "A0.browser/frame/";

export interface PacedLinkOptions {
  /** Writes a frame, which waited `waitedMs` for its turn, and answers its size; throws once the connection closed. */
  readonly write: (frame: ServerFrame, waitedMs: number) => number;
  /** Sends a WebSocket ping carrying `id`, which every client answers by itself. */
  readonly ping: (id: string) => void;
  readonly now?: () => number;
}

interface Picture {
  readonly frame: EventFrame;
  readonly at: number;
}

interface Waiting {
  frame: ServerFrame;
  readonly at: number;
}

/** What a full link carried between a ping and its answer, in bytes a millisecond. */
interface Rate {
  readonly at: number;
  readonly rate: number;
}

/** A ping on its way: once it is answered, everything sent before it has arrived. */
interface Mark {
  readonly id: string;
  /** All that was sent when it went, and how much of that was still on its way in front of it. */
  readonly sent: number;
  readonly behind: number;
  readonly at: number;
  /** Whether frames waited for room since the mark before: only then its time says what the link can take. */
  readonly full: boolean;
  /** Whether nothing had been sent for a while: only then its time is the link's own. */
  readonly idle: boolean;
  /** The newest event of each chat sent since the mark before. */
  readonly chats: ReadonlyMap<StreamKey, number>;
}

/** How far a chat is on a link: its events that wait here, and the newest that was sent and that has arrived. */
export interface StreamPlace {
  /** The client follows the chat, and is owed every event after this one; null: it does not. */
  readonly from: number | null;
  readonly waiting: number;
  readonly sent: number;
  readonly arrived: number;
}

/**
 * One client's link, never given more than it carries. The server used to hand every frame to the socket at once: over
 * a slow link they queued on the way, and an answer waited behind all of them. A new thread took 12 to 170 s to be
 * answered while a chat was busy, though the server had it done in 10 ms (on a cross-border link, Dec 22).
 *
 * Here the answers of calls and small news (threads, drafts, statuses) go first, in their order. The chats' events, by
 * turns, go only while less is on its way than the link carries in its own round trip and `QUEUE_MS` more; the rest waits
 * on the server, where an answer can still pass it. One chat keeps its order, the answers that belong to it included
 * (`after`). Waiting increments of one reply go as one frame, and of a running tool's updates only the last. Of a page
 * shown in the Browser panel only the newest picture waits, behind all of that: a moving page put five pictures a second
 * into the line of the answers, and an answer took two minutes.
 *
 * What has arrived is known from pings, which travel in line with the frames and which browsers, phones and the desktop
 * app answer by themselves: no app has to know of it.
 */
export class PacedLink {
  readonly #options: PacedLinkOptions;
  readonly #now: () => number;
  /** Answers and small news, in their order. */
  readonly #first: Waiting[] = [];
  /** The chats with something waiting, the one whose turn is next first. */
  readonly #chats = new Map<StreamKey, Waiting[]>();
  /** Each page's newest picture that waits. */
  readonly #pictures = new Map<StreamKey, Picture>();
  /** The chats whose events wait for something else, however much room there is (`hold`). */
  readonly #held = new Set<StreamKey>();
  readonly #marks: Mark[] = [];
  /** The chats the client follows, and from which event on. */
  readonly #follows = new Map<StreamKey, number>();
  /** The newest event of each chat that was sent, that was sent since the last mark, and that has arrived. */
  readonly #sentOf = new Map<StreamKey, number>();
  #sentSinceMark = new Map<StreamKey, number>();
  readonly #arrivedOf = new Map<StreamKey, number>();
  #sent = 0;
  #arrived = 0;
  #marked = 0;
  #markedAt = 0;
  #full = false;
  /** How much may be on its way for one of the chats' events to go. */
  #window = START_BYTES;
  /** What the link carried while it was full, of late. */
  #rates: readonly Rate[] = [];
  #changedAt = 0;
  /** The link's own round trip, without what waits on it. */
  #trip = Number.POSITIVE_INFINITY;
  #wroteAt = Number.NEGATIVE_INFINITY;
  #serial = 0;
  #chatAt = 0;
  #answered = false;
  #unpaced = false;
  #closed = false;
  #unanswered: ReturnType<typeof setTimeout> | undefined;

  constructor(options: PacedLinkOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** The link has opened: its own round trip is taken before anything is on its way. */
  open(): void {
    this.#ping();
  }

  /** Sends `frame` as soon as its turn comes; with `after`, not before what that stream has waiting. */
  send(frame: ServerFrame, after?: StreamKey): void {
    if (this.#closed) throw new Error("The connection was closed.");
    const stream = after ?? (frame.type === "event" ? frame.stream : undefined);
    const waiting = { frame, at: this.#now() };
    if (stream?.startsWith(CHAT_STREAMS)) this.#queueForChat(stream, waiting);
    else if (stream?.startsWith(PICTURES) && frame.type === "event") this.#showNext(stream, frame);
    else this.#first.push(waiting);
    this.#pump();
  }

  /** The client follows `stream`, a chat's, and is owed every event after `seq`. */
  follows(stream: StreamKey, seq: number): void {
    if (stream.startsWith(CHAT_STREAMS)) this.#follows.set(stream, seq);
  }

  /** The events of `stream`, a chat's, wait until `release`: the answers its page needs first are on their way. */
  hold(stream: StreamKey): void {
    this.#held.add(stream);
  }

  /** The events of `stream` that waited have their turn again. */
  release(stream: StreamKey): void {
    if (this.#held.delete(stream)) this.#pumpQuietly();
  }

  /** The events that wait of `stream` are no longer wanted: its client stopped following it. Its answers still go. */
  drop(stream: StreamKey): void {
    this.#held.delete(stream);
    this.#pictures.delete(stream);
    this.#follows.delete(stream);
    this.#sentOf.delete(stream);
    this.#arrivedOf.delete(stream);
    const queue = this.#chats.get(stream);
    if (queue === undefined) return;
    this.#chats.delete(stream);
    this.#first.push(...queue.filter(({ frame }) => frame.type !== "event"));
  }

  /** Any ping of this link serves as a mark (the recorder's, every few seconds, as well): call it as `id` is sent. */
  mark(id: string): void {
    this.#marks.push({
      id,
      sent: this.#sent,
      behind: this.#sent - this.#arrived,
      at: this.#now(),
      full: this.#full,
      idle: this.#now() - this.#wroteAt > IDLE_MS,
      chats: this.#sentSinceMark,
    });
    this.#sentSinceMark = new Map();
    this.#marked = this.#sent;
    this.#markedAt = this.#now();
    this.#full = false;
    if (!this.#answered && this.#unanswered === undefined) {
      this.#unanswered = setTimeout(() => {
        this.#unpaced = true;
        this.#pumpQuietly();
      }, UNANSWERED_MS);
      this.#unanswered.unref?.();
    }
  }

  /** The ping `id` was answered: all sent before it has arrived. */
  pong(id: string): void {
    const at = this.#marks.findIndex((mark) => mark.id === id);
    const mark = this.#marks[at];
    if (mark === undefined) return;
    for (const passed of this.#marks.splice(0, at + 1))
      for (const [stream, seq] of passed.chats) this.#arrivedOf.set(stream, seq);
    this.#answered = true;
    clearTimeout(this.#unanswered);
    const now = this.#now();
    const took = Math.max(1, now - mark.at);
    this.#arrived = mark.sent;
    // A phone changes networks: the trip follows what an idle link shows. While the link is full it can only get shorter,
    // or its own queue would pass for distance and grow for ever.
    if (took < this.#trip) this.#trip = took;
    else if (mark.idle) this.#trip += (took - this.#trip) / 4;
    // `mark.behind` took `took` to get there: at the best such rate of late, this much gets there in the link's own trip
    // and `QUEUE_MS`. At most twice or half the window at a time, and once a round trip: a ping sent before the last
    // change tells of the window before it.
    if (mark.full) {
      const late = this.#rates.filter(({ at }) => now - at < RATE_FOR_MS);
      this.#rates = [...late, { at: now, rate: mark.behind / took }];
    }
    if (mark.full && mark.at >= this.#changedAt) {
      this.#changedAt = now;
      const room = this.#best() * (this.#trip + QUEUE_MS);
      const near = Math.min(this.#window * 2, Math.max(this.#window / 2, room));
      this.#window = Math.round(Math.min(MOST_BYTES, Math.max(LEAST_BYTES, near)));
    }
    this.#pumpQuietly();
  }

  /** Nothing goes out any more. */
  close(): void {
    this.#closed = true;
    clearTimeout(this.#unanswered);
    this.#first.length = 0;
    this.#chats.clear();
    this.#pictures.clear();
    this.#held.clear();
    this.#marks.length = 0;
  }

  /** Where the events of `stream` are, a chat's. */
  placeOf(stream: StreamKey): StreamPlace {
    return {
      from: this.#follows.get(stream) ?? null,
      waiting: this.#chats.get(stream)?.length ?? 0,
      sent: this.#sentOf.get(stream) ?? 0,
      arrived: this.#arrivedOf.get(stream) ?? 0,
    };
  }

  /** How it stands, for the log. */
  get state(): { readonly window: number; readonly onTheWay: number; readonly waiting: number } {
    let waiting = this.#first.length + this.#pictures.size;
    for (const queue of this.#chats.values()) waiting += queue.length;
    return { window: this.#window, onTheWay: this.#sent - this.#arrived, waiting };
  }

  /** A picture takes the place of the one before it that still waits, and says from which on it stands for all (`from`). */
  #showNext(stream: StreamKey, frame: EventFrame): void {
    const before = this.#pictures.get(stream);
    this.#pictures.set(
      stream,
      before === undefined
        ? { frame, at: this.#now() }
        : { frame: { ...frame, from: before.frame.from ?? before.frame.seq }, at: before.at },
    );
  }

  #queueForChat(stream: StreamKey, waiting: Waiting): void {
    const queue = this.#chats.get(stream);
    if (queue === undefined) {
      this.#chats.set(stream, [waiting]);
      return;
    }
    const last = queue.at(-1);
    const one = last === undefined ? undefined : merged(last.frame, waiting.frame);
    if (last !== undefined && one !== undefined) last.frame = one;
    else queue.push(waiting);
    if (this.#tooFarBehind(stream, queue.length)) this.#letGo(stream, queue);
  }

  /** A client that had none of the stream's events yet would not see that some are missing: it gets them all. */
  #tooFarBehind(stream: StreamKey, waiting: number): boolean {
    if (waiting <= FEW_FRAMES || !this.#sentOf.has(stream)) return false;
    return waiting > MOST_FRAMES || this.#standsStill();
  }

  #standsStill(): boolean {
    const unanswered = this.#marks[0];
    return (
      !this.#unpaced && unanswered !== undefined && this.#now() - unanswered.at > STANDS_STILL_MS
    );
  }

  /** Of a chat's events that wait only the newest stays: its number tells the client that it missed some (`resync`). */
  #letGo(stream: StreamKey, queue: readonly Waiting[]): void {
    const newest = queue.findLast(({ frame }) => frame.type === "event");
    this.#first.push(...queue.filter(({ frame }) => frame.type !== "event"));
    if (newest !== undefined) this.#chats.set(stream, [newest]);
  }

  /** The pump's own errors end the connection where a frame was sent (`send`); here its close is on the way already. */
  #pumpQuietly(): void {
    try {
      this.#pump();
    } catch {
      // The connection closed meanwhile.
    }
  }

  #best(): number {
    return this.#rates.reduce((best, { rate }) => Math.max(best, rate), 0);
  }

  #pump(): void {
    while (!this.#closed) {
      const next = this.#next();
      if (next === undefined) {
        if (this.#first.length + this.#pictures.size === 0 && this.#turn() === undefined) return;
        this.#full = true;
        // The rest goes once what is on its way has arrived: a ping behind it says when.
        if (this.#marked < this.#sent) this.#ping();
        return;
      }
      this.#sent += this.#options.write(next.frame, this.#now() - next.at);
      this.#wroteAt = this.#now();
      if (next.frame.type === "event" && next.frame.stream.startsWith(CHAT_STREAMS)) {
        this.#sentOf.set(next.frame.stream, next.frame.seq);
        this.#sentSinceMark.set(next.frame.stream, next.frame.seq);
      }
      const due =
        this.#sent - this.#marked >= this.#window / 4 ||
        this.#wroteAt - this.#markedAt > PING_WITHIN_MS;
      if (due && !this.#unpaced) this.#ping();
    }
  }

  #ping(): void {
    this.#serial += 1;
    const id = `paced-${this.#serial}`;
    this.mark(id);
    this.#options.ping(id);
  }

  /** The chat whose turn it is, with what waits of it. */
  #turn(): readonly [StreamKey, Waiting[]] | undefined {
    for (const chat of this.#chats) if (!this.#held.has(chat[0])) return chat;
    return undefined;
  }

  /**
   * The answer that waits longest: one that may go as soon as it is there, or one of a chat with none of its events in
   * front of it. That one waited until no other answer did, a chat's state behind every list (Dec 26: 16 s).
   */
  #answer(): Waiting | undefined {
    let of: StreamKey | undefined;
    let longest = this.#first[0]?.at ?? Number.POSITIVE_INFINITY;
    for (const [stream, [first]] of this.#chats) {
      if (first === undefined || first.frame.type === "event" || first.at >= longest) continue;
      if (this.#held.has(stream)) continue;
      of = stream;
      longest = first.at;
    }
    if (of === undefined) return this.#first.shift();
    const queue = this.#chats.get(of);
    const answer = queue?.shift();
    if (queue?.length === 0) this.#chats.delete(of);
    return answer;
  }

  /** What goes now; undefined when nothing waits, or nothing of it may go yet. */
  #next(): Waiting | undefined {
    const onTheWay = this.#unpaced ? 0 : this.#sent - this.#arrived;
    const answers = Math.max(ANSWERS_BYTES, this.#best() * (this.#trip + ANSWERS_MS));
    if (onTheWay >= answers && !this.#unpaced) return undefined;
    const [stream, queue] = this.#turn() ?? [];
    const first = queue?.[0];
    const still = this.#standsStill();
    const starved =
      !still && first !== undefined && this.#now() - Math.max(first.at, this.#chatAt) > STARVED_MS;
    const sooner = starved ? undefined : this.#answer();
    if (sooner !== undefined) return sooner;
    if (still || (onTheWay >= this.#window && !starved)) return undefined;
    const [page, picture] = this.#pictures.entries().next().value ?? [];
    if (
      page !== undefined &&
      picture !== undefined &&
      (first === undefined || (!starved && this.#now() - picture.at > STARVED_MS))
    ) {
      this.#pictures.delete(page);
      return picture;
    }
    if (stream === undefined || queue === undefined || first === undefined) return undefined;
    // The next chat's turn comes after this one.
    queue.shift();
    this.#chats.delete(stream);
    if (queue.length > 0) this.#chats.set(stream, queue);
    this.#chatAt = this.#now();
    return first;
  }
}

/**
 * Two frames of one stream as one, when the second only goes on from the first: a reply's next increment, the whole reply
 * so far, or a running tool's next state. Its `from` says from which of the stream's events on it stands for all.
 */
function merged(last: ServerFrame, next: ServerFrame): EventFrame | undefined {
  if (last.type !== "event" || next.type !== "event") return undefined;
  if ((next.from ?? next.seq) !== last.seq + 1) return undefined;
  const before = eventOf(last.payload);
  const event = eventOf(next.payload);
  if (before === undefined || event === undefined || before.type !== event.type) return undefined;
  const from = last.from ?? last.seq;
  if (event.type === "tool_execution_update")
    return event.toolCallId === before.toolCallId ? { ...next, from } : undefined;
  if (event.type !== "message_update" || event.messageId !== before.messageId) return undefined;
  if (isWhole(event)) return isWhole(before) ? { ...next, from } : undefined;
  const both = joinedUpdate(before, event);
  return both && { ...next, from, payload: { ...(next.payload as object), event: both } };
}
