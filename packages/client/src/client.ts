import {
  APP_PROTOCOL,
  type AppError,
  AppFailure,
  AppPort,
  askedAgain,
  CallFrame,
  CancelFrame,
  type CapabilityKey,
  type CapabilityMap,
  type ClientTraceReport,
  DEVICE_KEY_SHAPE,
  type DeviceEvent,
  type EventFrame,
  FRAME_CONTEXT_MARK,
  FRAMES_CONTEXT_PARAM,
  FRAMES_DEFLATE,
  FRAMES_PARAM,
  FrameContext,
  goneIsDone,
  type HarnessInfo,
  HelloFrame,
  isPastWithLink,
  LINK_BEAT_STREAM,
  LINK_COMING_MIN_BYTES,
  type LightWant,
  linkBeatComing,
  linkSilentTooLongMs,
  type Port,
  type PortCallOptions,
  type PortClient,
  parseServerFrame,
  REST_BEAT_EVERY_MS,
  RequestId,
  type ResultFrame,
  SOCKET_DEVICE_PROTOCOL_PREFIX,
  SOCKET_PROTOCOL,
  type StreamKey,
  SubscribeFrame,
  SubscribeResult,
  serializeFrame,
  streamKey,
  UnsubscribeFrame,
  type WelcomeFrame,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";
import { Pings } from "./pings";
import { noteStep, recorded } from "./recorder";
import { CallTimes } from "./times";
import { Tries } from "./tries";

const CLIENT_NAME = "@omp-app/client";
const CLIENT_VERSION = "0.0.0";

/** The small WebSocket surface shared by browsers and the in-process test server. */
export interface WebSocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** Bytes sent but not yet handed to the network (a browser's socket has it; the test server's need not). */
  readonly bufferedAmount?: number;
  /** How binary messages arrive; set to `arraybuffer` when the client inflates frames (`unpackFrames`). */
  binaryType?: string;
}

/** How a platform without a compressing WebSocket unpacks a frame: raw deflate (RFC 1951), then UTF-8. */
export interface FrameUnpacker {
  /** With `before`, the bytes the frame was packed against (its dictionary). */
  readonly inflate: (deflated: Uint8Array, before?: Uint8Array) => Uint8Array;
  readonly text: (bytes: Uint8Array) => string;
}

/** Opens a socket to `url`, offering `protocols` (`Sec-WebSocket-Protocol`) when given. */
export type WebSocketFactory = (url: string, protocols?: readonly string[]) => WebSocketLike;

export type ConnectionState = "connecting" | "open" | "reconnecting" | "closed";

export interface ConnectionStateEvent {
  readonly state: ConnectionState;
  readonly attempt: number;
  readonly error?: AppError;
  /**
   * Why the server refused this connection: an expired or invalid launch link, a device that is not paired (or was
   * removed), or a page address it does not allow.
   */
  readonly refusal?: "expired" | "invalid" | "unpaired" | "origin";
}

export type ResyncReason =
  | "instance-changed"
  | "stale-resume"
  | "gap"
  | "invalid-event"
  /** The server refused to resume a subscription after a reconnect; it receives no more events. */
  | "subscription-failed";

export interface ResyncEvent {
  readonly reason: ResyncReason;
  readonly stream?: StreamKey;
  readonly instanceId?: string;
  /** Why the subscription failed (`subscription-failed` only). */
  readonly error?: AppError;
}

export interface ReconnectOptions {
  /** Delay before the first reconnect attempt. Defaults to 100 ms. */
  readonly baseDelayMs?: number;
  /** Maximum reconnect delay. Defaults to 5 seconds. */
  readonly maxDelayMs?: number;
  /** Optional cap; omitted means reconnect forever until disposed. */
  readonly maxAttempts?: number;
  /**
   * How long a try may take to be welcomed before it is dropped and the next one goes at once: a try whose handshake
   * stalls (a laptop just awake, its network not back) would otherwise wait until the system gives up, minutes later.
   * Doubles after each such drop, up to 32 s, so a slow but working link still gets through. Defaults to 8 seconds.
   */
  readonly tryTimeoutMs?: number;
}

/**
 * Why a link that worked was lost: its socket closed, a check of it got no answer, the page came back after longer away
 * than the server keeps a silent link, or a reconnect was asked for.
 */
export type OutageCause = "closed" | "no-answer" | "away" | "asked";

/** One outage of a link that worked, reported once the next link is welcomed and its streams are resumed. */
export interface OutageReport {
  readonly cause: OutageCause;
  /** The socket's close code and reason, when it closed. */
  readonly closeCode?: number;
  readonly closeReason?: string;
  /** From the loss to the new link's welcome, and to its streams resumed. */
  readonly toWelcomeMs: number;
  readonly outageMs: number;
  /** Tries it took, the new link's own included; those that closed without a welcome; those dropped for taking long. */
  readonly tries: number;
  readonly failedTries: number;
  readonly stalledTries: number;
  /** The new link's own try: from its start to the socket open, and to the welcome. */
  readonly openMs: number;
  readonly welcomeMs: number;
  /** Streams resumed on the new link, and how long that took after its welcome. */
  readonly streams: number;
  readonly resumeMs: number;
  /**
   * What the lost link did last, which tells which way it had stopped: how long before the loss its last frame came
   * (none at all after its welcome: absent), the bytes this page had sent into it that never left, and for a check that
   * got no answer, how long the check really waited (far over its limit: the page's own timers were held back).
   */
  readonly quietMs?: number;
  readonly bufferedBytes?: number;
  readonly waitedMs?: number;
  /** The new link was a spare, opened beside the lost link or a slow try before it was needed (`raceSpare`). */
  readonly spare?: boolean;
  /** The stream that took longest to resume (its port and event, not its scope), and how long it took. */
  readonly slowestStream?: string;
  readonly slowestMs?: number;
}

export interface CreateAppClientOptions {
  readonly url: string;
  /** The launch link's token; omitted for a paired device, which signs in with its key's cookie. */
  readonly token?: string;
  /**
   * A paired device's key, for a panel in another app's frame, which keeps no cookie of the app: its host keeps the key
   * and gives it back at each load (the embed protocol's `credential`). It goes in the socket's protocols
   * (`SOCKET_DEVICE_PROTOCOL_PREFIX`), never in the address.
   */
  readonly device?: string;
  readonly reconnect?: ReconnectOptions;
  /** Injected only for isomorphic tests; browsers use their standard WebSocket global. */
  readonly webSocketFactory?: WebSocketFactory;
  readonly timers?: TimerScheduler;
  /** Wall-clock milliseconds, for outage times; injected only for tests. Defaults to `Date.now`. */
  readonly clock?: () => number;
  readonly clientName?: string;
  readonly clientVersion?: string;
  /** The lighter forms this app takes of what the server sends, asked for in its hello (`LIGHT_WANTS`). */
  readonly wants?: readonly LightWant[];
  /**
   * Which kind of device this is (`browser-gecko`, `iphone`): with it, every call is timed and the times go to the
   * server's slow-load alarm (`A0.app.reportTimes`), as do the sends `noteSend` is told of.
   */
  readonly timesDevice?: string;
  /** The app's version and its update's, for the same reports: whether a change helped shows by it. */
  readonly timesApp?: string;
  /**
   * What the server could do at its last welcome, as this device kept it (`AppClient.capabilityKeys`): `hasCapability`
   * goes by it until this link is welcomed. An app that shows what it kept before its link is up decides then how it
   * asks for things; knowing nothing, it asked the way the oldest servers take it, whole windows included.
   */
  readonly knownCapabilities?: readonly CapabilityKey[];
  /**
   * The harnesses it named then (`AppClient.harnesses`), kept likewise; none kept: an empty list. For an app that knows
   * what to do with others' chats than omp's. One that gives nothing here is told of no harness, and so asks for omp's
   * chats alone.
   */
  readonly knownHarnesses?: readonly HarnessInfo[];
  /**
   * Asks the server something tiny beside the link (`PING_PATH`), settling once it answered: timed while a call waits,
   * to tell a slow network from an app in its own way (`Pings`). It goes out only while the app is used (`noteUse`).
   */
  readonly ping?: (signal: AbortSignal) => Promise<unknown>;
  /**
   * For a WebSocket without compression of its own (React Native's): the client asks the server to deflate its frames
   * (`FRAMES_DEFLATE`, `FRAMES_CONTEXT_PARAM`) and reads each binary message through this.
   */
  readonly unpackFrames?: FrameUnpacker;
}

export interface AppClientSubscription<Payload> {
  readonly stream: StreamKey;
  readonly lastSeq: number;
  /**
   * The history this subscription asked for did not come: the server no longer held it (it keeps a stream's last events
   * only), or another caller here follows the stream already and had it. Nothing from before the subscription was
   * replayed, so what happened between a read made before it and the subscription reached neither.
   */
  readonly historyLost: boolean;
  onEvent(listener: (payload: Payload, seq: number) => void): () => void;
  unsubscribe(): Promise<void>;
}

export interface AppClient {
  readonly connectionState: ConnectionState;
  readonly instanceId: string | undefined;
  /**
   * Whether the server's last welcome said `key` is available (an older server's does not list it: false). Before the
   * link's first welcome: what the app kept from the one before it (`knownCapabilities`), else false.
   */
  hasCapability(key: CapabilityKey): boolean;
  /** All of them, for the app to keep for its next start. */
  readonly capabilityKeys: readonly CapabilityKey[];
  /**
   * The harnesses the server runs chats with, omp first, as its last welcome named them; before the link's first welcome
   * what the app kept (`knownHarnesses`). Empty where the server names none, as its chats are omp's, and in an app that
   * knows of omp's alone.
   */
  readonly harnesses: readonly HarnessInfo[];
  onConnectionState(listener: (event: ConnectionStateEvent) => void): () => void;
  /**
   * Hears each link that takes the place of another, also a spare one's, which `onConnectionState` does not show: what the
   * server keeps with a link is gone with it.
   */
  onNewLink(listener: () => void): () => void;
  onResync(listener: (event: ResyncEvent) => void): () => void;
  port<P extends Port>(port: P): PortClient<P>;
  subscribe<P extends Port, E extends keyof P["events"]>(
    port: P,
    event: E,
    options?: SubscribeOptions<PortEventValue<P, E>>,
  ): Promise<AppClientSubscription<PortEventValue<P, E>>>;
  /**
   * Connects again now: a reconnect waiting for its next try starts at once (`nudge`), and an open link that may be dead
   * (one that stopped answering) is dropped and opened again. Does nothing after the server refused this page: that stays.
   * `cause` names why, for the outage report: "no-answer" when a check got none, "away" when the page was away longer
   * than the server keeps a silent link, else "asked". `waitedMs`: how long a check that got no answer really waited.
   */
  reconnectNow(
    cause?: "no-answer" | "away" | "asked",
    detail?: { readonly waitedMs?: number },
  ): void;
  /**
   * A sign the network may work again (back online, the page shown again, the device awake): a reconnect that waits for
   * its next try goes at once, and a try that has taken more than 2 seconds without a welcome is replaced. Does nothing
   * while the link is open, or after the server refused this page.
   */
  nudge(): void;
  /**
   * Opens a spare link beside the open one, for a moment its link may have died (a phone back from the background): the
   * spare is welcomed and kept ready, and closed as soon as the open link brings a frame. When the open link is dropped
   * meanwhile (a check got no answer), the spare takes its place at once, without a new connection's handshake.
   */
  raceSpare(): void;
  /** Called after each outage of a link that worked, once the new link's streams are resumed. */
  onOutage(listener: (report: OutageReport) => void): () => void;
  /**
   * A send the page watched: how long from the press until it showed, or until the page gave it up (`showed` false), for
   * the server's slow-load and lost-send alarm. Nothing without `timesDevice`.
   */
  noteSend(kind: string, ms: number, showed?: boolean): void;
  /**
   * A smoothness event the page or app saw (a lag spike, freeze, scroll, run of typing, rage or dead click, crash,
   * something that moved by itself), for the server's report (`A0.app.reportEvents`), with what the app did around it
   * when a person could notice it (`recorder.ts`). `from`: when it began, by `performance.now()`; its `ms` ago without
   * it. Nothing without `timesDevice`.
   */
  noteEvent(event: DeviceEvent, from?: number): void;
  /** The person used the app for `ms` more (the app's tick while it is in front). Nothing without `timesDevice`. */
  noteUse(ms: number): void;
  /**
   * The app left the front (another app, a hidden page) or came back. What is kept for the reports goes at once as it
   * leaves, since it may be ended there without a word; calls and waits that spanned the time away are not timed.
   */
  noteInFront(inFront: boolean): void;
  /**
   * The app goes on behind others with its link kept open (`resting`), or is back in front. A server that knows of it
   * (`host.link-rest`) then counts nobody as looking at the chats open here, so they are pushed about, and beats the link
   * only now and then; the link's silence is judged by that, and a lost one is tried again less often. Holds over
   * reconnects.
   */
  rest(resting: boolean): void;
  /** A trace for the server's log: sent with the next report where the server takes them so, else at once. */
  noteTrace(report: ClientTraceReport): void;
  /**
   * Checks that the open link still answers before anything else goes on it, as when a phone wakes: a link can die
   * without closing, and what is sent into it is lost. Calls made while the check runs wait. An answer lets them go on
   * the link; no answer within `withinMs` drops the link for a new one, and they go on that once it is open. Resolves
   * true when the link answered, false when it did not or was not open. One check runs at a time.
   */
  checkLink(withinMs: number): Promise<boolean>;
  /**
   * How long ago the open link last brought a frame, in ms; undefined while no link is open or none came on it yet. A
   * check that got no answer in time but saw a frame arrive meanwhile is on a slow link (a plane's Wi-Fi, a reply
   * downloading ahead of the answer), not a dead one.
   */
  quietMs(): number | undefined;
  /** How many calls and subscriptions went out and still wait for their answer. */
  readonly callsWaiting: number;
  /**
   * The link's usual round trip: the median of the newest small answers' times (checks' and every call's under
   * `DELAY_SAMPLE_CHARS`), from the call's frame going out to its answer, in ms; undefined before the first.
   */
  readonly roundTripMs: number | undefined;
  /**
   * How long the link's tries usually take to be welcomed (connection, handshake, welcome): a running average, in ms;
   * undefined before the first welcome. Known from the start, unlike `roundTripMs`.
   */
  readonly welcomeMs: number | undefined;
  /**
   * How fast the link brings large answers: a running average over answers of 64 KB and more (their text, before the
   * link's compression), from the call's frame going out to the answer; undefined before the first. A link of modest
   * delay but little bandwidth (a relay across a border) is slow by this measure alone.
   */
  readonly kbPerSecond: number | undefined;
  dispose(): void;
}

