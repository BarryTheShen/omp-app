import type { AppError, StreamKey } from "@omp-app/contracts";
import { EventFrame as EventFrameSchema, StreamKey as StreamKeySchema } from "@omp-app/contracts";
import type { z } from "zod";

export type ReplayEventFrame = z.output<typeof EventFrameSchema>;

export interface ReplayConflict {
  readonly error: AppError;
}

export interface ReplayResult {
  readonly frames: readonly ReplayEventFrame[];
}

export type StreamActivityListener = (stream: StreamKey, active: boolean) => void;

/**
 * How a frame stands in a replay (`publish`): a piece (`whole: false`) of what a later frame with the same `key` carries
 * whole (`whole: true`), as a streamed message's updates and its end; a replay that carries the whole leaves the pieces
 * before it out. With `latest`, each frame of `key` is a whole state (the chat's commands) and only the newest is
 * replayed. With `turn`, it belongs to a turn of a chat (`in`) or ends one (`end`): a replay from the stream's start
 * leaves out the turns that ended `TURN_SETTLED_MS` before it, which the chat's file holds.
 */
export interface ReplayPart {
  readonly key?: string;
  readonly whole?: boolean;
  readonly latest?: true;
  readonly turn?: "in" | "end";
}

/**
 * How long after a turn ended its frames still go in a replay from the start: a page reads the chat's file as it
 * subscribes, and a turn that ended just then may be missing from what it read. Older finished turns are in the file,
 * and replaying them cost a page from China seconds of every open (about 30 KB on a short chat, Dec 20).
 */
export const TURN_SETTLED_MS = 30_000;

interface Kept {
  readonly frame: ReplayEventFrame;
  readonly part?: ReplayPart;
  /** When it was published (the hub's clock). */
  readonly at: number;
}

interface StreamState {
  nextSeq: number;
  frames: Kept[];
  /** The last event let go of as the stream's chat closed (`letGo`): what was before it is in the chat's file. */
  closedAt?: number;
}

type Subscriber = (frame: ReplayEventFrame) => void;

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
    const state = this.#streams.get(validStream) ?? { nextSeq: 0, frames: [] };
    const frame = EventFrameSchema.parse({
      type: "event",
      stream: validStream,
      seq: state.nextSeq + 1,
      payload,
    });
    state.nextSeq = frame.seq;
    const at = this.#clock();
    state.frames.push(part === undefined ? { frame, at } : { frame, part, at });
    if (state.frames.length > this.#limit) state.frames.shift();
    this.#streams.set(validStream, state);

    for (const subscriber of this.#subscribers.get(validStream) ?? []) subscriber(frame);
    return frame;
  }

  /**
   * Delivers an event to the stream's subscribers now and keeps no copy: for live pictures (the app's browser's frames),
   * where a missed one is worth nothing and keeping them would hold megabytes. A resume from before it gets a conflict.
   */
  publishLive(stream: StreamKey, payload: unknown): void {
    const validStream = StreamKeySchema.parse(stream);
    const state = this.#streams.get(validStream) ?? { nextSeq: 0, frames: [] };
    const frame = EventFrameSchema.parse({
      type: "event",
      stream: validStream,
      seq: state.nextSeq + 1,
      payload,
    });
    state.nextSeq = frame.seq;
    state.frames.length = 0;
    this.#streams.set(validStream, state);
    for (const subscriber of this.#subscribers.get(validStream) ?? []) subscriber(frame);
  }

  replay(stream: StreamKey, afterSeq: number | undefined): ReplayResult | ReplayConflict {
    const validStream = StreamKeySchema.parse(stream);
    const state = this.#streams.get(validStream) ?? { nextSeq: 0, frames: [] };
    if (afterSeq === undefined) return { frames: [] };
    const oldestSeq = state.frames[0]?.frame.seq ?? state.nextSeq + 1;
    // From the start is from where the chat was last closed: its file has all before.
    const from = afterSeq === 0 ? (state.closedAt ?? 0) : afterSeq;
    if (from > state.nextSeq || from < oldestSeq - 1) {
      return {
        error: {
          code: "conflict",
          message: "The requested event history is no longer available",
          retryable: true,
        },
      };
    }
    const kept = state.frames.filter((kept) => kept.frame.seq > from);
    // From the start (a page opening the chat, which reads its file): the turns that ended a while ago stay out. A resume
    // keeps them: a page that was away when a turn ended still needs its end.
    return { frames: compact(kept, afterSeq === 0 ? lastSettledEnd(kept, this.#clock()) : -1) };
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
   * memory for as long as the server ran. One that is still followed keeps them.
   */
  letGo(stream: StreamKey): void {
    const state = this.#streams.get(stream);
    if (state === undefined || (this.#subscribers.get(stream)?.size ?? 0) > 0) return;
    state.frames = [];
    state.closedAt = state.nextSeq;
  }

  #notifyActivity(stream: StreamKey, active: boolean): void {
    for (const [prefix, listeners] of this.#activityWatchers) {
      if (!stream.startsWith(prefix)) continue;
      for (const listener of [...listeners]) listener(stream, active);
    }
  }
}

/** Where in `kept` the last turn ended at least `TURN_SETTLED_MS` before `now` (-1: none did). */
function lastSettledEnd(kept: readonly Kept[], now: number): number {
  for (let at = kept.length - 1; at >= 0; at--) {
    const one = kept[at];
    if (one?.part?.turn === "end" && now - one.at >= TURN_SETTLED_MS) return at;
  }
  return -1;
}

/**
 * A replay's frames without the pieces whose whole comes later in it, without the states a newer one of the same key
 * replaces (`ReplayPart.latest`), and without the turns' frames up to `settled` (the end of the last turn the chat's file
 * holds for sure, -1: none): the frame after each run left out says where the run began (`from`), so a client still
 * sees an unbroken sequence.
 */
function compact(kept: readonly Kept[], settled: number): ReplayEventFrame[] {
  // Walking back from the newest: a whole seen makes the pieces before it redundant; a state seen, the older states.
  const left = new Set<number>();
  const wholes = new Set<string>();
  const states = new Set<string>();
  for (let at = kept.length - 1; at >= 0; at--) {
    const part = kept[at]?.part;
    if (part === undefined) continue;
    if (part.turn !== undefined && at <= settled) {
      left.add(at);
      // Its pieces before it (a tool's updates, not the turn's) go with it: the file holds the whole.
      if (part.key !== undefined && part.whole === true && part.latest !== true)
        wholes.add(part.key);
      continue;
    }
    if (part.key === undefined) continue;
    if (part.latest === true) {
      if (states.has(part.key)) left.add(at);
      states.add(part.key);
    } else if (part.whole) wholes.add(part.key);
    else if (wholes.has(part.key)) left.add(at);
  }
  const frames: ReplayEventFrame[] = [];
  let from: number | undefined;
  kept.forEach(({ frame }, at) => {
    if (left.has(at)) {
      from ??= frame.seq;
      return;
    }
    frames.push(from === undefined ? frame : { ...frame, from });
    from = undefined;
  });
  return frames;
}
