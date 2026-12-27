/**
 * The app's own server parts that a course runs on. They are typed for Bun and these tests for a page, whose timers
 * differ, so they are loaded by their path, and their types said here as far as a course uses them.
 */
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
export const { ompStandIn } = await load<{ ompStandIn(): unknown }>("test-fixtures/harnesses");
export const { OmpProcessRegistry } = await load<{
  OmpProcessRegistry: new (options: { createProcess(): unknown }) => unknown;
}>("process");
export const { Dispatcher } = await load<{ Dispatcher: new (options: Json) => Dispatcher }>(
  "dispatcher",
);
export const { createPortRegistry } = await load<{
  createPortRegistry(ports: readonly unknown[]): unknown;
}>("registry/ports");
export const { EventReplayHub } = await load<{ EventReplayHub: new () => object }>("replay");
export const { chatAnswersInOrder } = await load<{
  chatAnswersInOrder(fileOf: (id: string) => unknown): unknown;
}>("answer-order");
export const { readEntryWindow } = await load<{
  readEntryWindow(file: string, asked: Json): Promise<object>;
}>("modules/A1/sessions/window");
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