/**
 * How long a check may wait for its answer: `baseMs`, or `times` the link's usual round trip when that is longer (a
 * satellite link answers in seconds), at most a minute.
 */
export function answerWithin(
  baseMs: number,
  roundTripMs: number | undefined,
  times: number,
): number {
  return Math.min(60_000, Math.max(baseMs, Math.round((roundTripMs ?? 0) * times)));
}

export interface SubscribeOptions<Payload = unknown> {
  readonly scope?: string;
  /**
   * Where the subscription starts. Absent: live events only. A number, zero included: the events after it that the
   * server still holds, so zero asks for every event it holds, including those sent before the subscription.
   * When the server no longer holds the events after `afterSeq`, the subscription follows live events only.
   */
  readonly afterSeq?: number;
  readonly signal?: PortCallOptions["signal"];
  /**
   * Called for every event the subscription delivers, including the events the server replays before it acknowledges
   * the subscription. It is attached before the request, so no replayed event is missed. Passing the same function to
   * `subscription.onEvent` adds nothing (it is one listener), and the detach that call returns removes it.
   */
  readonly onEvent?: (payload: Payload, seq: number) => void;
}

type PortEventValue<P extends Port, E extends keyof P["events"]> = z.output<
  P["events"][E & keyof P["events"]]["payload"]
>;
type RequestFrame =
  | z.output<typeof CallFrame>
  | z.output<typeof SubscribeFrame>
  | z.output<typeof UnsubscribeFrame>;

type TimerHandle = unknown;

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

interface PendingRequest {
  readonly deferred: Deferred<unknown>;
  readonly result: z.ZodType;
  readonly socket: WebSocketLike;
  /** When its frame went out, for the link's speed (`kbPerSecond`). */
  readonly sentAt: number;
  /** Its place among what was asked: an answer to a later one shows that this one got there too. */
  readonly order: number;
  /** Nothing is lost with it (`isLostWithLink`): the link may be replaced under it. */
  readonly mayGo: boolean;
  /** What it asked, and when by `performance.now()`, for the recording. */
  readonly kind: string;
  readonly askedAt: number;
  readonly signal?: PortCallOptions["signal"];
  /** The stream it lets go of: until its answer, what comes of that stream was sent before it. */
  readonly leaves?: StreamKey;
  abortListener?: () => void;
  settled: boolean;
}

/** One caller's hold on a stream: the listeners it attached, and whether it has let go. */
interface SubscriptionHolder {
  readonly listeners: Set<(payload: unknown, seq: number) => void>;
  /** It joined a stream whose events, which it asked for, had gone by (`historyLost`). */
  readonly missed: boolean;
  released: boolean;
}

interface SubscriptionRecord {
  stream: StreamKey;
  payload: z.ZodType;
  /** Every caller still holding the stream: it stays subscribed while any of them does. */
  holders: Set<SubscriptionHolder>;
  lastSeq: number;
  active: boolean;
  subscribed: boolean;
  /** The first subscribe is over: whether it was taken. */
  asked: Deferred<boolean>;
  hasCursor: boolean;
  /** The first subscribe found the asked history gone (`historyLost`). */
  historyLost: boolean;
}

interface OpenWaiter {
  readonly deferred: Deferred<void>;
  readonly signal?: PortCallOptions["signal"];
  /** Goes out ahead of the calls that wait with it (`subscribe`). */
  readonly isFirst: boolean;
  abortListener?: () => void;
}
export interface TimerScheduler {
  setTimeout?: (handler: () => void, delay: number) => TimerHandle;
  clearTimeout?: (handle: TimerHandle) => void;
}

const defaultTimers = globalThis as unknown as TimerScheduler;

function createDeferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (reason: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return {
    promise,
    resolve: resolvePromise,
    reject: rejectPromise,
  };
}

function appFailure(
  code: AppError["code"],
  message: string,
  retryable: boolean,
  capability?: AppError["capability"],
): AppFailure {
  return new AppFailure({ code, message, retryable, ...(capability ? { capability } : {}) });
}

/** The link went before a call's answer came: the server may have done what it asked, or never heard of it. */
export class LinkLost extends AppFailure {
  constructor(message: string) {
    super({ code: "unavailable", message, retryable: true });
  }
}

function asAppFailure(error: unknown, fallback: AppFailure): AppFailure {
  return error instanceof AppFailure ? error : fallback;
}

/** The address with one more query parameter, before any fragment. */
function withParam(url: string, name: string, value: string): string {
  const hashIndex = url.indexOf("#");
  const beforeHash = hashIndex < 0 ? url : url.slice(0, hashIndex);
  const hash = hashIndex < 0 ? "" : url.slice(hashIndex);
  const separator = beforeHash.includes("?")
    ? beforeHash.endsWith("?") || beforeHash.endsWith("&")
      ? ""
      : "&"
    : "?";
  return `${beforeHash}${separator}${name}=${encodeURIComponent(value)}${hash}`;
}
/** A call without its answer this long is told with a moment: it may be what the person waits on. */
const WAITING_TOLD_MS = 300;

/** The calls that carry the reports themselves: they are no part of what the app did. */
const REPORTS: ReadonlySet<string> = new Set([
  "A0.app.reportTimes",
  "A0.app.reportEvents",
  "A0.app.reportClientTrace",
  "A0.app.reportClientError",
]);
const isReport = (kind: string): boolean => REPORTS.has(kind);

/** What a request asks, as the reports name it: `A0.threads.list`, `A0.chatSession.request:get_state`. */
function callKind(frame: RequestFrame): string {
  if (frame.type !== "call") return `${frame.type} ${streamKind(frame.stream)}`;
  const inner = (frame.args as { readonly method?: unknown } | null)?.method;
  return `${frame.port}.${frame.method}${typeof inner === "string" ? `:${inner}` : ""}`;
}

/** What an event tells, as the recording names it: its port and event, and a chat event's own type. */
function newsKind(frame: z.output<typeof EventFrame>): string {
  const payload = frame.payload as {
    readonly event?: { readonly type?: unknown };
    readonly kind?: unknown;
  } | null;
  const inner = payload?.event?.type ?? payload?.kind;
  return `${streamKind(frame.stream)}${typeof inner === "string" ? `:${inner}` : ""}`;
}

/** A stream's port and event, without its scope: that names the chat. */
const streamKind = (stream: string): string => stream.split("/").slice(0, 2).join(".");

function isTextReader(value: unknown): value is { text(): Promise<unknown> } {
  if (typeof value !== "object" || value === null || !("text" in value)) return false;
  return typeof value.text === "function";
}

function defaultWebSocketFactory(url: string, protocols?: readonly string[]): WebSocketLike {
  const WebSocketCtor = (
    globalThis as unknown as {
      WebSocket?: new (url: string, protocols?: string[]) => WebSocketLike;
    }
  ).WebSocket;
  if (!WebSocketCtor) {
    throw appFailure(
      "unavailable",
      "WebSocket is not available in this browser or app",
      false,
      "client.websocket",
    );
  }
  return protocols === undefined ? new WebSocketCtor(url) : new WebSocketCtor(url, [...protocols]);
}

function isConflict(error: unknown): error is AppFailure {
  return error instanceof AppFailure && error.appError.code === "conflict";
}

const isNotFound = (error: unknown): boolean =>
  error instanceof AppFailure && error.appError.code === "not_found";

/** How often, and for how long, a call goes again after a link lost before its answer (`askedAgain`). */
const AGAIN_TRIES = 100;
const AGAIN_WITHIN_MS = 30 * 60_000;
/** A send can fail before its socket's end is heard: asked again at once, it would only fail again. */
const LOSS_HEARD_MS = 50;

function closeReason(event: unknown): string | undefined {
  if (typeof event !== "object" || event === null || !("reason" in event)) return undefined;
  const value = event.reason;
  return typeof value === "string" ? value : undefined;
}

function closeCode(event: unknown): number | undefined {
  if (typeof event !== "object" || event === null || !("code" in event)) return undefined;
  const value = event.code;
  return typeof value === "number" ? value : undefined;
}

/** A try older than this without a welcome is replaced when the network may be back (`nudge`). */
const NUDGE_REPLACES_AFTER_MS = 2_000;
/**
 * A try not welcomed after this long, or after the time tries usually take when that is longer, gets a spare beside it:
 * on a lossy link a lost handshake packet costs a resend of a second or more, which the spare's own handshake skips.
 */
const SPARE_AFTER_MS = 1_500;
/** A spare welcomed and kept ready is closed after this long if the open link never needed it. */
const SPARE_KEPT_MS = 30_000;
/**
 * A spare whose socket has not opened after this long, or after the time tries usually take when that is longer, is made
 * anew, the next one after twice as long: a handshake's first packet that a dead line lost is sent again only after 1, 3,
 * 7 and 15 s, however soon the line is back.
 */
