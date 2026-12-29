/**
 * The app's own wire between browser and server: protocol `omp-app/1`, one JSON object per
 * frame, every frame validated with the schemas below. Ports (`definePort`) are the only way the
 * browser and the server call each other across it; A0 builds the server dispatcher and the browser proxy from them.
 *
 * Flow: the client sends `hello`; the server answers `welcome`. Every `call`, `subscribe` and
 * `unsubscribe` carries an `id` and gets exactly one `result` with that id. `cancel` names a
 * running call; that call then ends with an `AppError` of code `cancelled` unless it already
 * finished. Events arrive on streams; each stream numbers its events `seq` = 1, 2, 3, … and a
 * client that reconnects resubscribes with `afterSeq` (the last seq it saw) to receive the rest.
 * Seqs are comparable only within one server `instanceId`; when the instance changed, or the
 * server no longer holds the requested events, `subscribe` fails with code `conflict` and the
 * client refetches state instead of resuming.
 */
import { z } from "zod";
import { type CapabilityKey, CapabilityMap } from "./capabilities";
import { AppError, type ParseResult, parseJson } from "./errors";
import { RequestId } from "./ids";

export const APP_PROTOCOL = "omp-app/1";

/** Lower camel case: `listSessions`, `sessionEvent`. */
const MEMBER_NAME = /^[a-z][A-Za-z0-9]*$/;
/** The groups a port name starts with: the folders under `src/ports/`. */
const PORT_MODULES = ["A0", "A1"] as const;
const PORT_NAME = new RegExp(`^(?:${PORT_MODULES.join("|")})\\.[a-z][A-Za-z0-9]*$`);

/** `<group>.<name>`, for example `A1.configStore`. */
export type PortName = `${(typeof PORT_MODULES)[number]}.${string}`;
export const PortName = z.custom<PortName>(
  (value) => typeof value === "string" && PORT_NAME.test(value),
  "expected <A0|A1>.<lowerCamelName>",
);

/**
 * `<port>/<event>` or `<port>/<event>/<scope>`; the scope (a thread id, a folder, …) may contain
 * any characters, including `/`.
 */
export type StreamKey = `${PortName}/${string}`;
export const StreamKey = z.custom<StreamKey>((value) => {
  if (typeof value !== "string") return false;
  const [port, event, ...scope] = value.split("/");
  return (
    port !== undefined &&
    PORT_NAME.test(port) &&
    event !== undefined &&
    MEMBER_NAME.test(event) &&
    (scope.length === 0 || scope.join("/").length > 0)
  );
}, "expected <port>/<event> or <port>/<event>/<scope>");

/** Builds the stream key of one port event, optionally narrowed to a scope. */
export function streamKey(port: PortName, event: string, scope?: string): StreamKey {
  const key = scope === undefined ? `${port}/${event}` : `${port}/${event}/${scope}`;
  return StreamKey.parse(key);
}

const Seq = z.int().min(1);

// Client → server

export const HelloFrame = z.object({
  type: z.literal("hello"),
  /** App protocols the client speaks, most preferred first. */
  protocols: z.array(z.string()).min(1),
  client: z.object({ name: z.string(), version: z.string() }),
  /** What this client takes in a lighter form, from the first frame on (`LIGHT_WANTS`); a server leaves out what it does not know. */
  wants: z.array(z.string().max(40)).max(20).optional(),
});

/**
 * The lighter forms a client may ask for in its hello.
 * - `message-deltas`: a streaming reply's increments, not the whole reply again with each.
 * - `light-results`: a tool's result as its closed row shows it (`lightEntry`), marked `outputCut`; an opened one is read
 *   from the chat's file by its call (`readEntryOutput`).
 */
export const LIGHT_WANTS = ["message-deltas", "light-results"] as const;
export type LightWant = (typeof LIGHT_WANTS)[number];

export const CallFrame = z.object({
  type: z.literal("call"),
  id: RequestId,
  port: PortName,
  method: z.string().regex(MEMBER_NAME),
  /** Validated by the server against the method's `args` schema. */
  args: z.unknown(),
});

export const CancelFrame = z.object({
  type: z.literal("cancel"),
  /** The `id` of the running call to cancel. */
  id: RequestId,
});

