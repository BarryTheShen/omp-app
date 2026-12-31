/**
 * The parts of the server that make the lists of chats, beside those every course of the pages runs on
 * (`pages/server.ts`): the store of the chats' files, the pins, the persistent agents, the running list and the helpers.
 */
import type { StreamKey } from "@omp-app/contracts";
import type { A0Runtime } from "../pages/server";

type Json = Record<string, unknown>;
// biome-ignore lint/suspicious/noExplicitAny: the server's own types are Bun's, and these tests a page's
type Any = any;

/** A port and what answers it. */
export interface Registration {
  readonly port: { readonly name: string };
  readonly handlers: Record<string, (args: unknown, call: unknown) => unknown>;
}

/** `ports/A0`, as far as the lists use it beside what a chat's page does. */
export interface ListsRuntime extends A0Runtime {
  readonly views: Any;
  readonly continuing: Any;
  readonly usagePauses: Any;
  readonly waiting: { waitingFor(chat: string): boolean; onWaitingChange(heard: () => void): Any };
  firstPromptOf(chat: string): string | undefined;
  forgetWaiting(chat: string): void;
  abortTurn(chat: string, call: unknown): Promise<unknown>;
  cancelContinue(chat: string): void;
  persistentChanged(chat: string): void;
  tellAtWork(): void;
}

export interface Files {
  listSessions(args: Json): Promise<{ readonly sessions: readonly Json[] }>;
  findSession(id: string): Promise<Json | undefined>;
  readSessionRow(file: string): Promise<Json>;
  resolveThread(id: string): Promise<Any>;
  newestCopy(file: string, id: string): Promise<Any>;
  isGone(file: string): boolean;
  refreshed(): Promise<void>;
  close(): Promise<void>;
}

export interface Registry {
  has(chat: string): boolean;
  held(): readonly { readonly threadId: string; readonly busy: boolean }[];
  busyOf(chat: string): boolean | undefined;
  stop(chat: string, own: number): Promise<void>;
  onHeldChange(heard: () => void): () => void;
  onBusyChange(heard: () => void): () => void;
  onPauseChange(heard: () => void): () => void;
  onTitleChange(heard: () => void): () => void;
}

export interface Book {
  has(chat: string): boolean;
  list(): readonly { readonly chat: string }[];
  subscribe(heard: (chat: string) => void): () => void;
  readonly toTell: Any;
}

export interface Helpers {
  list(): unknown;
  endsOf(file: string): unknown;
  subscribe(heard: () => void): () => void;
  close(): Promise<void>;
}

const SOURCES = "../../../../packages/server/src";
const load = async <Parts>(path: string): Promise<Parts> =>
  (await import(`${SOURCES}/${path}`)) as Parts;

export const { createServerSessionFileStore } = await load<{
  createServerSessionFileStore(options: Json): Files;
}>("modules/A1/sessions/compose");
export const { sessionBucketPath } = await load<{
  sessionBucketPath(folder: string, root: string, options: Json): string;
}>("modules/A1/sessions/paths");
export const { LISTING_READ_LIMITS, REFRESH_READ_LIMITS } = await load<{
  LISTING_READ_LIMITS: { largeBytes: number };
  REFRESH_READ_LIMITS: { largeBytes: number };
}>("modules/A1/sessions/read-budget");
export const { sessionDisplayTitle } = await load<{ sessionDisplayTitle(title: string): string }>(
  "modules/A1/sessions/title-card",
);
export const { SessionPinStoreService } = await load<{
  SessionPinStoreService: new (
    options: Json,
  ) => { list(): Promise<{ readonly pins: readonly { readonly sessionId: string }[] }> };
}>("modules/A1/pins/session-pin-store");
export const { createSessionFileStoreRegistration, mapSession } = await load<{
  createSessionFileStoreRegistration(context: Json): Registration;
  mapSession(file: Json): unknown;
}>("modules/A1/ports/session-file-store");
export const { createSessionPinStoreRegistration } = await load<{
  createSessionPinStoreRegistration(context: Json): Registration;
}>("modules/A1/ports/session-pin-store");
export const { FileWatchRegistry } = await load<{
  FileWatchRegistry: new (options: Json) => unknown;
}>("modules/A1/fs/file-watch-registry");
export const { PersistentBook } = await load<{
  PersistentBook: { open(options: Json): Promise<Book> };
}>("persistent/book");
export const { createPersistentChats } = await load<{
  createPersistentChats(context: Json): {
    readonly registration: Registration;
    readonly marks: unknown;
    list(): Promise<unknown>;
  };
}>("persistent/runtime");
export const { ChatHelpersBook } = await load<{
  ChatHelpersBook: { open(path: string, options?: Json): Promise<Helpers> };
}>("chat-helpers");
export const { createRunningChatsRuntime, processChanges, runningChatTitle } = await load<{
  processChanges(registry: Registry): ((heard: () => void) => () => void)[];
  createRunningChatsRuntime(context: Json): { readonly registration: Registration; stop(): void };
  runningChatTitle(chat: string, from: Json): Promise<string | null>;
}>("ports/A0/running-chats");
export const { createQuestionsRuntime } = await load<{
  createQuestionsRuntime(context: Json): { readonly registration: Registration; stop?(): void };
}>("ports/A0/questions");
export const { createStatusRuntime } = await load<{
  createStatusRuntime(context: Json): { readonly registration: Registration };
}>("ports/A0/status");

/** What is said on a stream, and who hears it. */
export interface Replay {
  publish(stream: StreamKey, payload: unknown): unknown;
  subscribe(stream: StreamKey, heard: (event: { readonly payload: unknown }) => void): () => void;
  latestSeq(stream: StreamKey): number;
  registerStreamActivity(...of: unknown[]): unknown;
}