const SPARE_RENEWED_AFTER_MS = 3_000;
/** How often a link of a server that beats is looked at for silence (`LINK_BEAT_EVERY_MS`). */
const SILENCE_LOOK_MS = 1_000;
/** The same while the app goes on behind others (`rest`): each look wakes its phone. */
const REST_LOOK_MS = 15_000;
/** The longest wait between two tries while the app goes on behind others: nobody waits for the link, a return tries at once. */
const REST_RETRY_MS = 60_000;
/** A silent link gets a spare this long before it is taken for dead, so the spare is ready by then. */
const SPARE_BEFORE_DEAD_MS = 4_000;
/**
 * A silent link whose spare is not welcomed yet is kept until it is silent this many times its limit: on a bad link
 * everything stalls alike (a cross-border link: 20 s with 10 s delays), and a link dropped then lost the replies still
 * on it for a new one no faster.
 */
const SILENT_KEPT_TIMES = 3;
/**
 * No answer to anything for this long, while a call waits that nothing shows to have got there, has the link asked at once
 * whether it still carries what is sent on it (`askLink`). A bad link often stalls one way only, or wakes one way first: the
 * server's beats, or answers it had sent before, then keep the link counted alive while nothing asked on it gets there (a
 * message written as the line dropped for 8 s arrived after 25, Dec 22).
 */
const OWED_ASKS_AFTER_MS = 2_500;
/** That question without an answer this long gets a spare beside the link, which takes its place once it is welcomed. */
const ASKED_SPARE_AFTER_MS = 2_500;
/**
 * Both wait this many of the link's round trips (its quickest of late, two seconds at most) when that is longer: on a far
 * link nothing answers sooner. The usual one will not do: on a slow link small answers wait behind large ones, and their
 * median was over two seconds on a line whose round trip was a third of one.
 */
const OWED_ROUND_TRIPS = 4;
const OWED_ROUND_TRIP_MOST_MS = 2_000;
/** What is sent is taken to go up at this speed at least: a large call (a picture) is on its way that long, not owed. */
const SENDING_KB_PER_SECOND = 8;
/** The longest a try may take once earlier ones were dropped for taking long (`ReconnectOptions.tryTimeoutMs`). */
const LONGEST_TRY_MS = 32_000;
/** A running average's weight for its newest sample. */
const AVERAGE_WEIGHT = 0.3;
/** The link's speed taken before it is measured, for a large message announced (`LINK_COMING_MIN_BYTES`): a slow one. */
const COMING_UNMEASURED_KB_PER_SECOND = 16;
/** How long an announced message may hold a link counted busy, at most. */
const COMING_LONGEST_MS = 120_000;

/** Answers at least this long (characters) measure the link's speed; smaller ones are mostly its delay. */
const SPEED_SAMPLE_CHARS = 64 * 1024;
/**
 * Answers at most this long measure the link's delay (`roundTripMs`). Checks alone left it unknown until the link went
 * quiet: a chat opened first was judged by its welcome only, and a 450 ms link whose welcome came in under 1.5 s read
 * its first window whole (the desktop app on the plane rig: 284 KB at 8 KB/s, a 42 s open, Dec 20).
 */
const DELAY_SAMPLE_CHARS = 4 * 1024;
/** How many of the newest small answers the usual round trip is the median of. */
const ROUND_TRIP_SAMPLES = 9;

function averaged(current: number | undefined, sample: number): number {
  return current === undefined ? sample : current + (sample - current) * AVERAGE_WEIGHT;
}

/**
 * Whether something is lost with a call that the link loses: not where it is asked again by itself (`askedAgain`) or by
 * its sender under the same `sendId`, nor where it is past with its link (`isPastWithLink`). A page that comes back sends
 * two of those before it looks at its link: taken for losses, they kept a dead one in place for the look's whole time.
 */
function isLostWithLink(frame: RequestFrame): boolean {
  if (frame.type !== "call") return false;
  const sendId = (frame.args as { readonly sendId?: unknown } | null | undefined)?.sendId;
  return !(
    typeof sendId === "string" ||
    askedAgain(frame.port, frame.method, frame.args) ||
    isPastWithLink(frame.port, frame.method)
  );
}

/** What a welcome says is available. */
function availableIn(capabilities: CapabilityMap): ReadonlySet<CapabilityKey> {
  const available = new Set<CapabilityKey>();
  for (const [key, status] of Object.entries(capabilities))
    if (status?.state === "available") available.add(key as CapabilityKey);
  return available;
}

/** A second link opened beside the current one or its try; the first of them the server welcomes is kept. */
interface Spare {
  readonly socket: WebSocketLike;
  readonly startedAt: number;
  openedAt?: number;
  welcome?: z.output<typeof WelcomeFrame>;
  welcomedAt?: number;
  timer?: TimerHandle;
  /** Makes it anew when its socket does not open (`SPARE_RENEWED_AFTER_MS`). */
  renewTimer?: TimerHandle;
}

/** An outage of a link that worked, while the next one is being made. */
interface Outage {
  readonly start: number;
  spare?: boolean;
  readonly cause: OutageCause;
  readonly closeCode?: number;
  readonly closeReason?: string;
  readonly quietMs?: number;
  readonly bufferedBytes?: number;
  readonly waitedMs?: number;
  tries: number;
  failedTries: number;
  stalledTries: number;
}

class AppClientImpl implements AppClient {
  private readonly options: CreateAppClientOptions;
  private readonly reconnect: Required<
    Pick<ReconnectOptions, "baseDelayMs" | "maxDelayMs" | "tryTimeoutMs">
  > &
    Pick<ReconnectOptions, "maxAttempts">;
  private readonly factory: WebSocketFactory;
  private readonly clock: () => number;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly subscriptions = new Map<StreamKey, SubscriptionRecord>();
  private readonly stateListeners = new Set<(event: ConnectionStateEvent) => void>();
  private readonly linkListeners = new Set<(event: undefined) => void>();
  private readonly resyncListeners = new Set<(event: ResyncEvent) => void>();
  private readonly outageListeners = new Set<(report: OutageReport) => void>();
  private readonly openWaiters = new Set<OpenWaiter>();
  private readonly proxies = new Map<string, PortClient<Port>>();
  private socket: WebSocketLike | undefined;
  private socketGeneration = 0;
  private welcomeReceived = false;
  private disposed = false;
  private terminal = false;
  /** The failure that closed the connection for good: a refused token, or the reconnect budget used up. */
  private closedFailure: AppFailure | undefined;
  private requestCounter = 0;
  /** How many calls went out, on every link (`PendingRequest.order`). */
  private asked = 0;
  private readonly timers: TimerScheduler;
  private readonly times: CallTimes | undefined;
  private readonly pings: Pings | undefined;
  private reconnectAttempt = 0;
  /** Whether the link was ever open: every try after that is a reconnect, also one whose own socket never opened. */
  private everOpen = false;
  private reconnectTimer: TimerHandle | undefined;
  private _connectionState: ConnectionState = "connecting";
  private _instanceId: string | undefined;
  /** What the server said it can do in its last welcome; until one came, what the app kept (`knownCapabilities`). */
  private capabilities: ReadonlySet<CapabilityKey>;
  private _harnesses: readonly HarnessInfo[];
  /** The link check that runs (`checkLink`): new calls wait until it settles. */
  private linkCheck: Promise<boolean> | undefined;
  /** When the last check went out (`clock()`). */
  private checkedAt = 0;
  /** The current try: when it started and when its socket opened; its time limit, and how long that is now. */
  private tryStartedAt: number | undefined;
  private tryOpenedAt: number | undefined;
  private tryTimer: TimerHandle | undefined;
  private tryLimitMs: number;
  /** The spare link (`Spare`), and the timer that opens one beside a slow try. */
  private spare: Spare | undefined;
  private spareTimer: TimerHandle | undefined;
  /** The look for silence on a link of a server that beats, and when it last looked (a late look: the page was held). */
  private silenceTimer: TimerHandle | undefined;
  private silenceLookAt: number | undefined;
  private silenceFrom: number | undefined;
  /** The app goes on behind others (`rest`). */
  private resting = false;
  /** The outage of a link that worked, from its loss until the next link's streams are resumed. */
  private outage: Outage | undefined;
  /** When the current socket's last frame came (`clock()`), for the outage report's `quietMs`. */
  private lastFrameAt: number | undefined;
  /**
   * How long a try usually takes from its start to the server's welcome (a running average): on a satellite link several
   * seconds, so a try is neither replaced by a nudge nor timed out while it is merely slow.
   */
  private connectMs: number | undefined;
  /** The newest small answers' round trips (`noteAnswer`), at most `ROUND_TRIP_SAMPLES`. */
  private readonly roundTrips: number[] = [];
  private averageKbPerSecond: number | undefined;
  /**
   * Until when the current link is busy bringing a large message the server announced: its silence counts only from
   * then, as a client sees a message only once all of it has come.
   */
  private busyUntil = 0;
  /** How many announced messages have not come yet. */
  private comingLeft = 0;
  /** The newest of the link's calls that was answered (`PendingRequest.order`): all asked before it got there. */
  private carriedOrder = 0;
  /** Since when the link is asked whether it carries what is sent on it, without an answer (`askLink`), and as which. */
  private linkAskedAt: number | undefined;
  private linkAskedOrder = 0;
  /** Until when what was sent may still be on its way up (`SENDING_KB_PER_SECOND`). */
  private sendingUntil = 0;
  /** What each link carried, for the frames packed against it (`unpackFrames`). */
  private readonly contexts = new WeakMap<WebSocketLike, FrameContext>();
  /** When the link last brought an answer: those to what was asked later stand behind it. */
  private answeredAt = 0;

  constructor(options: CreateAppClientOptions) {
    this.options = options;
    this.capabilities = new Set(options.knownCapabilities);
    this._harnesses = options.knownHarnesses ?? [];
    this.reconnect = {
      baseDelayMs: Math.max(0, options.reconnect?.baseDelayMs ?? 100),
      maxDelayMs: Math.max(0, options.reconnect?.maxDelayMs ?? 5000),
      maxAttempts: options.reconnect?.maxAttempts,
      tryTimeoutMs: Math.max(1, options.reconnect?.tryTimeoutMs ?? 8000),
    };
    this.tryLimitMs = this.baseTryLimitMs();
    this.timers = options.timers ?? defaultTimers;
    this.factory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.clock = options.clock ?? Date.now;
    this.times =
      options.timesDevice === undefined
        ? undefined
        : new CallTimes(
            options.timesDevice,
            (report) => this.callPort(AppPort, "reportTimes", report),
            {
              setTimeout: (run, ms) => this.timers.setTimeout?.(run, ms),
              clearTimeout: (handle) => this.timers.clearTimeout?.(handle as TimerHandle),
            },
            this.clock,
            {
              app: options.timesApp,
              send: (report) => this.callPort(AppPort, "reportEvents", report),
              takesMoments: async () => {
                await this.waitForOpen();
                return this.hasCapability("host.moments");
              },
            },
          );
    this.pings =
      options.ping === undefined ? undefined : new Pings(options.ping, () => this.waits());
    this.connectNow();
  }

  /** How long each call without its answer has waited, in ms. */
  private *waits(): Iterable<number> {
    const now = performance.now();
    for (const pending of this.pending.values()) yield now - pending.askedAt;
  }

  noteSend(kind: string, ms: number, showed = true): void {
    this.times?.send(kind, showed ? ms : null);
    // The person waits on a send as on anything else: a slow or lost one is told with what the app did meanwhile.
    this.noteEvent({ type: "wait", name: `send: ${kind}${showed ? "" : " (never showed)"}`, ms });
  }

  noteEvent(event: DeviceEvent, from = performance.now() - (event.ms ?? 0)): void {
    if (this.times === undefined) return;
    // Calls still without an answer are told too: a wait that has not ended shows what it is stuck on.
    const now = performance.now();
    const waiting: { what: string; at: number; call?: string }[] = [...this.pending].flatMap(
      ([call, one]) =>
        now - one.askedAt >= WAITING_TOLD_MS && !isReport(one.kind)
          ? [{ what: one.kind, at: one.askedAt, call }]
          : [],
    );
    // So is a ping still out: that it has not come back yet says the network is slow, too.
    const ping = this.pings?.outSince;
    if (ping !== undefined) waiting.push({ what: "ping", at: ping });
    this.times.event(recorded(event, from, waiting));
  }