export const SubscribeFrame = z.object({
  type: z.literal("subscribe"),
  id: RequestId,
  stream: StreamKey,
  /** Resume after this seq; omitted for a fresh subscription that starts with new events. */
  afterSeq: z.int().min(0).optional(),
});

export const UnsubscribeFrame = z.object({
  type: z.literal("unsubscribe"),
  id: RequestId,
  stream: StreamKey,
});

export const ClientFrame = z.discriminatedUnion("type", [
  HelloFrame,
  CallFrame,
  CancelFrame,
  SubscribeFrame,
  UnsubscribeFrame,
]);
export type ClientFrame = z.infer<typeof ClientFrame>;

// Server → client

/** Names a harness, the program whose agent runs a chat: `omp`, or another one. */
export const HarnessId = z.string().min(1);

/** A harness the server runs chats with. */
export const HarnessInfo = z.object({
  id: HarnessId,
  /** As shown where the program itself is meant. */
  name: z.string().min(1),
  /** Its own release; null when none is known. */
  version: z.string().nullable(),
  /** The methods its chats answer, for what a chat can do before its open has said it. Left out for omp. */
  methods: z.array(z.string()).optional(),
  /** What its chats have that no method says: a to-do list (`todos`), saved secrets (`secrets`). Left out for omp. */
  features: z.array(z.string()).optional(),
});
export type HarnessInfo = z.infer<typeof HarnessInfo>;

export const WelcomeFrame = z.object({
  type: z.literal("welcome"),
  /** The app protocol chosen from `hello.protocols`. */
  protocol: z.literal(APP_PROTOCOL),
  /** Changes whenever the server process restarts; stream seqs restart with it. */
  instanceId: z.string().min(1),
  serverVersion: z.string(),
  /** The omp release the server runs; null without omp. */
  omp: z.object({ version: z.string() }).nullable(),
  capabilities: CapabilityMap,
  /** The harnesses it runs chats with, omp first (`host.harnesses`). A server from before it leaves them out: omp alone. */
  harnesses: z.array(HarnessInfo).optional(),
});

export const ResultFrame = z.discriminatedUnion("ok", [
  z.object({ type: z.literal("result"), id: RequestId, ok: z.literal(true), value: z.unknown() }),
  z.object({ type: z.literal("result"), id: RequestId, ok: z.literal(false), error: AppError }),
]);

export const EventFrame = z.object({
  type: z.literal("event"),
  stream: StreamKey,
  seq: Seq,
  /**
   * In a replay, the first sequence number this frame stands for: the frames from `from` up to it were left out, being
   * pieces of what a later frame of the replay carries whole (a streamed message's updates before its end).
   */
  from: Seq.optional(),
  /** Validated by the client against the port event's `payload` schema. */
  payload: z.unknown(),
});

export const ServerFrame = z.union([WelcomeFrame, ResultFrame, EventFrame]);
export type ServerFrame = z.infer<typeof ServerFrame>;

export function parseClientFrame(text: string): ParseResult<ClientFrame> {
  return parseJson(ClientFrame, text);
}

export function parseServerFrame(text: string): ParseResult<ServerFrame> {
  return parseJson(ServerFrame, text);
}

/** Validates a frame and returns its JSON text; throws on a frame that breaks the schema. */
export function serializeFrame(frame: ClientFrame | ServerFrame): string {
  const fromServer = frame.type === "welcome" || frame.type === "result" || frame.type === "event";
  return JSON.stringify(fromServer ? ServerFrame.parse(frame) : ClientFrame.parse(frame));
}

// Ports

export interface PortMethod<
  Args extends z.ZodType = z.ZodType,
  Result extends z.ZodType = z.ZodType,
> {
  readonly args: Args;
  readonly result: Result;
  /** Without this capability the method fails with `unavailable` and its controls are gated. */
  readonly capability?: CapabilityKey;
}

export interface PortEvent<Payload extends z.ZodType = z.ZodType> {
  readonly payload: Payload;
  readonly capability?: CapabilityKey;
}

export interface Port<
  Name extends PortName = PortName,
  Methods extends Record<string, PortMethod> = Record<string, PortMethod>,
  Events extends Record<string, PortEvent> = Record<string, PortEvent>,
> {
  readonly name: Name;
  readonly methods: Methods;
  readonly events: Events;
}

