/**
 * The app's own server parts behind Workbench's threads, for the courses here. They are typed for Bun and these tests for
 * a page, so they are loaded by their path, and their types said here as far as a course uses them.
 */
import type {
  StreamKey,
  WorkThreadAnswer,
  WorkThreadEntry,
  WorkThreadId,
  WorkThreadQuestion,
  WorkThreadQuestionClock,
  WorkThreadSummary,
} from "@omp-app/contracts";

type Json = Record<string, unknown>;

/** `threads/store.ts`. */
export interface Store {
  list(): readonly WorkThreadSummary[];
  read(id: string): {
    readonly summary: WorkThreadSummary;
    readonly entries: readonly WorkThreadEntry[];
  } | null;
  askOf(
    id: string,
    ask: string,
  ): {
    readonly questions: readonly WorkThreadQuestion[];
    readonly answers: ReadonlyMap<string, WorkThreadAnswer>;
    readonly sent: ReadonlySet<string>;
  } | null;
  subscribe(listener: (summary: WorkThreadSummary, entry?: WorkThreadEntry) => void): () => void;
  settled(): Promise<unknown>;
}

/** What is kept beside the threads, each in a file of its own. */
export interface Beside {
  all(): unknown;
  subscribe(changed: () => void): () => void;
}
export interface Shares extends Beside {
  chatsOf(summary: WorkThreadSummary): readonly string[];
}
export interface Clock extends WorkThreadQuestionClock {
  readonly thread: WorkThreadId;
  readonly ask: string;
  readonly question: string;
}
export interface Clocks extends Beside {
  start(goAhead: (clock: Clock) => Promise<unknown>): void;
  set(clocks: readonly Clock[]): Promise<void>;
}
export interface Away {
  start(back: (back: readonly { readonly thread: WorkThreadId }[]) => void): void;
}

/** `ports/A0/tasks.ts`: what waits for the chats. */
export interface Queue {
  restore(): Promise<void>;
  onTurnEnd(chat: string): void;
  tell(chat: string, text: string, extras?: Json): Promise<void>;
  saved(): Promise<void>;
  close(): void;
}

/** `ports/A0/work-threads.ts`. */
export interface Threads {
  readonly registration: {
    readonly handlers: Record<string, (args: unknown, call: unknown) => unknown>;
  };
  stop(): void;
  tellUntold(): Promise<void>;
  goAhead(clock: Clock): Promise<unknown>;
  cameBack(threads: readonly WorkThreadId[]): void;
}

const SOURCES = "../../../../packages/server/src";
const load = async <Parts>(path: string): Promise<Parts> =>
  (await import(`${SOURCES}/${path}`)) as Parts;
type Opened<Part> = { open(store: Store, ...more: unknown[]): Promise<Part> };

export const { WorkThreadStore } = await load<{
  WorkThreadStore: { open(folder: string, options: Json): Promise<Store> };
}>("threads/store");
export const { ThreadEtas } = await load<{ ThreadEtas: Opened<Beside> }>("threads/etas");
export const { SharedThreads } = await load<{ SharedThreads: Opened<Shares> }>("threads/shared");
export const { PutAway } = await load<{ PutAway: Opened<Away> }>("threads/put-away");
export const { QuestionTypes } = await load<{ QuestionTypes: Opened<Beside> }>(
  "threads/question-types",
);
export const { QuestionClocks } = await load<{ QuestionClocks: Opened<Clocks> }>(
  "threads/question-clocks",
);
export const { ThreadPlans } = await load<{ ThreadPlans: Opened<Beside> }>("threads/plans");
export const { answerThreadCall } = await load<{
  answerThreadCall(
    store: Store,
    chat: Json,
    call: Json,
    context: Json,
  ): Promise<{
    readonly content: readonly { readonly text: string }[];
    readonly isError?: boolean;
  }>;
}>("threads/agent");
export const { createWorkThreadsRuntime } = await load<{
  createWorkThreadsRuntime(context: Json): Threads;
}>("ports/A0/work-threads");
export const { TaskQueue, tasksFile } = await load<{
  TaskQueue: new (context: Json) => Queue;
  tasksFile(path: string): {
    load(): Promise<unknown>;
    save(tasks: unknown): Promise<void>;
  };
}>("ports/A0/tasks");
export const { createStatusRuntime } = await load<{
  createStatusRuntime(context: Json): { readonly registration: unknown; stop(): void };
}>("ports/A0/status");
export const { createDraftStoreRegistration } = await load<{
  createDraftStoreRegistration(context: Json): unknown;
}>("modules/A1/ports/draft-store");
export const { DraftConflict } = await load<{
  DraftConflict: new (now: string | null) => Error;
}>("modules/A1/drafts/store");

/** `replay.ts`, as far as what is published here goes through it. */
export interface Replay {
  publish(stream: StreamKey, payload: unknown, part?: unknown): unknown;
  latestSeq(stream: StreamKey): number;
  registerStreamActivity(prefix: string, listener: unknown): () => void;
}