  noteUse(ms: number): void {
    this.times?.used(ms);
    this.pings?.tick(performance.now());
  }

  noteInFront(inFront: boolean): void {
    noteStep(inFront ? "app back in front" : "app left the front");
    this.times?.inFront(inFront);
  }

  rest(resting: boolean): void {
    if (this.resting === resting) return;
    this.resting = resting;
    if (this._connectionState !== "open" || !this.welcomeReceived) return;
    this.tellRest();
    // Its beats now come at another pace: the silence counts from here.
    this.watchSilence();
  }

  private tellRest(): void {
    if (!this.hasCapability("host.link-rest")) return;
    this.callPort(AppPort, "restLink", { resting: this.resting }).catch(() => undefined);
  }

  noteTrace(report: ClientTraceReport): void {
    const send = () => {
      this.callPort(AppPort, "reportClientTrace", report).catch(() => undefined);
    };
    if (this.times === undefined || !this.hasCapability("host.moments")) send();
    else this.times.trace(report);
  }

  get connectionState(): ConnectionState {
    return this._connectionState;
  }

  get instanceId(): string | undefined {
    return this._instanceId;
  }

  hasCapability(key: CapabilityKey): boolean {
    return this.capabilities.has(key);
  }

  get capabilityKeys(): readonly CapabilityKey[] {
    return [...this.capabilities];
  }

  get harnesses(): readonly HarnessInfo[] {
    return this._harnesses;
  }

  onConnectionState(listener: (event: ConnectionStateEvent) => void): () => void {
    this.stateListeners.add(listener);
    this.notifyListener(listener, { state: this._connectionState, attempt: this.reconnectAttempt });
    return () => this.stateListeners.delete(listener);
  }

  onNewLink(listener: () => void): () => void {
    this.linkListeners.add(listener);
    return () => this.linkListeners.delete(listener);
  }

  onResync(listener: (event: ResyncEvent) => void): () => void {
    this.resyncListeners.add(listener);
    return () => this.resyncListeners.delete(listener);
  }

  onOutage(listener: (report: OutageReport) => void): () => void {
    this.outageListeners.add(listener);
    return () => this.outageListeners.delete(listener);
  }

  port<P extends Port>(port: P): PortClient<P> {
    const cached = this.proxies.get(port.name);
    if (cached) return cached as PortClient<P>;
    const methods: Record<string, unknown> = {};
    for (const methodName of Object.keys(port.methods)) {
      methods[methodName] = (args: unknown, callOptions?: PortCallOptions) =>
        this.callPort(port, methodName, args, callOptions);
    }
    const proxy = methods as PortClient<P>;
    this.proxies.set(port.name, proxy as PortClient<Port>);
    return proxy;
  }

  async subscribe<P extends Port, E extends keyof P["events"]>(
    port: P,
    event: E,
    options: SubscribeOptions<PortEventValue<P, E>> = {},
  ): Promise<AppClientSubscription<PortEventValue<P, E>>> {
    const eventName = String(event);
    const eventDefinitions: Record<string, { readonly payload: z.ZodType }> = port.events;
    const eventDefinition = eventDefinitions[eventName];
    if (!eventDefinition) {
      throw appFailure("invalid_args", `Unknown event ${eventName}`, false);
    }
    if (
      options.afterSeq !== undefined &&
      (!Number.isInteger(options.afterSeq) || options.afterSeq < 0)
    ) {
      throw appFailure("invalid_args", "afterSeq must be a non-negative integer", false);
    }
    if (this.closedFailure) throw this.closedFailure;
    const stream = streamKey(port.name, eventName, options.scope);
    // Records dispatch only payloads their event's schema accepted, so the listener's payload type holds.
    const listener = options.onEvent as ((payload: unknown, seq: number) => void) | undefined;
    const existing = this.subscriptions.get(stream);
    if (existing) {
      // The stream is already subscribed (a chat kept for its running turn): this caller joins it with a hold of its
      // own, and no second request is sent. Letting go of that hold leaves the stream to the other callers.
      const missed =
        options.afterSeq !== undefined &&
        (!existing.hasCursor || existing.lastSeq > options.afterSeq);
      const joined = this.addHolder(existing, listener, missed);
      // Still asked for (the link was lost before the answer): what the server tells again comes ahead of that. Taken for
      // subscribed at once, a chat heard its whole past as if it happened now.
      if (!(await existing.asked.promise)) return this.subscribe(port, event, options);
      return this.handleFor(existing, joined) as AppClientSubscription<PortEventValue<P, E>>;
    }

    const record = this.createSubscription(
      stream,
      eventDefinition.payload,
      options.afterSeq ?? 0,
      options.afterSeq !== undefined,
    );
    const own = this.addHolder(record, listener);
    this.subscriptions.set(stream, record);
    for (;;) {
      try {
        // Without a cursor it goes out ahead of what is asked in the same go. A list read and followed at once missed a
        // change between the two, and stood wrong until the next one: a chat deleted at that moment kept its row.
        if (record.hasCursor) await this.waitForOpen(options.signal);
        else if (!this.isUsable) await this.waitForOpen(options.signal, true);
        await this.subscribeRecord(
          record,
          record.hasCursor ? record.lastSeq : undefined,
          options.signal,
        );
        record.asked.resolve(true);
        return this.handleFor(record, own) as AppClientSubscription<PortEventValue<P, E>>;
      } catch (error) {
        // The link was lost before the answer: it subscribes over the next one. Given up here (until 2026-12-22), what
        // had begun to follow a stream as the link dropped never heard of a change again, and nothing said so.
        if (error instanceof LinkLost && record.active && !this.disposed) {
          await this.lossHeard();
          continue;
        }
        // Only this subscribe's own record leaves the map; a later subscribe may have made another for the stream.
        if (this.subscriptions.get(stream) === record) this.subscriptions.delete(stream);
        record.active = false;
        record.holders.clear();
        record.asked.resolve(false);
        throw error;
      }
    }
  }