/**
 * Declares a port: a name, its methods (args schema, result schema, required capability) and
 * its events. Throws when a name breaks the naming rules, so a bad port fails at import time.
 */
export function definePort<
  const Name extends PortName,
  const Methods extends Record<string, PortMethod>,
  const Events extends Record<string, PortEvent>,
>(port: Port<Name, Methods, Events>): Port<Name, Methods, Events> {
  PortName.parse(port.name);
  for (const member of [...Object.keys(port.methods), ...Object.keys(port.events)]) {
    if (!MEMBER_NAME.test(member)) {
      throw new Error(`Port ${port.name}: member "${member}" is not lowerCamelCase`);
    }
  }
  return Object.freeze({ ...port });
}

/**
 * The part of an `AbortSignal` a port client uses, declared structurally so this package needs
 * no DOM or Bun types; the `signal` of a real `AbortController` satisfies it.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/** Per-call options of a port client method. */
export interface PortCallOptions {
  /**
   * Aborting it sends a `cancel` frame for the call, and the promise rejects at once with an
   * `AppError` of code `cancelled` (`retryable: false`); a `result` that still arrives for the
   * call is ignored. A signal that is already aborted rejects the same way without sending the
   * call. Cancelling does not undo work the server already finished; a caller that must know
   * refetches.
   */
  readonly signal?: AbortSignalLike;
}

/** What the browser proxy of a port looks like: one async function per method. */
export type PortClient<P extends Port> = {
  readonly [M in keyof P["methods"]]: (
    args: z.input<P["methods"][M]["args"]>,
    options?: PortCallOptions,
  ) => Promise<z.output<P["methods"][M]["result"]>>;
};

/** What the server implements for a port: one handler per method, given validated args. */
export type PortHandlers<P extends Port, Context> = {
  readonly [M in keyof P["methods"]]: (
    args: z.output<P["methods"][M]["args"]>,
    context: Context,
  ) => Promise<z.input<P["methods"][M]["result"]>>;
};

export type PortEventPayload<P extends Port, E extends keyof P["events"]> = z.output<
  P["events"][E]["payload"]
>;

/**
 * How long the server keeps a WebSocket it hears nothing from, its pings unanswered (Bun's `idleTimeout`, in seconds): a
 * page away longer than this (hidden, or its device asleep) holds a link the server has already closed.
 */
export const LINK_SILENCE_LIMIT_SECONDS = 120;

/**
 * A link the server sent nothing on for this long gets a beat: an event on `LINK_BEAT_STREAM`, which no client
 * subscribes to (clients pass over events of streams they did not subscribe to). A client of a server that says it
 * beats (`host.link-beat`) then knows a link that stays silent past a few beats is dead, without asking it and waiting
 * for an answer that never comes (15 s, then 30 s until the next ask: a cross-border link noticed a dead link after 15
 * to 60 s).
 */
export const LINK_BEAT_EVERY_MS = 5_000;
/** The same for a link whose app rests behind others (`A0.app.restLink`): nobody waits on it, and each beat wakes a phone. */
export const REST_BEAT_EVERY_MS = 45_000;
export const LINK_BEAT_STREAM = "A0.app/beat";
/**
 * A message at least this long (characters of its JSON) is announced first by a beat whose payload is `{ coming }`, its
 * length: a client sees a message only once all of it has come, so over a slow link a large one looked like silence,
 * and the link was dropped for dead while it carried it, the answer asked for again, and dropped again (a desktop page
 * on a cross-border link, 3.1 MB chat windows, every 30 to 60 s, 2026-12-20).
 */
export const LINK_COMING_MIN_BYTES = 64 * 1024;

/** The size a beat announces (`LINK_COMING_MIN_BYTES`), or undefined for a plain beat. */
export function linkBeatComing(payload: unknown): number | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const coming = (payload as { coming?: unknown }).coming;
  return typeof coming === "number" && Number.isFinite(coming) && coming > 0 ? coming : undefined;
}

/**
 * How long a link of a server that beats may stay silent before it is taken for dead: two beats (as far apart as they
 * come on it: `beatEveryMs`) and the way back.
 */
export function linkSilentTooLongMs(
  roundTripMs: number | undefined,
  beatEveryMs = LINK_BEAT_EVERY_MS,
): number {
  return 2 * beatEveryMs + 2 * Math.min(roundTripMs ?? 500, 5_000);
}
