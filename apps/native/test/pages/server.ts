/**
 * The app's own server parts that a course runs on. They are typed for Bun and these tests for a page, whose timers
 * differ, so they are loaded by their path, and their types said here as far as a course uses them.
 */
import { open } from "node:fs/promises";
import type { ServerFrame, StreamKey } from "@omp-app/contracts";

type Json = Record<string, unknown>;

/** `chat-program/events.ts`: what a chat's program tells of a run. */
export interface SessionEventStream {
  setOptions(options: Json): void;
  forward(event: Json): void;
  live(): readonly Json[];
}

/** `ports/A0`: the server's chats. */
export interface A0Runtime {
  readonly registrations: readonly unknown[];
  adopt(process: unknown, hello: unknown, options: { readonly restartWhenSettled: boolean }): void;
  sessionFileOf(id: string): unknown;
  goOnWithWaiting(): Promise<unknown>;
  dispose(): Promise<unknown>;
}

interface Session {
  receive(text: string): void;
}
interface Connection {
  readonly id: string;
  send(frame: ServerFrame, after?: StreamKey): unknown;
  follows(stream: StreamKey, seq: number): unknown;
  drop(stream: StreamKey): unknown;
  hold(stream: StreamKey): unknown;
  release(stream: StreamKey): unknown;
  close(): void;
  isOpen(): boolean;
}
export interface Dispatcher {
  open(connection: Connection, device: string): Session;
  close(session: Session, how: { readonly code: number }): void;
}

interface PacedLink {
  open(): void;
  close(): void;
  pong(ping: unknown): void;
  send(frame: ServerFrame, after?: StreamKey): unknown;
  follows(stream: StreamKey, seq: number): unknown;
  drop(stream: StreamKey): unknown;
  hold(stream: StreamKey): unknown;
  release(stream: StreamKey): unknown;
}

/** `ports/A0`: what a server keeps of its chats' messages for the next one. */
interface Keeps {
  written(): Promise<void>;
}
type Keeper = { readonly prototype: Keeps };

const SOURCES = "../../../../packages/server/src";
const load = async <Parts>(path: string): Promise<Parts> =>
  (await import(`${SOURCES}/${path}`)) as Parts;

export const { SessionEventStream } = await load<{
  SessionEventStream: new (emit: (event: unknown) => void) => SessionEventStream;
}>("chat-program/events");
/** omp's own event as the chat's stream carries it. */
export const { appEvent } = await load<{ appEvent(event: unknown): Json }>("chat-host/omp-events");
export const { createA0Runtime } = await load<{ createA0Runtime(context: unknown): A0Runtime }>(
  "ports/A0",
);
export const { ompStandIn } = await load<{ ompStandIn(own?: Json): unknown }>(
  "test-fixtures/harnesses",
);
export const { OmpProcessRegistry } = await load<{
  OmpProcessRegistry: new (options: { createProcess(): unknown }) => unknown;
}>("process");
export const { Dispatcher } = await load<{ Dispatcher: new (options: Json) => Dispatcher }>(
  "dispatcher",
);
export const { createPortRegistry } = await load<{
  createPortRegistry(ports: readonly unknown[]): unknown;
}>("registry/ports");
export const { EventReplayHub } = await load<{ EventReplayHub: new (limit?: number) => object }>(
  "replay",
);
export const { chatAnswersInOrder } = await load<{
  chatAnswersInOrder(fileOf: (id: string) => unknown): unknown;
}>("answer-order");
export const { readEntryWindow } = await load<{
  readEntryWindow(file: string, asked: Json): Promise<object>;
}>("modules/A1/sessions/window");
export const { saidSince, statusAtEnd } = await load<{
  saidSince(file: string, at: number): Promise<string[]>;
  statusAtEnd(file: string): Promise<string>;
}>("modules/A1/sessions/summary");
const { WaitingMessages } = await load<{ WaitingMessages: Keeper }>("ports/A0/waiting-messages");
const { TakenSends } = await load<{ TakenSends: Keeper }>("ports/A0/taken-sends");
const { writesDone } = await load<{ writesDone(withinMs: number): Promise<void> }>(
  "modules/A1/fs/atomic-file",
);
export const { PacedLink } = await load<{
  PacedLink: new (options: {
    write(frame: ServerFrame): number;
    ping(ping: unknown): void;
  }) => PacedLink;
}>("paced-link");
export const { LinkBeat, LINK_BEAT_LOOK_MS } = await load<{
  LinkBeat: new () => { due(now: number, last: number): ServerFrame | null };
  LINK_BEAT_LOOK_MS: number;
}>("link-beat");

type Does = (this: object, ...args: unknown[]) => unknown;

/** What the servers of a course read and write of their own files: a course goes on once that is through. */
export class Disk {
  /** A server that just began still reads what the one before it kept. */
  isBeginning = false;
  /** Sends that wait for what that one had taken. */
  #sends = 0;
  readonly #keepers = new Set<Keeps>();
  #restore: (() => void)[] = [];

  /** What `keeper` still reads or writes is waited for too. */
  waitsFor(keeper: Keeps): void {
    this.#keepers.add(keeper);
  }

  /** `any`: a file to try the disk on. */
  async begins(any: string): Promise<void> {
    const file = await open(any, "w");
    // It is not waited for: a course writes dozens of files.
    this.#instead(Object.getPrototypeOf(file), "sync", () => async () => undefined);
    await file.close();
    const { prototype: waiting } = WaitingMessages;
    this.#instead(waiting, "keep", (does) => this.#heard(does));
    this.#instead(waiting, "starts", (does) => this.#heard(does));
    this.#instead(TakenSends.prototype, "once", (does) => this.#heard(this.#once(does)));
    const left = Object.getOwnPropertyDescriptor(waiting, "left") as PropertyDescriptor;
    const disk = this;
    Object.defineProperty(waiting, "left", {
      ...left,
      get(this: object) {
        // Looked at as soon as it is read.
        disk.isBeginning = false;
        return left.get?.call(this);
      },
    });
    this.#restore.push(() => Object.defineProperty(waiting, "left", left));
  }

  #instead(of: object, name: string, by: (does: Does) => Does): void {
    const methods = of as Record<string, Does>;
    const does = methods[name] as Does;
    methods[name] = by(does);
    this.#restore.push(() => {
      methods[name] = does;
    });
  }

  #heard(does: Does): Does {
    const keepers = this.#keepers;
    return function (...args) {
      keepers.add(this as Keeps);
      return does.apply(this, args);
    };
  }

  /** A send may wait for what the server before had taken. */
  #once(does: Does): Does {
    const disk = this;
    return function (id, send, repeated, ...more) {
      disk.#sends += 1;
      let waits = true;
      const goes = (then: unknown) => () => {
        if (waits) disk.#sends -= 1;
        waits = false;
        return (then as () => unknown)();
      };
      return does.apply(this, [id, goes(send), goes(repeated), ...more]);
    };
  }

  ends(): void {
    for (const restore of this.#restore.splice(0)) restore();
  }

  clears(): void {
    this.isBeginning = false;
    this.#sends = 0;
    this.#keepers.clear();
  }

  get isRead(): boolean {
    return !this.isBeginning && this.#sends === 0;
  }

  async rests(): Promise<void> {
    for (const keeper of this.#keepers) await keeper.written();
    await writesDone(1_000);
  }
}