  reconnectNow(
    cause: "no-answer" | "away" | "asked" = "asked",
    detail: { readonly waitedMs?: number } = {},
  ): void {
    if (this.disposed || this.terminal) return;
    // Asked for while a try is under way: that try is as good as another, unless it is an old one. Dropped at each
    // press, no try lived long enough to be welcomed.
    if (cause === "asked" && this._connectionState !== "open") {
      this.nudge();
      return;
    }
    if (this.reconnectTimer !== undefined) {
      this.timers.clearTimeout?.(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.reconnectAttempt = 0;
    const socket = this.socket;
    if (socket !== undefined) {
      if (this.welcomeReceived)
        this.startOutage(cause, undefined, undefined, {
          ...this.lostLink(socket),
          ...(detail.waitedMs === undefined ? {} : { waitedMs: Math.round(detail.waitedMs) }),
        });
      else if (this.outage !== undefined) this.outage.failedTries += 1;
      // Dropped as if it had closed: once it is not the current socket, its own late close is ignored.
      this.dropSocket(socket, 4000, "reconnect");
      this.rejectPending(new LinkLost("The connection to the server was closed"));
      // A spare welcomed already takes its place at once: the link is not shown dropping.
      if (this.spare?.welcome === undefined)
        this.setConnectionState(this.everOpen ? "reconnecting" : "connecting");
    }
    this.connectNow();
  }

  nudge(): void {
    if (this.disposed || this.terminal || this._connectionState === "open") return;
    if (this.reconnectTimer !== undefined) {
      this.timers.clearTimeout?.(this.reconnectTimer);
      this.reconnectTimer = undefined;
      this.reconnectAttempt = 0;
      this.connectNow();
      return;
    }
    const socket = this.socket;
    const started = this.tryStartedAt;
    if (socket === undefined || this.welcomeReceived || started === undefined) return;
    // A try is given twice the time tries usually take: on a slow link a nudge (the page shown again) must not keep
    // replacing a try that would have opened.
    const replaceAfter = Math.max(NUDGE_REPLACES_AFTER_MS, 2 * (this.connectMs ?? 0));
    if (this.clock() - started < replaceAfter) return;
    if (this.outage !== undefined) this.outage.stalledTries += 1;
    this.dropSocket(socket, 4001, "replaced");
    this.reconnectAttempt = 0;
    this.connectNow();
  }

  raceSpare(): void {
    if (this._connectionState === "open" && this.welcomeReceived) this.startSpare();
  }

  checkLink(withinMs: number): Promise<boolean> {
    if (this.linkCheck !== undefined) return this.linkCheck;
    const socket = this.socket;
    if (this.disposed || this._connectionState !== "open" || !socket || !this.welcomeReceived)
      return Promise.resolve(false);
    const frame = CallFrame.parse({
      type: "call",
      id: this.nextRequestId(),
      port: AppPort.name,
      method: "health",
      args: {},
    });
    const deadline = new AbortController();
    const checkedAt = this.clock();
    this.checkedAt = checkedAt;
    // Without a timer (a scheduler that has none) the check waits for the answer or the link's close.
    const timer = this.timers.setTimeout?.(() => deadline.abort(), withinMs);
    const check = this.request(frame, AppPort.methods.health.result, { signal: deadline.signal })
      .then(
        // Its round trip went into `roundTripMs` with its answer (`noteAnswer`).
        () => true,
        (failure: unknown) => {
          if (deadline.signal.aborted) {
            // A frame came meanwhile: the link delivers, slowly (its answer is behind what came first).
            const heard = this.lastFrameAt !== undefined && this.lastFrameAt > checkedAt;
            if (heard && this.socket === socket) return true;
            // No answer and nothing else in time: the link died without closing, so a new one takes its place.
            if (this.socket === socket)
              this.reconnectNow("no-answer", { waitedMs: this.clock() - checkedAt });
            return false;
          }
          // The link closed meanwhile (its close starts the reconnect), or the client was disposed.
          if (this.disposed) return false;
          if (failure instanceof AppFailure && failure.appError.code === "unavailable")
            return false;
          // Any other answer, an error included, came over the link: it works.
          return true;
        },
      )
      .finally(() => {
        if (timer !== undefined) this.timers.clearTimeout?.(timer);
        this.linkCheck = undefined;
        // The calls that waited go now on a link that answered; after a reconnect they go once it is open.
        if (this._connectionState === "open" && this.socket && this.welcomeReceived)
          this.resolveOpenWaiters();
      });
    this.linkCheck = check;
    return check;
  }

  quietMs(): number | undefined {
    if (this._connectionState !== "open" || this.lastFrameAt === undefined) return undefined;
    return Math.max(0, this.clock() - this.lastFrameAt);
  }

  get callsWaiting(): number {
    return this.pending.size;
  }

  get welcomeMs(): number | undefined {
    return this.connectMs;
  }

  get roundTripMs(): number | undefined {
    return this.usualRoundTripMs;
  }

  get kbPerSecond(): number | undefined {
    return this.averageKbPerSecond;
  }

  /**
   * A try's time is up without a welcome. One whose socket opened (its handshake got through, so the path carries it)
   * waits for the welcome until the longest try's limit: on a relayed cross-border link a welcome came 9 to 19 s after
   * the start, and dropping such a try threw away a handshake of seconds only to start another. One that has not opened
   * is dropped, and the next try goes at once: the time was already waited.
   */
  private tryTimedOut(socket: WebSocketLike, generation: number): void {
    this.tryTimer = undefined;
    if (!this.isCurrent(socket, generation) || this.welcomeReceived) return;
    const waited = this.clock() - (this.tryStartedAt ?? this.clock());
    if (this.tryOpenedAt !== undefined && waited < LONGEST_TRY_MS) {
      this.tryTimer = this.timers.setTimeout?.(
        () => this.tryTimedOut(socket, generation),
        LONGEST_TRY_MS - waited,
      );
      return;
    }
    this.tryLimitMs = Math.min(LONGEST_TRY_MS, this.tryLimitMs * 2);
    if (this.outage !== undefined) this.outage.stalledTries += 1;
    this.dropSocket(socket, 4001, "slow to open");
    this.rejectPending(new LinkLost("The connection to the server timed out"));
    this.scheduleReconnect(true);
  }

  /** A try's time limit after a welcome: the configured one, or three times what tries usually take when that is more. */
  private baseTryLimitMs(): number {
    return Math.min(
      LONGEST_TRY_MS,
      Math.max(this.reconnect.tryTimeoutMs, 3 * (this.connectMs ?? 0)),
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.reconnectTimer !== undefined) {
      this.timers.clearTimeout?.(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.clearTryTimer();
    this.stopSilenceWatch();
    this.dropSpare();
    this.outage = undefined;
    const error = appFailure("cancelled", "Client disposed", false);
    this.rejectPending(error);
    this.rejectOpenWaiters(error);
    for (const record of this.subscriptions.values()) {
      record.active = false;
      record.holders.clear();
    }
    this.subscriptions.clear();
    const socket = this.socket;
    this.socket = undefined;
    this.welcomeReceived = false;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, "disposed");
      } catch {
        // A browser can throw when a socket is already closed; disposal is still complete.
      }
    }
    this.setConnectionState("closed");
  }

  /** A new socket to the server, offering the device's key; throws when the platform refuses to open one. */
  private openSocket(): WebSocketLike {
    let url = this.options.url;
    if (this.options.token !== undefined) url = withParam(url, "token", this.options.token);
    if (this.options.unpackFrames !== undefined)
      url = withParam(withParam(url, FRAMES_PARAM, FRAMES_DEFLATE), FRAMES_CONTEXT_PARAM, "1");
    // Only a key of a key's shape: the browser throws on a protocol with any other character, which would retry for ever;
    // without it the server answers that the panel is not paired, and the panel pairs again.
    const device = this.options.device;
    const protocols =
      device === undefined || !DEVICE_KEY_SHAPE.test(device)
        ? undefined
        : [SOCKET_PROTOCOL, `${SOCKET_DEVICE_PROTOCOL_PREFIX}${device}`];
    const socket = this.factory(url, protocols);
    if (this.options.unpackFrames !== undefined) {
      socket.binaryType = "arraybuffer";
      this.contexts.set(socket, new FrameContext());
    }
    return socket;
  }

  private sendHello(socket: WebSocketLike): void {
    const hello = HelloFrame.parse({
      type: "hello",
      protocols: [APP_PROTOCOL],
      client: {
        name: this.options.clientName ?? CLIENT_NAME,
        version: this.options.clientVersion ?? CLIENT_VERSION,
      },
      ...(this.options.wants === undefined ? {} : { wants: [...this.options.wants] }),
    });
    socket.send(serializeFrame(hello));
  }

  private connectNow(): void {
    if (this.disposed || this.terminal) return;
    // A spare already on its way, or welcomed and ready, is the next link.
    if (this.spare !== undefined) {
      this.adoptSpare();
      return;
    }
    let socket: WebSocketLike;
    try {
      socket = this.openSocket();
    } catch (error) {
      this.handleConnectionFailure(
        asAppFailure(error, appFailure("unavailable", "Could not connect to the server", true)),
      );
      return;
    }
    this.useSocket(socket, this.clock(), undefined);
  }

  /** Makes `socket` the link: a new try's, or a spare's, which may have opened already (its hello then went). */
  private useSocket(socket: WebSocketLike, startedAt: number, openedAt: number | undefined): void {
    const generation = ++this.socketGeneration;
    this.socket = socket;
    this.welcomeReceived = false;
    this.lastFrameAt = undefined;
    this.busyUntil = 0;
    this.comingLeft = 0;
    this.linkAskedAt = undefined;
    this.sendingUntil = 0;
    this.answeredAt = 0;
    this.tryStartedAt = startedAt;
    this.tryOpenedAt = openedAt;
    if (this.outage !== undefined) this.outage.tries += 1;
    // The next try, due as a spare is welcomed, would open another link over this one, and its calls would hang.
    if (this.reconnectTimer !== undefined) this.timers.clearTimeout?.(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.clearTryTimer();
    this.stopSilenceWatch();
    const elapsed = this.clock() - startedAt;
    this.tryTimer = this.timers.setTimeout?.(
      () => this.tryTimedOut(socket, generation),
      Math.max(0, this.tryLimitMs - elapsed),
    );
    const slow = (): boolean => this.isCurrent(socket, generation) && !this.welcomeReceived;
    this.spareTimer = this.after(
      Math.max(SPARE_AFTER_MS, this.connectMs ?? 0),
      startedAt,
      slow,
      (handle) => {
        this.spareTimer = handle;
      },
      () => {
        this.spareTimer = undefined;
        this.startSpare();
      },
    );
    socket.onopen = () => {
      if (!this.isCurrent(socket, generation)) return;
      this.tryOpenedAt = this.clock();
      try {
        this.sendHello(socket);
      } catch {
        this.protocolFailure(socket);
      }
    };
    socket.onmessage = (event) => {
      if (!this.isCurrent(socket, generation)) return;
      this.lastFrameAt = this.clock();
      const welcomed = this.welcomeReceived;
      void this.receiveMessage(event.data, socket)
        .then(() => {
          if (welcomed && this.isCurrent(socket, generation)) this.linkBrought();
        })
        .catch(() => this.protocolFailure(socket));
    };
    socket.onerror = () => {
      // Standard WebSockets follow error with close; waiting for close avoids duplicate reconnects.
    };
    socket.onclose = (event) => {
      if (!this.isCurrent(socket, generation)) return;
      const welcomed = this.welcomeReceived;
      this.socket = undefined;
      this.welcomeReceived = false;
      this.clearTryTimer();
      const code = closeCode(event);
      if (code === 4401 || code === 4403) {
        this.terminal = true;
        this.outage = undefined;
        let refusal: ConnectionStateEvent["refusal"];
        let message = `This address cannot access ${brand.name}`;
        if (code === 4401) {
          const reason = closeReason(event);
          refusal =
            reason === "expired token"
              ? "expired"
              : reason === "not paired"
                ? "unpaired"
                : "invalid";
          message =
            refusal === "expired"
              ? "The launch link has expired"
              : refusal === "unpaired"
                ? "This device is not paired with the server"
                : "The launch link is not valid";
        } else {
          refusal = "origin";
        }
        const error = appFailure("permission", message, false);
        this.closedFailure = error;
        this.rejectPending(error);
        this.rejectOpenWaiters(error);
        this.setConnectionState("closed", error.appError, refusal);
        return;
      }
      if (welcomed) this.startOutage("closed", code, closeReason(event), this.lostLink(socket));
      else if (this.outage !== undefined) this.outage.failedTries += 1;
      this.stopSilenceWatch();
      this.rejectPending(new LinkLost("The connection to the server was closed"));
      if (this.disposed) return;
      // A spare on its way takes the link's place at once; no wait for the next try.
      if (this.spare !== undefined) {
        this.setConnectionState(this.everOpen ? "reconnecting" : "connecting");
        this.adoptSpare();
      } else this.scheduleReconnect();
    };
  }

  /**
   * A frame came on the welcomed link: it works, and a spare opened for it is not needed. Unless something asked on it
   * still waits, with nothing asked after it answered: then the frame says only that the way here works, and the link is
   * asked whether the way there does.
   */
  private linkBrought(): void {
    if (this.spare === undefined) return;
    if (this.owedSince() === undefined) this.dropSpare();
    else this.askLink();
  }

  /** When the oldest of the calls went out that may not have got there: none asked after it was answered. */
  private owedSince(): number | undefined {
    for (const pending of this.pending.values())
      if (pending.socket === this.socket && pending.order > this.carriedOrder)
        return pending.sentAt;
    return undefined;
  }

  /** Asks the link whether what is sent on it gets there: any answer to it shows that all asked before it did. */
  private askLink(): void {
    if (this.linkAskedAt !== undefined) return;
    this.linkAskedAt = this.clock();
    const frame = CallFrame.parse({
      type: "call",
      id: this.nextRequestId(),
      port: AppPort.name,
      method: "health",
      args: {},
    });
    this.request(frame, AppPort.methods.health.result).catch(() => undefined);
    this.linkAskedOrder = this.asked;
  }

  /**
   * The link's look (`watchSilence`) at what was asked on it and may not have got there: the link is asked, then gets a
   * spare, which takes its place as soon as it is welcomed. Whether it did.
   */
  private lookAtOwed(): boolean {
    const since = this.owedSince();
    if (since === undefined) return false;
    const trips =
      OWED_ROUND_TRIPS *
      Math.min(...(this.roundTrips.length === 0 ? [0] : this.roundTrips), OWED_ROUND_TRIP_MOST_MS);
    const now = this.clock();
    /** How long it has waited since `from` and the last answer, not counting what the link or the page was busy with. */
    const waited = (from: number): number =>
      now -
      Math.max(from, this.answeredAt, this.busyUntil, this.sendingUntil, this.silenceFrom ?? 0);
    if (this.linkAskedAt === undefined) {
      if (waited(since) >= Math.max(OWED_ASKS_AFTER_MS, trips)) this.askLink();
      return false;
    }
    if (waited(this.linkAskedAt) < Math.max(ASKED_SPARE_AFTER_MS, trips)) return false;
    // A call that would be lost with the link keeps it: it is replaced only once it is silent.
    for (const pending of this.pending.values()) if (!pending.mayGo) return false;
    if (this.spare?.welcome === undefined) {
      this.startSpare();
      return false;
    }
    this.reconnectNow("no-answer", { waitedMs: now - this.linkAskedAt });
    return true;
  }

  /**
   * Whether the link is dead although the time of its check (`checkLink`) is not over: a spare, whose handshake takes
   * several round trips, was welcomed, and the link brought nothing since it was asked. What is under way, or a call
   * that would be lost with the link, gives it the whole time.
   */
  private checkOvertaken(): boolean {
    if ((this.lastFrameAt ?? 0) > this.checkedAt) return false;
    if (this.clock() < Math.max(this.busyUntil, this.sendingUntil)) return false;
    for (const pending of this.pending.values()) if (!pending.mayGo) return false;
    return true;
  }

  /** Opens a spare link (`Spare`) unless one is open: it says hello and waits for its welcome, apart from the link. */
  private startSpare(renewed = 0): void {
    if (this.spare !== undefined || this.disposed || this.terminal) return;
    let socket: WebSocketLike;
    try {
      socket = this.openSocket();
    } catch {
      return;
    }
    const spare: Spare = { socket, startedAt: this.clock() };
    this.spare = spare;
    const keep = (ms: number, from: number): void => {
      spare.timer = this.after(
        ms,
        from,
        () => this.spare === spare,
        (handle) => {
          spare.timer = handle;
        },
        () => this.dropSpare(),
      );
    };
    keep(LONGEST_TRY_MS, spare.startedAt);
    spare.renewTimer = this.after(
      Math.min(
        LONGEST_TRY_MS / 2,
        Math.max(SPARE_RENEWED_AFTER_MS * 2 ** renewed, 1.5 * (this.connectMs ?? 0)),
      ),
      spare.startedAt,
      () => this.spare === spare && spare.openedAt === undefined,
      (handle) => {
        spare.renewTimer = handle;
      },
      () => {
        this.dropSpare();
        this.startSpare(renewed + 1);
      },
    );
    socket.onopen = () => {
      if (this.spare !== spare) return;
      spare.openedAt = this.clock();
      try {
        this.sendHello(socket);
      } catch {
        this.dropSpare();
      }
    };
    socket.onmessage = (event) => {
      if (this.spare !== spare) return;
      // Read also when nothing in it matters here: what follows may be packed against it.
      void this.frameText(event.data, socket)
        .then((text) => {
          if (this.spare !== spare || spare.welcome !== undefined) return;
          const parsed = parseServerFrame(text);
          if (!parsed.ok || parsed.value.type !== "welcome") return;
          spare.welcome = parsed.value;
          spare.welcomedAt = this.clock();
          // Welcomed before the link's own try: it is the link. Beside a welcomed link it waits, ready.
          if (!this.welcomeReceived) {
            this.adoptSpare();
            return;
          }
          if (spare.timer !== undefined) this.timers.clearTimeout?.(spare.timer);
          keep(SPARE_KEPT_MS, spare.welcomedAt);
          if (this.linkCheck !== undefined && this.checkOvertaken())
            this.reconnectNow("no-answer", { waitedMs: spare.welcomedAt - this.checkedAt });
          else if (this.silenceTimer !== undefined) this.lookAtOwed();
        })
        .catch(() => {
          if (this.spare === spare) this.dropSpare();
        });
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      if (this.spare !== spare) return;
      this.clearSpareTimers(spare);
      this.spare = undefined;
    };
  }

  private clearSpareTimers(spare: Spare): void {
    for (const timer of [spare.timer, spare.renewTimer])
      if (timer !== undefined) this.timers.clearTimeout?.(timer);
  }

  /** Closes the spare link, if any: the link it was opened for answered, or the client is done. */
  private dropSpare(): void {
    const spare = this.spare;
    if (spare === undefined) return;
    this.spare = undefined;
    this.clearSpareTimers(spare);
    spare.socket.onopen = null;
    spare.socket.onmessage = null;
    spare.socket.onclose = null;
    try {
      spare.socket.close(1000, "not needed");
    } catch {
      // A socket that is already closed has nothing more to close.
    }
  }

  /** The spare becomes the link: the link or try it was opened beside is dropped; a spare welcomed already is open. */
  private adoptSpare(): void {
    const spare = this.spare;
    if (spare === undefined) return;
    this.spare = undefined;
    this.clearSpareTimers(spare);
    const old = this.socket;
    if (old !== undefined) {
      if (this.welcomeReceived)
        this.startOutage("no-answer", undefined, undefined, this.lostLink(old));
      else if (this.outage !== undefined) this.outage.stalledTries += 1;
      this.dropSocket(old, 4001, "replaced");
      this.rejectPending(new LinkLost("The connection to the server was closed"));
    }
    if (this.outage !== undefined) this.outage.spare = true;
    this.useSocket(spare.socket, spare.startedAt, spare.openedAt);
    if (spare.welcome !== undefined) {
      this.lastFrameAt = spare.welcomedAt;
      this.handleWelcome(spare.welcome, spare.welcomedAt);
    } else this.setConnectionState(this.everOpen ? "reconnecting" : "connecting");
  }

  /**
   * On a server that beats (`host.link-beat`), looks at the link each second: silent long enough that a spare should be
   * ready, it opens one; silent past `linkSilentTooLongMs` with the spare welcomed, the link is dropped for it. Without a
   * welcomed spare the link is kept (a frame on it closes the spare; the spare's welcome replaces it) until it is silent
   * `SILENT_KEPT_TIMES` its limit. A look that comes late (the page or app was held back, its frames may still be
   * waiting) starts the silence over.
   */
  private watchSilence(): void {
    this.stopSilenceWatch();
    if (this.timers.setTimeout === undefined || !this.hasCapability("host.link-beat")) return;
    const now = this.clock();
    this.silenceLookAt = now;
    this.silenceFrom = now;
    const resting = this.resting && this.hasCapability("host.link-rest");
    const lookEvery = resting ? REST_LOOK_MS : SILENCE_LOOK_MS;
    const look = (): void => {
      this.silenceTimer = undefined;
      if (this.disposed || this.socket === undefined || !this.welcomeReceived) return;
      const at = this.clock();
      if (at - (this.silenceLookAt ?? at) > 3 * lookEvery) this.silenceFrom = at;
      this.silenceLookAt = at;
      const quiet = at - Math.max(this.lastFrameAt ?? 0, this.silenceFrom ?? 0, this.busyUntil);
      const limit = linkSilentTooLongMs(
        this.usualRoundTripMs,
        resting ? REST_BEAT_EVERY_MS : undefined,
      );
      const spareReady = this.spare?.welcome !== undefined;
      if (quiet >= limit * SILENT_KEPT_TIMES || (quiet >= limit && spareReady)) {
        this.reconnectNow("no-answer");
        return;
      }
      if (quiet >= limit - SPARE_BEFORE_DEAD_MS) this.startSpare();
      if (!resting && this.lookAtOwed()) return;
      this.silenceTimer = this.timers.setTimeout?.(look, lookEvery);
    };
    this.silenceTimer = this.timers.setTimeout(look, lookEvery);
  }

  /**
   * Runs `run` once `ms` have passed since `from` by the clock, if `needed()` still holds: a timer that fires early (a
   * scheduler that runs its timers when it likes) is set again for the rest. `set` keeps each timer's handle.
   */
  private after(
    ms: number,
    from: number,
    needed: () => boolean,
    set: (handle: TimerHandle | undefined) => void,
    run: () => void,
  ): TimerHandle | undefined {
    const arm = (): TimerHandle | undefined =>
      this.timers.setTimeout?.(
        () => {
          if (!needed()) return;
          if (this.clock() - from < ms) {
            set(arm());
            return;
          }
          run();
        },
        Math.max(0, ms - (this.clock() - from)),
      );
    return arm();
  }

  private stopSilenceWatch(): void {
    if (this.silenceTimer === undefined) return;
    this.timers.clearTimeout?.(this.silenceTimer);
    this.silenceTimer = undefined;
  }

  /** Lets a socket go as if it had closed: once it is not the current socket, its own late events are ignored. */
  private dropSocket(socket: WebSocketLike, code: number, reason: string): void {
    if (this.socket === socket) {
      this.socket = undefined;
      this.welcomeReceived = false;
    }
    this.clearTryTimer();
    try {
      socket.close(code, reason);
    } catch {
      // A socket that is already closed has nothing more to close.
    }
  }

  private clearTryTimer(): void {
    if (this.spareTimer !== undefined) {
      this.timers.clearTimeout?.(this.spareTimer);
      this.spareTimer = undefined;
    }
    if (this.tryTimer === undefined) return;
    this.timers.clearTimeout?.(this.tryTimer);
    this.tryTimer = undefined;
  }

  /** What the link being lost did last (`OutageReport.quietMs`, `bufferedBytes`). */
  private lostLink(socket: WebSocketLike): { quietMs?: number; bufferedBytes?: number } {
    const lastFrameAt = this.lastFrameAt;
    const buffered = socket.bufferedAmount;
    return {
      ...(lastFrameAt === undefined ? {} : { quietMs: Math.max(0, this.clock() - lastFrameAt) }),
      ...(typeof buffered === "number" ? { bufferedBytes: buffered } : {}),
    };
  }

  /** A link that worked is lost: its outage starts, unless one already runs (a reconnect asked for meanwhile). */
  private startOutage(
    cause: OutageCause,
    closeCode?: number,
    closeReason?: string,
    lost: { quietMs?: number; bufferedBytes?: number; waitedMs?: number } = {},
  ): void {
    if (this.outage !== undefined) return;
    this.outage = {
      start: this.clock(),
      cause,
      ...(closeCode === undefined ? {} : { closeCode }),
      ...(closeReason === undefined || closeReason === "" ? {} : { closeReason }),
      ...lost,
      tries: 0,
      failedTries: 0,
      stalledTries: 0,
    };
  }

  /** The new link's streams are resumed: the outage is over, and its report goes to the listeners. */
  private endOutage(
    welcomedAt: number,
    resumed: {
      readonly streams: number;
      readonly slowest?: { readonly stream: string; readonly ms: number };
    },
  ): void {
    const outage = this.outage;
    this.outage = undefined;
    if (outage === undefined || this.outageListeners.size === 0) return;
    const now = this.clock();
    const started = this.tryStartedAt ?? welcomedAt;
    const report: OutageReport = {
      cause: outage.cause,
      ...(outage.closeCode === undefined ? {} : { closeCode: outage.closeCode }),
      ...(outage.closeReason === undefined ? {} : { closeReason: outage.closeReason }),
      toWelcomeMs: Math.max(0, welcomedAt - outage.start),
      outageMs: Math.max(0, now - outage.start),
      tries: outage.tries,
      failedTries: outage.failedTries,
      stalledTries: outage.stalledTries,
      openMs: Math.max(0, (this.tryOpenedAt ?? welcomedAt) - started),
      welcomeMs: Math.max(0, welcomedAt - started),
      streams: resumed.streams,
      ...(resumed.slowest === undefined
        ? {}
        : { slowestStream: resumed.slowest.stream, slowestMs: resumed.slowest.ms }),
      resumeMs: Math.max(0, now - welcomedAt),
      ...(outage.quietMs === undefined ? {} : { quietMs: outage.quietMs }),
      ...(outage.bufferedBytes === undefined ? {} : { bufferedBytes: outage.bufferedBytes }),
      ...(outage.waitedMs === undefined ? {} : { waitedMs: outage.waitedMs }),
      ...(outage.spare === true ? { spare: true } : {}),
    };
    for (const listener of this.outageListeners) this.notifyListener(listener, report);
  }

  private isCurrent(socket: WebSocketLike, generation: number): boolean {
    return !this.disposed && this.socket === socket && this.socketGeneration === generation;
  }

  private async receiveMessage(data: unknown, socket: WebSocketLike): Promise<void> {
    const began = performance.now();
    const text = await this.frameText(data, socket);
    // An announced message that came: once the last of them has, the link's silence counts from it again.
    if (text.length >= LINK_COMING_MIN_BYTES && this.comingLeft > 0) {
      this.comingLeft -= 1;
      if (this.comingLeft === 0) this.busyUntil = 0;
    }
    const parsed = parseServerFrame(text);
    if (!parsed.ok) {
      this.protocolFailure(this.socket);
      return;
    }
    const frame = parsed.value;
    if (frame.type === "welcome") {
      // Read while its link ended: the next one, still opening, is not welcomed by it.
      if (this.socket === socket) this.handleWelcome(frame);
    } else if (frame.type === "result") {
      this.noteAnswer(frame.id, text.length);
      const asked = this.pending.get(frame.id);
      this.handleResult(frame);
      if (asked !== undefined && !isReport(asked.kind))
        noteStep(
          `answer ${asked.kind}`,
          {
            took: began - asked.askedAt,
            ms: performance.now() - began,
            kb: text.length / 1024,
            call: frame.id,
          },
          asked.askedAt,
        );
    } else {
      this.handleEvent(frame);
      if (frame.stream !== LINK_BEAT_STREAM)
        noteStep(
          `news ${newsKind(frame)}`,
          { ms: performance.now() - began, kb: text.length / 1024 },
          began,
        );
    }
  }

  /** The JSON text of a message that came by `socket`: as it came, or unpacked (`unpackFrames`). */
  private async frameText(data: unknown, socket: WebSocketLike): Promise<string> {
    let text: string | undefined;
    const context = this.contexts.get(socket);
    if (typeof data === "string") {
      text = data;
    } else if (context !== undefined && data instanceof ArrayBuffer) {
      text = this.unpacked(new Uint8Array(data), context);
    } else if (context !== undefined && ArrayBuffer.isView(data)) {
      text = this.unpacked(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), context);
    } else if (isTextReader(data)) {
      const result = await data.text();
      if (typeof result === "string") text = result;
    }
    if (text === undefined) throw new Error("WebSocket message is not text");
    return text;
  }

  /** A packed frame's text: packed against what this link carried before it, or on its own by an older server. */
  private unpacked(message: Uint8Array, context: FrameContext): string {
    const { inflate, text } = this.options.unpackFrames as FrameUnpacker;
    if (message[0] !== FRAME_CONTEXT_MARK) return text(inflate(message));
    const frame = inflate(message.subarray(1), context.before);
    context.add(frame);
    return text(frame);
  }

  private handleWelcome(frame: z.output<typeof WelcomeFrame>, at?: number): void {
    const welcomedAt = at ?? this.clock();
    const previousInstanceId = this._instanceId;
    const instanceChanged =
      previousInstanceId !== undefined && previousInstanceId !== frame.instanceId;
    this._instanceId = frame.instanceId;
    this.capabilities = availableIn(frame.capabilities);
    if (this.options.knownHarnesses !== undefined) this._harnesses = frame.harnesses ?? [];
    this.welcomeReceived = true;
    const another = this.everOpen;
    this.everOpen = true;
    this.reconnectAttempt = 0;
    this.clearTryTimer();
    if (this.tryStartedAt !== undefined)
      this.connectMs = averaged(this.connectMs, welcomedAt - this.tryStartedAt);
    this.tryLimitMs = this.baseTryLimitMs();
    // The link's own welcome came first: a spare opened beside its try is not needed.
    this.dropSpare();
    this.setConnectionState("open");
    if (another)
      for (const listener of this.linkListeners) this.notifyListener(listener, undefined);
    this.resolveOpenWaiters();
    if (this.resting) this.tellRest();
    this.watchSilence();
    if (instanceChanged) {
      for (const record of this.subscriptions.values()) {
        record.lastSeq = 0;
        this.emitResync({
          reason: "instance-changed",
          stream: record.stream,
          instanceId: frame.instanceId,
        });
      }
    }
    void this.resumeSubscriptions(instanceChanged).then(
      (resumed) => {
        if (this.welcomeReceived) this.endOutage(welcomedAt, resumed);
      },
      () => {
        // A close during resume is retried after the next welcome.
      },
    );
  }

  /**
   * A large message announced (`LINK_COMING_MIN_BYTES`): the link is busy until it should have come, at half the link's
   * speed (unmeasured: a slow link's), plus the way back; messages announced one after another add up.
   */
  private noteComing(chars: number | undefined): void {
    if (chars === undefined) return;
    const kbPerSecond = this.averageKbPerSecond ?? COMING_UNMEASURED_KB_PER_SECOND;
    const ms = Math.min(
      COMING_LONGEST_MS,
      ((1.5 * chars) / 1024 / Math.max(1, kbPerSecond)) * 1000 + 2 * (this.usualRoundTripMs ?? 500),
    );
    this.busyUntil = Math.max(this.busyUntil, this.clock()) + ms;
    this.comingLeft += 1;
  }

  /**
   * The link's usual round trip: the median (the lower of the middle two) of the newest small answers' times. An answer's
   * time holds the server's too, and a call the server takes long over (an open waiting on omp, a cold stats read) is
   * rare among the quick ones, so it does not move the median; on a slow link nearly every answer is slow.
   */
  private get usualRoundTripMs(): number | undefined {
    if (this.roundTrips.length === 0) return undefined;
    const sorted = [...this.roundTrips].sort((left, right) => left - right);
    return sorted[(sorted.length - 1) >> 1];
  }

  /**
   * An answer's time since its call went out: a large one's size over it is the link's speed (`kbPerSecond`), a small
   * one's is a round trip of the link (`roundTripMs`).
   */
  private noteAnswer(id: string, chars: number): void {
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    const ms = this.clock() - pending.sentAt;
    if (chars >= SPEED_SAMPLE_CHARS) {
      this.averageKbPerSecond = averaged(
        this.averageKbPerSecond,
        chars / 1024 / Math.max(0.001, ms / 1000),
      );
    } else if (this.linkAskedAt !== undefined && pending.order < this.linkAskedOrder) {
      // It waited for a link that stalled: how long that took says nothing of the link's usual round trip.
    } else if (chars <= DELAY_SAMPLE_CHARS && Number.isFinite(ms) && ms >= 0) {
      this.roundTrips.push(ms);
      if (this.roundTrips.length > ROUND_TRIP_SAMPLES) this.roundTrips.shift();
    }
  }

  private handleResult(frame: z.output<typeof ResultFrame>): void {
    const pending = this.pending.get(frame.id);
    if (!pending) return;
    this.pending.delete(frame.id);
    if (pending.socket === this.socket) {
      this.answeredAt = this.clock();
      this.carriedOrder = Math.max(this.carriedOrder, pending.order);
      if (this.owedSince() === undefined) this.linkAskedAt = undefined;
    }
    pending.settled = true;
    this.removeAbortListener(pending);
    if (!frame.ok) {
      pending.deferred.reject(new AppFailure(frame.error));
      return;
    }
    const result = pending.result.safeParse(frame.value);
    if (!result.success) {
      // Most often the page is older than the app server: an update added to an answer what this page doesn't know.
      pending.deferred.reject(
        appFailure(
          "internal",
          "The server returned an invalid result. If the app was updated, reload this page.",
          false,
        ),
      );
      return;
    }
    pending.deferred.resolve(result.data);
  }

  private handleEvent(frame: z.output<typeof EventFrame>): void {
    if (frame.stream === LINK_BEAT_STREAM) {
      this.noteComing(linkBeatComing(frame.payload));
      return;
    }
    const record = this.subscriptions.get(frame.stream);
    if (!record?.active) return;
    if (frame.seq <= record.lastSeq) return;
    // A replay leaves out pieces of what it carries whole; the frame after them says where they began (`from`).
    const follows = (frame.from ?? frame.seq) === record.lastSeq + 1;
    // Still on its way for a caller that let the stream go just now: taken for this one's first, it hid all that the
    // server tells again (a chat opened again in the middle of a reply showed nothing of it). Only the answer to that
    // tells the two apart: what is told again need not begin with the stream's first event.
    for (const { leaves } of this.pending.values()) if (leaves === record.stream) return;
    if (record.lastSeq > 0 && !follows) {
      this.emitResync({ reason: "gap", stream: record.stream });
    }
    const payload = record.payload.safeParse(frame.payload);
    if (!payload.success) {
      // An event this page cannot read (a page older than the server, which added a field or a value since) is passed
      // over, and the stream says it may be behind (a chat's pane reads itself again). The link stays: closing it
      // brought the same event again after each reconnect, and the panels of an older page dropped their link at every
      // change of a Workbench thread (2026-12-01).
      record.lastSeq = frame.seq;
      this.emitResync({ reason: "invalid-event", stream: record.stream });
      return;
    }
    record.lastSeq = frame.seq;
    for (const listener of this.listenersOf(record)) {
      // A listener that an earlier listener for this event released gets nothing more of it.
      if (!record.active || !this.holdsListener(record, listener)) continue;
      try {
        listener(payload.data, frame.seq);
      } catch {
        // Consumer errors must not stop delivery to other listeners or the transport.
      }
    }
  }

  private createSubscription(
    stream: StreamKey,
    payload: z.ZodType,
    lastSeq: number,
    hasCursor: boolean,
  ): SubscriptionRecord {
    const record = {} as SubscriptionRecord;
    record.stream = stream;
    record.payload = payload;
    record.holders = new Set();
    record.lastSeq = lastSeq;
    record.hasCursor = hasCursor;
    record.subscribed = false;
    record.asked = createDeferred();
    record.historyLost = false;
    record.active = true;
    return record;
  }

  private addHolder(
    record: SubscriptionRecord,
    listener: ((payload: unknown, seq: number) => void) | undefined,
    missed = false,
  ): SubscriptionHolder {
    const holder: SubscriptionHolder = { listeners: new Set(), missed, released: false };
    if (listener) holder.listeners.add(listener);
    record.holders.add(holder);
    return holder;
  }

  /** One caller's handle on the stream: its listeners and its unsubscribe are its own, the stream is shared. */
  private handleFor(
    record: SubscriptionRecord,
    holder: SubscriptionHolder,
  ): AppClientSubscription<unknown> {
    return {
      get stream() {
        return record.stream;
      },
      get lastSeq() {
        return record.lastSeq;
      },
      get historyLost() {
        return record.historyLost || holder.missed;
      },
      onEvent: (listener: (payload: unknown, seq: number) => void) => {
        if (holder.released) return () => undefined;
        holder.listeners.add(listener);
        return () => {
          holder.listeners.delete(listener);
        };
      },
      unsubscribe: () => this.releaseHolder(record, holder),
    };
  }

  /** Every listener any holder attached, each once: a listener two callers attached gets each event once. */
  private listenersOf(record: SubscriptionRecord): Array<(payload: unknown, seq: number) => void> {
    const listeners = new Set<(payload: unknown, seq: number) => void>();
    for (const holder of record.holders) {
      for (const listener of holder.listeners) listeners.add(listener);
    }
    return [...listeners];
  }

  private holdsListener(
    record: SubscriptionRecord,
    listener: (payload: unknown, seq: number) => void,
  ): boolean {
    for (const holder of record.holders) {
      if (holder.listeners.has(listener)) return true;
    }
    return false;
  }

  /** Lets one caller's hold go: its listeners go with it, and the stream ends only when no caller holds it. */
  private async releaseHolder(
    record: SubscriptionRecord,
    holder: SubscriptionHolder,
  ): Promise<void> {
    if (holder.released) return;
    holder.released = true;
    holder.listeners.clear();
    record.holders.delete(holder);
    if (record.holders.size === 0) await this.unsubscribeRecord(record);
  }

  private async unsubscribeRecord(record: SubscriptionRecord): Promise<void> {
    if (!record.active) return;
    record.active = false;
    record.subscribed = false;
    if (this.subscriptions.get(record.stream) === record) this.subscriptions.delete(record.stream);
    record.holders.clear();
    if (!this.socket || !this.welcomeReceived || this.disposed) return;
    const id = this.nextRequestId();
    const frame = UnsubscribeFrame.parse({ type: "unsubscribe", id, stream: record.stream });
    await this.request(frame, z.null());
  }

  private async subscribeRecord(
    record: SubscriptionRecord,
    afterSeq: number | undefined,
    signal: PortCallOptions["signal"],
  ): Promise<void> {
    if (!record.active) throw appFailure("cancelled", "Subscription was removed", false);
    const id = this.nextRequestId();
    const input = {
      type: "subscribe" as const,
      id,
      stream: record.stream,
      ...(afterSeq === undefined ? {} : { afterSeq }),
    };
    const frame = SubscribeFrame.parse(input);
    try {
      await this.request(frame, SubscribeResult, { signal });
      record.subscribed = true;
    } catch (error) {
      if (afterSeq !== undefined && isConflict(error)) {
        // The server no longer holds the events after `afterSeq`. A consumer that had events must refetch; a first
        // subscription from zero had none, so it follows live events without a resync.
        if (record.lastSeq > 0) this.emitResync({ reason: "stale-resume", stream: record.stream });
        record.lastSeq = 0;
        record.historyLost = true;
        const retryId = this.nextRequestId();
        const retry = SubscribeFrame.parse({
          type: "subscribe",
          id: retryId,
          stream: record.stream,
        });
        await this.request(retry, SubscribeResult, { signal });
        record.subscribed = true;
        return;
      }
      throw error;
    }
  }

  /**
   * Subscribes the link's streams again after a welcome, all at once (one round trip for all of them, not one each):
   * how many it resumed.
   */
  private async resumeSubscriptions(
    instanceChanged: boolean,
  ): Promise<{ streams: number; slowest?: { stream: string; ms: number } }> {
    const records = [...this.subscriptions.values()].filter(
      (record) => record.active && record.subscribed,
    );
    let slowest: { stream: string; ms: number } | undefined;
    await Promise.all(
      records.map(async (record) => {
        if (!record.active || !record.subscribed || this.disposed || !this.welcomeReceived) return;
        const started = this.clock();
        // Asked for from its start, and none of its events came yet (the server is new, or a chat's file held them all).
        // From its start it brings only what is in no file, so what happened while the link was down is read instead.
        if (!instanceChanged && record.hasCursor && record.lastSeq === 0)
          this.emitResync({ reason: "stale-resume", stream: record.stream });
        try {
          await this.subscribeRecord(
            record,
            instanceChanged || (record.lastSeq === 0 && !record.hasCursor)
              ? undefined
              : record.lastSeq,
            undefined,
          );
        } catch (error) {
          // A link lost during resume: the next one's welcome resumes the stream, and has begun to when a spare took the
          // lost one's place at once. Told from a refusal by whether a link was welcomed, such a stream was ended for good
          // (until 2026-12-24): the line was up, and chats, lists and drafts stood still until the page was loaded again.
          if (error instanceof LinkLost || this.disposed) return;
          // A refusal from the server is final for this record: stop it and tell consumers instead of going silent. The
          // record leaves the map, so a later subscribe to the stream makes a fresh record instead of joining this dead one.
          record.active = false;
          record.subscribed = false;
          if (this.subscriptions.get(record.stream) === record)
            this.subscriptions.delete(record.stream);
          record.holders.clear();
          this.emitResync({
            reason: "subscription-failed",
            stream: record.stream,
            error: asAppFailure(error, appFailure("internal", "Resubscribe failed", false))
              .appError,
          });
        }
        const ms = this.clock() - started;
        // Its port and event: a chat's scope names the chat, which the report needs not.
        if (slowest === undefined || ms > slowest.ms)
          slowest = { stream: record.stream.split("/").slice(0, 2).join("/"), ms };
      }),
    );
    return slowest === undefined
      ? { streams: records.length }
      : { streams: records.length, slowest };
  }

  private callPort<P extends Port>(
    port: P,
    methodName: string,
    args: unknown,
    options?: PortCallOptions,
  ): Promise<unknown> {
    const method = port.methods[methodName];
    if (!method)
      return Promise.reject(appFailure("invalid_args", `Unknown method ${methodName}`, false));
    const parsedArgs = method.args.safeParse(args);
    if (!parsedArgs.success)
      return Promise.reject(appFailure("invalid_args", "Invalid port arguments", false));
    const ask = (): Promise<unknown> =>
      this.waitForOpen(options?.signal).then(() =>
        this.askOpen(port.name, methodName, method.result, parsedArgs.data, options),
      );
    return askedAgain(port.name, methodName, parsedArgs.data)
      ? this.untilAnswered(ask, goneIsDone(port.name, methodName))
      : ask();
  }

  /**
   * Makes a call until its answer comes: again, once the link is back, when the link was lost before it. A list that
   * was loading then shows as it comes; it is no failure of the list. For what may be asked twice (`askedAgain`).
   */
  private async untilAnswered(ask: () => Promise<unknown>, goneIsDone: boolean): Promise<unknown> {
    const tries = new Tries(AGAIN_TRIES, AGAIN_WITHIN_MS, this.clock);
    for (let again = false; ; again = true) {
      const last = tries.begin();
      try {
        return await ask();
      } catch (failure) {
        if (again && goneIsDone && isNotFound(failure)) return null;
        if (!(failure instanceof LinkLost) || this.disposed || last) throw failure;
        await this.lossHeard();
      }
    }
  }

  /** Waits until the link that failed a send says that it is gone, so that the next try waits for the one after it. */
  private lossHeard(): Promise<void> {
    if (this._connectionState !== "open" || this.timers.setTimeout === undefined)
      return Promise.resolve();
    return new Promise((resolve) => {
      this.timers.setTimeout?.(resolve, LOSS_HEARD_MS);
    });
  }

  /** Sends a call over the open link; its time counts from there. */
  private askOpen(
    portName: Port["name"],
    methodName: string,
    result: z.ZodType,
    args: unknown,
    options: PortCallOptions | undefined,
  ): Promise<unknown> {
    const id = this.nextRequestId();
    const frame = CallFrame.parse({
      type: "call",
      id,
      port: portName,
      method: methodName,
      args,
    });
    const answer = this.request(frame, result, options);
    const times = this.times;
    const kind = callKind(frame);
    if (
      times === undefined ||
      (portName === AppPort.name && (methodName === "reportTimes" || methodName === "reportEvents"))
    )
      return answer;
    // From the frame going out to its answer: what the person waited on, past any wait for the link to open.
    const started = this.clock();
    const done = () => times.call(kind, this.clock() - started);
    answer.then(done, done);
    return answer;
  }

  private request<ResultSchema extends z.ZodType>(
    frame: RequestFrame,
    result: ResultSchema,
    options: PortCallOptions = {},
  ): Promise<z.output<ResultSchema>> {
    if (this.disposed) return Promise.reject(appFailure("cancelled", "Client disposed", false));
    const socket = this.socket;
    if (!socket || !this.welcomeReceived) {
      return Promise.reject(new LinkLost("Not connected to the server"));
    }
    if (options.signal?.aborted)
      return Promise.reject(appFailure("cancelled", "The request was canceled", false));
    const id = frame.id;
    this.asked += 1;
    const pending: PendingRequest = {
      deferred: createDeferred(),
      result,
      socket,
      sentAt: this.clock(),
      order: this.asked,
      mayGo: !isLostWithLink(frame),
      kind: callKind(frame),
      askedAt: performance.now(),
      signal: options.signal,
      ...(frame.type === "unsubscribe" ? { leaves: frame.stream } : {}),
      settled: false,
    };
    this.pending.set(id, pending);
    const abortListener = () => {
      if (pending.settled) return;
      this.pending.delete(id);
      pending.settled = true;
      this.sendCancel(id, socket);
      pending.deferred.reject(appFailure("cancelled", "The request was canceled", false));
    };
    pending.abortListener = abortListener;
    options.signal?.addEventListener("abort", abortListener, { once: true });
    const text = serializeFrame(frame);
    if (text.length > 1024 * SENDING_KB_PER_SECOND)
      this.sendingUntil =
        Math.max(this.clock(), this.sendingUntil) + text.length / 1.024 / SENDING_KB_PER_SECOND;
    try {
      socket.send(text);
    } catch {
      this.pending.delete(id);
      pending.settled = true;
      this.removeAbortListener(pending);
      pending.deferred.reject(new LinkLost("Could not send data to the server"));
    }
    return pending.deferred.promise as Promise<z.output<ResultSchema>>;
  }

  private sendCancel(id: string, socket: WebSocketLike): void {
    if (this.disposed || this.socket !== socket) return;
    try {
      socket.send(serializeFrame(CancelFrame.parse({ type: "cancel", id })));
    } catch {
      // The call already rejected as cancelled; a closed socket needs no further action.
    }
  }

  private removeAbortListener(pending: PendingRequest): void {
    const listener = pending.abortListener;
    if (listener) pending.signal?.removeEventListener("abort", listener);
  }

  private nextRequestId(): RequestId {
    this.requestCounter += 1;
    return RequestId.parse(`request-${this.requestCounter}`);
  }

  /** Whether a call can go out now: while a link check runs (`checkLink`) it waits, as for a link that is opening. */
  private get isUsable(): boolean {
    return (
      this._connectionState === "open" &&
      this.socket !== undefined &&
      this.welcomeReceived &&
      this.linkCheck === undefined
    );
  }

  private waitForOpen(signal?: PortCallOptions["signal"], isFirst = false): Promise<void> {
    if (this.disposed) return Promise.reject(appFailure("cancelled", "Client disposed", false));
    if (this.isUsable) return Promise.resolve();
    if (this.closedFailure) return Promise.reject(this.closedFailure);
    if (signal?.aborted)
      return Promise.reject(appFailure("cancelled", "The request was canceled", false));
    const waiter: OpenWaiter = { deferred: createDeferred(), signal, isFirst };
    this.openWaiters.add(waiter);
    const abortListener = () => {
      this.openWaiters.delete(waiter);
      waiter.deferred.reject(appFailure("cancelled", "The request was canceled", false));
    };
    waiter.abortListener = abortListener;
    signal?.addEventListener("abort", abortListener, { once: true });
    return waiter.deferred.promise.finally(() =>
      signal?.removeEventListener("abort", abortListener),
    );
  }

  private resolveOpenWaiters(): void {
    const waiters = [...this.openWaiters].sort((a, b) => Number(b.isFirst) - Number(a.isFirst));
    for (const waiter of waiters) {
      this.openWaiters.delete(waiter);
      const listener = waiter.abortListener;
      if (listener) waiter.signal?.removeEventListener("abort", listener);
      waiter.deferred.resolve();
    }
  }

  private rejectOpenWaiters(error: AppFailure): void {
    for (const waiter of this.openWaiters) {
      this.openWaiters.delete(waiter);
      const listener = waiter.abortListener;
      if (listener) waiter.signal?.removeEventListener("abort", listener);
      waiter.deferred.reject(error);
    }
  }

  private rejectPending(error: AppFailure): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.settled = true;
      this.removeAbortListener(pending);
      pending.deferred.reject(error);
    }
  }

  private setConnectionState(
    state: ConnectionState,
    error?: AppError,
    refusal?: ConnectionStateEvent["refusal"],
  ): void {
    if (this._connectionState === state && error === undefined && state !== "connecting") return;
    this._connectionState = state;
    noteStep(`link ${state}`);
    const event = {
      state,
      attempt: this.reconnectAttempt,
      ...(error ? { error } : {}),
      ...(refusal ? { refusal } : {}),
    };
    for (const listener of this.stateListeners) this.notifyListener(listener, event);
  }

  private notifyListener<T>(listener: (event: T) => void, event: T): void {
    try {
      listener(event);
    } catch {
      // A consumer listener cannot be allowed to break transport cleanup or other listeners.
    }
  }

  private emitResync(event: ResyncEvent): void {
    for (const listener of this.resyncListeners) this.notifyListener(listener, event);
  }

  private handleConnectionFailure(error: AppFailure): void {
    this.rejectPending(error);
    if (!this.disposed) this.scheduleReconnect();
  }

  private protocolFailure(socket: WebSocketLike | undefined): void {
    this.rejectPending(appFailure("internal", "The server sent invalid data", false));
    if (socket && this.socket === socket) {
      try {
        // 4002, not the protocol's 1002: a browser's close() takes only 1000 and 3000 to 4999 and throws for the rest,
        // which left each link the page gave up on open with the server until the page was reloaded.
        socket.close(4002, "invalid server frame");
      } catch {
        this.scheduleReconnect();
      }
    } else if (!this.disposed) {
      this.scheduleReconnect();
    }
  }

  /** The next try, after the backoff; `immediate` after a try that was dropped for taking long, whose wait is spent. */
  private scheduleReconnect(immediate = false): void {
    if (this.disposed || this.terminal || this.reconnectTimer !== undefined) return;
    const nextAttempt = this.reconnectAttempt + 1;
    if (this.reconnect.maxAttempts !== undefined && nextAttempt > this.reconnect.maxAttempts) {
      const error = appFailure("unavailable", "Could not reconnect to the server", false);
      this.closedFailure = error;
      this.outage = undefined;
      this.setConnectionState("closed");
      this.rejectOpenWaiters(error);
      return;
    }
    this.reconnectAttempt = nextAttempt;
    this.setConnectionState(this.everOpen ? "reconnecting" : "connecting");
    const exponent = Math.max(0, nextAttempt - 1);
    const delay = immediate
      ? 0
      : Math.min(
          this.resting
            ? Math.max(REST_RETRY_MS, this.reconnect.maxDelayMs)
            : this.reconnect.maxDelayMs,
          this.reconnect.baseDelayMs * 2 ** exponent,
        );
    if (!this.timers.setTimeout) {
      this.connectNow();
      return;
    }
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connectNow();
    }, delay);
  }
}

export function createAppClient(options: CreateAppClientOptions): AppClient {
  if (options.url.length === 0 || options.token?.length === 0) {
    throw appFailure("invalid_args", "url is required, and a token when one is given", false);
  }
  return new AppClientImpl(options);
}
