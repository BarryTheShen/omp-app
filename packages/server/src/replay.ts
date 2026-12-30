import type { AppError, StreamKey } from "@omp-app/contracts";
import { EventFrame as EventFrameSchema, StreamKey as StreamKeySchema } from "@omp-app/contracts";
import type { z } from "zod";
import { eventOf, joinedUpdate } from "./event-pieces";

export type ReplayEventFrame = z.output<typeof EventFrameSchema>;

export interface ReplayConflict {
  readonly error: AppError;
}

export interface ReplayResult {
  readonly frames: readonly ReplayEventFrame[];
}

export type StreamActivityListener = (stream: StreamKey, active: boolean) => void;

/**
 * How a chat's frame stands in a replay (`publish`). A page that opens a chat reads its file, and omp's state by their own
 * requests: a replay from the stream's start brings what neither holds, and is whole as long as only what they hold was
 * let go of. In a stream whose frames have no part each frame counts.
 *
 * - `key`: what the frame tells of: a streamed message, a tool's run, a state. A frame that is `whole` (a message's end)
 *   or the `latest` (a running tool's output so far) says all of the ones before it, which are left out; a message's
 *   updates before its end are joined into one.
 * - `turn`: it belongs to a turn of the chat. `filed`, the end of one of omp's messages: the file holds it and all of the
 *   turn before it but the `start`; `end`: the turn is over, and the file holds all of it; `back`: the chat went back to
 *   an earlier place, and no turn before this is a part of it.
 * - `asked`: a state a page asks for when it needs it. No replay from the start brings it.
 * - `passing`: words of their moment (what a command printed), in no file: once a reply after them is in the file, no
 *   replay from the start brings them. They stood under the newest message of a chat at every opening, hours later.
 */
export interface ReplayPart {
  readonly key?: string;
  readonly whole?: true;
  readonly latest?: true;
  readonly asked?: true;
  readonly passing?: true;
  readonly turn?: "start" | "in" | "filed" | "end" | "back";
}

/**
 * How long after a message ended it still goes in a replay from the start: a page reads the chat's file about when it
 * subscribes, and what ended just then may be missing from what it read. What is older is in the file, and replaying it
 * cost a page on a cross-border link seconds of every open (about 30 KB on a short chat, Dec 20).
 */
export const FILED_AFTER_MS = 30_000;

/**
 * What a page missed of a chat comes as its events only while they are few or small. Beyond this it reads the chat's
 * state and what its file has gained, about half as much and in one piece: after an hour's absence the events of three
 * chats were 195 KB in front of everything else, a minute of the owner's line (Dec 26).
 */
const MISSED_FRAMES = 32;
const MISSED_CHARS = 64 * 1024;

interface Kept {
  readonly frame: ReplayEventFrame;
  readonly part?: ReplayPart;
  /** When it was published (the hub's clock). */
  readonly at: number;
  /** The first of the updates this one stands for, when the hub joined them to make room. */
  readonly since?: number;
}

interface StreamState {
  nextSeq: number;
  frames: Kept[];
  /** The newest frame let go of: a page that heard none of those up to it can not go on from where it was. */
  goneTo: number;
  /** The newest one let go of that a page opening the stream needs, unless its file holds it (`filed`). */
  neededTo: number;
  /** The newest one let go of that says what the chat's file holds. */
  filed?: { readonly seq: number; readonly at: number };
}

type Subscriber = (frame: ReplayEventFrame) => void;

const HISTORY_GONE: ReplayConflict = {
  error: {
    code: "conflict",
    message: "The requested event history is no longer available",
    retryable: true,
  },
};

/** Per-stream sequence assignment, bounded replay, and subscriber activity notifications. */
export class EventReplayHub {
  readonly #limit: number;
  readonly #clock: () => number;
  readonly #streams = new Map<StreamKey, StreamState>();
  readonly #subscribers = new Map<StreamKey, Set<Subscriber>>();
  readonly #activityWatchers = new Map<string, Set<StreamActivityListener>>();

  constructor(limit = 256, clock: () => number = Date.now) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Replay limit must be a positive integer");
    }
    this.#limit = limit;
    this.#clock = clock;
  }

  publish(stream: StreamKey, payload: unknown, part?: ReplayPart): ReplayEventFrame {
    const validStream = StreamKeySchema.parse(stream);
    const state = this.#streamOf(validStream);
    const frame = EventFrameSchema.parse({
      type: "event",
      stream: validStream,
      seq: state.nextSeq + 1,
      payload,
    });
    state.nextSeq = frame.seq;
    const at = this.#clock();
    state.frames.push(part === undefined ? { frame, at } : { frame, part, at });
    if (state.frames.length > this.#limit) this.#makeRoom(state);

    for (const subscriber of this.#subscribers.get(validStream) ?? []) subscriber(frame);
    return frame;
  }

  /**
   * Delivers an event to the stream's subscribers now and keeps no copy: for live pictures (the app's browser's frames),
   * where a missed one is worth nothing and keeping them would hold megabytes. A resume from before it gets a conflict.
   */
  publishLive(stream: StreamKey, payload: unknown): void {
    const validStream = StreamKeySchema.parse(stream);
    const state = this.#streamOf(validStream);
    const frame = EventFrameSchema.parse({
      type: "event",
      stream: validStream,
      seq: state.nextSeq + 1,
      payload,
    });
    state.nextSeq = frame.seq;
    state.frames = [];
    state.goneTo = frame.seq;
    state.neededTo = Number.POSITIVE_INFINITY;
    for (const subscriber of this.#subscribers.get(validStream) ?? []) subscriber(frame);
  }

  replay(stream: StreamKey, afterSeq: number | undefined): ReplayResult | ReplayConflict {
    const state = this.#streams.get(StreamKeySchema.parse(stream));
    if (afterSeq === undefined) return { frames: [] };
    if (afterSeq > (state?.nextSeq ?? 0)) return HISTORY_GONE;
    if (state === undefined) return { frames: [] };
    if (afterSeq === 0) return this.#fromStart(state);
    // Joined with updates the page heard already, one would bring their text a second time.
    const heardInPart = ({ since, frame }: Kept) =>
      since !== undefined && since <= afterSeq && afterSeq < frame.seq;
    if (afterSeq < state.goneTo || state.frames.some(heardInPart)) return HISTORY_GONE;
    // What ended while the page was away stays in: it has not read the file again.
    const missed = condensed(state.frames.filter(({ frame }) => frame.seq > afterSeq));
    if (isLong(missed)) return HISTORY_GONE;
    return { frames: numbered(missed, afterSeq) };
  }

  /** What a page that opens the chat reads neither in its file nor by its own requests. */
  #fromStart(state: StreamState): ReplayResult | ReplayConflict {
    const filedBefore = this.#clock() - FILED_AFTER_MS;
    const isFiled = ({ part, at }: Kept) =>
      (part?.turn === "filed" || part?.turn === "end") && at <= filedBefore;
    const filed = state.frames.findLast(isFiled)?.frame.seq;
    const back = state.frames.findLast(({ part }) => part?.turn === "back")?.frame.seq ?? 0;
    const filedTo = Math.max(
      filed ?? (state.filed !== undefined && state.filed.at <= filedBefore ? state.filed.seq : 0),
      back,
    );
    if (state.neededTo > filedTo) return HISTORY_GONE;
    const ended = state.frames.findLast((kept) => kept.part?.turn === "end" && isFiled(kept));
    const endedTo = Math.max(ended?.frame.seq ?? 0, back);
    const lacking = condensed(state.frames).filter(({ frame, part }) => {
      if (part?.asked === true) return false;
      if (part?.passing === true) return frame.seq > filedTo;
      if (part?.turn === undefined || part.turn === "back") return true;
      return frame.seq > (part.turn === "start" ? endedTo : filedTo);
    });
    return { frames: numbered(lacking, state.goneTo) };
  }

  /**
   * Room for the next frames of a stream that holds as many as it may: what a replay says in one goes first, then the
   * oldest. The newest half keeps its updates apart, for a page that was away for a moment.
   */
  #makeRoom(state: StreamState): void {
    const frames = condensed(state.frames, Math.floor(this.#limit / 2));
    const over = frames.length - (this.#limit - Math.floor(this.#limit / 8));
    state.frames = over > 0 ? frames.slice(over) : frames;
    for (const { frame, part, at } of over > 0 ? frames.slice(0, over) : []) {
      state.goneTo = frame.seq;
      if (part === undefined) state.neededTo = Number.POSITIVE_INFINITY;
      if (part?.turn === undefined || part.turn === "start" || part.turn === "back") continue;
      state.neededTo = Math.max(state.neededTo, frame.seq);
      if (part.turn !== "in") state.filed = { seq: frame.seq, at };
    }
  }

  /** Takes out of what a stream keeps the frames that are not to be brought again. */
  forget(stream: StreamKey, isGone: (frame: ReplayEventFrame) => boolean): void {
    const state = this.#streams.get(StreamKeySchema.parse(stream));
    if (state !== undefined) state.frames = state.frames.filter(({ frame }) => !isGone(frame));
  }

  #streamOf(stream: StreamKey): StreamState {
    const known = this.#streams.get(stream);
    if (known !== undefined) return known;
    const state: StreamState = { nextSeq: 0, frames: [], goneTo: 0, neededTo: 0 };
    this.#streams.set(stream, state);
    return state;
  }

  /** Register a callback for first/last activity of every stream beginning with `prefix`. */
  registerStreamActivity(prefix: string, listener: StreamActivityListener): () => void {
    if (prefix.length === 0) throw new Error("Stream activity prefix must not be empty");
    const listeners = this.#activityWatchers.get(prefix) ?? new Set<StreamActivityListener>();
    listeners.add(listener);
    this.#activityWatchers.set(prefix, listeners);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      listeners.delete(listener);
      if (listeners.size === 0) this.#activityWatchers.delete(prefix);
    };
  }

  subscribe(stream: StreamKey, subscriber: Subscriber): () => void {
    const validStream = StreamKeySchema.parse(stream);
    const subscribers = this.#subscribers.get(validStream) ?? new Set<Subscriber>();
    const first = subscribers.size === 0;
    subscribers.add(subscriber);
    this.#subscribers.set(validStream, subscribers);
    if (first) {
      try {
        this.#notifyActivity(validStream, true);
      } catch (error) {
        subscribers.delete(subscriber);
        if (subscribers.size === 0) this.#subscribers.delete(validStream);
        throw error;
      }
    }
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      subscribers.delete(subscriber);
      if (subscribers.size !== 0) return;
      this.#subscribers.delete(validStream);
      this.#notifyActivity(validStream, false);
    };
  }

  /** When event `seq` of a stream was said; for one no longer held, when the oldest held was. Undefined: none is held. */
  saidAt(stream: StreamKey, seq: number): number | undefined {
    const frames = this.#streams.get(stream)?.frames ?? [];
    return (frames.find(({ frame }) => frame.seq >= seq) ?? frames.at(-1))?.at;
  }

  latestSeq(stream: StreamKey): number {
    return this.#streams.get(StreamKeySchema.parse(stream))?.nextSeq ?? 0;
  }

  /**
   * Carries a stream's history and sequence over to another key, for a process that moved to a new
   * thread id, so its events keep their numbering on the same run. The old key is left empty, and each
   * carried frame names its new stream.
   */
  moveStream(from: StreamKey, to: StreamKey): void {
    const source = StreamKeySchema.parse(from);
    const target = StreamKeySchema.parse(to);
    const state = this.#streams.get(source);
    if (source === target || state === undefined) return;
    this.#streams.delete(source);
    this.#streams.set(target, {
      ...state,
      frames: state.frames.map((kept) => ({ ...kept, frame: { ...kept.frame, stream: target } })),
    });
  }

  /**
   * Lets go of what a stream keeps, its numbering kept, as its chat closes: 256 events of every chat ever opened stayed in
   * memory for as long as the server ran. One that is still followed keeps them. The chat's file holds all of it, so a page
   * that opens the chat again misses nothing.
   */
  letGo(stream: StreamKey): void {
    const state = this.#streams.get(stream);
    if (state === undefined || (this.#subscribers.get(stream)?.size ?? 0) > 0) return;
    const { nextSeq } = state;
    this.#streams.set(stream, { nextSeq, frames: [], goneTo: nextSeq, neededTo: 0 });
  }

  #notifyActivity(stream: StreamKey, active: boolean): void {
    for (const [prefix, listeners] of this.#activityWatchers) {
      if (!stream.startsWith(prefix)) continue;
      for (const listener of [...listeners]) listener(stream, active);
    }
  }
}

/**
 * Frames without what the ones after them say (`ReplayPart.key`): the pieces before their whole, the states before the
 * latest; and the updates of a message still being written, among the first `joinTo`, as one where the last of them stood.
 */
function condensed(kept: readonly Kept[], joinTo = kept.length): Kept[] {
  const said = new Set<string>();
  const standing = kept.map((one) => ({ one, stands: true }));
  for (const each of standing.toReversed()) {
    const { key, whole, latest } = each.one.part ?? {};
    if (key === undefined) continue;
    // A whole that is no state stays: a job reports on after its call's end.
    if (said.has(key) && (whole !== true || latest === true)) each.stands = false;
    else if (whole === true || latest === true) said.add(key);
  }
  const before = new Map<string, (typeof standing)[number]>();
  for (const each of standing.slice(0, joinTo)) {
    const key = each.one.part?.key;
    if (key === undefined || !each.stands) continue;
    const last = before.get(key);
    before.set(key, each);
    const joined = last === undefined ? undefined : joinedKept(last.one, each.one);
    if (last === undefined || joined === undefined) continue;
    last.stands = false;
    each.one = joined;
  }
  return standing.filter(({ stands }) => stands).map(({ one }) => one);
}

/** Whether these frames of a chat are more than its page reads as fast by asking for the chat again. */
function isLong(missed: readonly Kept[]): boolean {
  // Only a chat's frames have a part: nothing else can be asked for in their place.
  if (missed.length <= MISSED_FRAMES || missed.some(({ part }) => part === undefined)) return false;
  let chars = 0;
  for (const { frame } of missed) {
    chars += JSON.stringify(frame.payload).length;
    if (chars > MISSED_CHARS) return true;
  }
  return false;
}

function joinedKept(first: Kept, second: Kept): Kept | undefined {
  const before = eventOf(first.frame.payload);
  const after = eventOf(second.frame.payload);
  const event = before && after && joinedUpdate(before, after);
  if (event === undefined) return undefined;
  const payload = { ...(second.frame.payload as object), event };
  return {
    ...second,
    frame: { ...second.frame, payload },
    since: first.since ?? first.frame.seq,
  };
}

/** The frames as they are sent after `last`: one that follows left out ones says where those began (`from`). */
function numbered(kept: readonly Kept[], last: number): ReplayEventFrame[] {
  return kept.map(({ frame }, at) => {
    const from = (kept[at - 1]?.frame.seq ?? last) + 1;
    return from === frame.seq ? frame : { ...frame, from };
  });
}
