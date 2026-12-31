/**
 * The machine of a course: a few chats, each with its stand-in for omp, and the server of the moment with the app's own
 * Workbench: its threads' files, what is kept beside them, the queue of what the chats are told, and the ports the pages
 * ask. The server ends at any moment, also between writing a file and telling of it (`endsIn`).
 */
import {
  AppFailure,
  type CapabilityKey,
  CapabilityMap,
  QuestionsPort,
  SessionFileStore,
  type StreamKey,
  WelcomeFrame,
  WORK_THREAD_ETAS_SECTION,
  WORK_THREAD_PLANS_SECTION,
  WORK_THREAD_QUESTION_CLOCKS_SECTION,
  WORK_THREAD_QUESTION_TYPES_SECTION,
  WORK_THREAD_SHARES_SECTION,
  type WorkThreadEntry,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import type { Clock } from "../pages/clock";
import { ChatFile, type Json, Omp, textOf } from "../pages/omp";
import { HOST_CAN, type Home, type Line, Pipe } from "../pages/place";
import {
  type A0Runtime,
  chatAnswersInOrder,
  createA0Runtime,
  createPortRegistry,
  Dispatcher,
  EventReplayHub,
  OmpProcessRegistry,
  saidSince,
  statusAtEnd,
} from "../pages/server";
import {
  type Away,
  answerThreadCall,
  type Beside,
  type Clocks,
  createDraftStoreRegistration,
  createStatusRuntime,
  createWorkThreadsRuntime,
  DraftConflict,
  PutAway,
  type Clock as QuestionClock,
  QuestionClocks,
  QuestionTypes,
  type Queue,
  type Replay,
  SharedThreads,
  type Shares,
  type Store,
  TaskQueue,
  ThreadEtas,
  ThreadPlans,
  type Threads,
  tasksFile,
  WorkThreadStore,
} from "./parts";

export const THREADS_CAN: readonly CapabilityKey[] = [
  ...HOST_CAN,
  "host.drafts",
  "host.status",
  "host.threads-send-once",
  "host.threads-waiting",
  "host.threads-shared",
  "host.question-types",
  "host.question-clocks",
  "host.quotes",
  "host.threads-since",
  "host.thread-tails",
];

/** How long the disk takes for what is read of a chat's file: news can come between two answers. */
const READS_MS = 12;

/** One chat: its file, and its program while it runs. */
export class Chat implements Home {
  readonly file: ChatFile;
  readonly names = { next: 0 };
  readonly inOneRead = false;
  omp: Omp | null = null;
  processId = "";
  starts = 0;
  isGone = false;

  constructor(
    readonly threadId: string,
    readonly folder: string,
    name: string,
  ) {
    this.file = new ChatFile(`${folder}/${name}.jsonl`, threadId, folder);
  }

  begins(): Omp {
    this.omp = new Omp(this.file, this.folder, this.names, this.inOneRead);
    return this.omp;
  }

  /** Everything its agent was told, in the order it stands in the chat. */
  get told(): readonly string[] {
    return this.file.entries.flatMap(({ message }) =>
      message?.role === "user" ? [textOf(message.content)] : [],
    );
  }
}

/** The texts of the pages' boxes, as the server keeps them. */
class Drafts {
  readonly texts = new Map<string, { readonly text: string; readonly revision: string }>();
  readonly #listeners = new Set<(key: string) => void>();
  #writes = 0;

  #draft(scope: Json): Json | null {
    const kept = this.texts.get(String(scope.key));
    return kept === undefined
      ? null
      : {
          scope,
          ...kept,
          attachments: [],
          failedSends: [],
          updatedAt: new Date().toISOString(),
        };
  }
  #changes(scope: Json, expected: unknown, text: string): void {
    const key = String(scope.key);
    const now = this.texts.get(key)?.revision ?? null;
    if (now !== expected) throw new DraftConflict(now);
    this.#writes += 1;
    if (text === "") this.texts.delete(key);
    else this.texts.set(key, { text, revision: this.#writes.toString(16).padStart(64, "0") });
    for (const listener of [...this.#listeners]) listener(key);
  }
  async get({ scope }: { scope: Json }) {
    return { draft: this.#draft(scope) };
  }
  async save({ scope, draft, expectedRevision }: { scope: Json; draft: Json } & Json) {
    this.#changes(scope, expectedRevision, String(draft.text));
    return this.#draft(scope);
  }
  async clear({ scope, expectedRevision }: { scope: Json } & Json) {
    const was = this.texts.has(String(scope.key));
    this.#changes(scope, expectedRevision, "");
    return { cleared: was, revision: null };
  }
  subscribe(scope: Json, listener: (changed: Json) => void): () => void {
    const hears = (key: string): void => {
      if (key === scope.key) listener({ scope, draft: this.#draft(scope) });
    };
    this.#listeners.add(hears);
    return () => this.#listeners.delete(hears);
  }
}

const never = new Promise<never>(() => undefined);

/** One run of the server. */
export class Server {
  alive = true;
  readonly lines = new Set<Line>();
  readonly replay: Replay;
  readonly #pipes: Pipe[] = [];
  #reads = 0;
  /** The last write of what waits for the chats. */
  #saves: Promise<unknown> = Promise.resolve();
  #stops: (() => void)[] = [];
  runtime!: A0Runtime;
  dispatcher!: Dispatcher;
  store!: Store;
  shares!: Shares;
  #types!: Beside;
  clocks!: Clocks;
  #plans!: Beside;
  #etas!: Beside;
  #away!: Away;
  queue!: Queue;
  threads!: Threads;
  readonly #ended: Promise<void>;
  #end: () => void = () => undefined;

  constructor(readonly world: World) {
    this.replay = new EventReplayHub(256) as Replay;
    this.#ended = new Promise((ends) => {
      this.#end = ends;
    });
  }

  /** What it reads or writes is waited for, unless it ends meanwhile. */
  async #waited<T>(run: () => Promise<T> | T): Promise<T> {
    if (!this.alive) return never;
    const { clock } = this.world;
    clock.reading += 1;
    this.#reads += 1;
    try {
      return await run();
    } finally {
      if (this.alive) {
        clock.reading -= 1;
        this.#reads -= 1;
      }
    }
  }

  /** A moment at which the server may end: nothing it was about to do is done then. */
  async #gate(): Promise<void> {
    if (!this.alive) return never;
    const { world } = this;
    if (world.endsIn === null) return;
    world.endsIn -= 1;
    if (world.endsIn > 0) return;
    world.endsIn = null;
    this.ends();
    world.hasEnded();
    return never;
  }

  /** Each of these leaves something in a file: the server can end before it, and right after it. */
  #gated<Of extends object>(of: Of, names: readonly string[]): Of {
    const methods = of as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of names) {
      const does = methods[name];
      if (does === undefined) throw new Error(`No ${name}`);
      methods[name] = async (...args) => {
        await this.#gate();
        const done = await this.#waited(() => does.apply(of, args));
        await this.#gate();
        return done;
      };
    }
    return of;
  }

  async opens(): Promise<void> {
    const { world } = this;
    const { data } = world;
    this.store = this.#gated(
      await WorkThreadStore.open(data, {
        // The same ones each time a course is run.
        newId: () => {
          world.threads += 1;
          return `thread${String(world.threads).padStart(4, "0")}`;
        },
      }),
      ["open", "post", "told", "seen", "setPinned"],
    );
    const { store, replay } = this;
    this.#etas = this.#gated(await ThreadEtas.open(store), ["set"]);
    this.shares = this.#gated(await SharedThreads.open(store), ["share", "unshare", "setSteps"]);
    this.#away = this.#gated(await PutAway.open(store), ["set"]);
    this.#types = this.#gated(await QuestionTypes.open(store, this.#away), ["set", "said"]);
    this.clocks = this.#gated(await QuestionClocks.open(store, this.#away), ["set", "stop"]);
    this.#plans = this.#gated(await ThreadPlans.open(store, Date.now, () => undefined), ["said"]);
    // Also what it still writes as it ends: that is in the file.
    store.subscribe((summary, entry) => {
      if (entry !== undefined) world.hears(summary, entry, this.shares.chatsOf(summary));
    });
    this.runtime = createA0Runtime(this.#chats());
    const file = tasksFile(`${data}/tasks.json`);
    this.queue = new TaskQueue({
      now: Date.now,
      load: file.load,
      save: async (tasks: unknown) => {
        await this.#gate();
        this.#saves = file.save(tasks);
        await this.#saves;
      },
      deliver: async (
        target: Json,
        text: string,
        steer: boolean,
        images: unknown,
        sendId: string,
        since: number,
      ) => {
        await this.#gate();
        const more = { steer, images, sendId, ...(since === undefined ? {} : { since }) };
        const { tasks } = this.runtime as unknown as {
          tasks: { deliver(...of: unknown[]): Promise<unknown> };
        };
        const delivery = await tasks.deliver(target, text, more);
        await this.#gate();
        return delivery;
      },
      resetOf: async () => null,
      changed: () => undefined,
    });
    const publish = replay.publish.bind(replay);
    const { tasks } = this.runtime as unknown as {
      tasks: { onTurnEnd(listener: (chat: string) => void): void };
    };
    tasks.onTurnEnd((chat) => this.queue.onTurnEnd(chat));
    this.threads = createWorkThreadsRuntime({
      store,
      etas: this.#etas,
      away: this.#away,
      types: this.#types,
      clocks: this.clocks,
      plans: this.#plans,
      shared: this.shares,
      quotes: { of: async () => this.#later({}) },
      publish,
      titleOf: async (chat: string) => this.#later(`Chat ${chat}`),
      folderOf: async () => null,
      tell: (chat: string, text: string, extras?: Json) => this.queue.tell(chat, text, extras),
    });
    const sections = [
      { name: WORK_THREAD_ETAS_SECTION, of: this.#etas },
      { name: WORK_THREAD_SHARES_SECTION, of: this.shares },
      { name: WORK_THREAD_QUESTION_TYPES_SECTION, of: this.#types },
      { name: WORK_THREAD_QUESTION_CLOCKS_SECTION, of: this.clocks },
      { name: WORK_THREAD_PLANS_SECTION, of: this.#plans },
    ];
    const watchStreamActivity = replay.registerStreamActivity.bind(replay);
    const status = createStatusRuntime({
      sections: sections.map(({ name, of }) => ({
        name,
        scope: "threads",
        read: async () => of.all(),
        watch: (_chat: unknown, changed: () => void) => of.subscribe(changed),
      })),
      publish,
      latestSeq: (stream: StreamKey) => replay.latestSeq(stream),
      registerStreamActivity: watchStreamActivity,
    });
    const files: Record<string, () => Promise<unknown>> = {};
    for (const method of Object.keys(SessionFileStore.methods))
      files[method] = async () => {
        throw new AppFailure({ code: "not_found", message: method, retryable: false });
      };
    const { handlers } = this.threads.registration;
    const asked = Object.fromEntries(
      Object.entries(handlers).map(([name, run]) => [
        name,
        (args: unknown, call: unknown) => (this.alive ? run(args, call) : never),
      ]),
    );
    this.dispatcher = new Dispatcher({
      registry: createPortRegistry([
        ...this.runtime.registrations,
        { ...this.threads.registration, handlers: asked },
        status.registration,
        createDraftStoreRegistration({
          draftStore: world.drafts,
          publish,
          watchStreamActivity,
        }),
        { port: SessionFileStore, handlers: files },
        { port: QuestionsPort, handlers: { list: async () => ({ chats: [] }) } },
      ]),
      replay,
      welcome: WelcomeFrame.parse({
        type: "welcome",
        protocol: "omp-app/1",
        instanceId: `instance-${world.servers}`,
        serverVersion: "test",
        omp: null,
        capabilities: CapabilityMap.parse(
          Object.fromEntries(THREADS_CAN.map((key) => [key, { state: "available", via: "host" }])),
        ),
      }),
      answerOrder: chatAnswersInOrder((id) => this.runtime.sessionFileOf(id)),
    });
    for (const chat of world.chats.values()) {
      if (chat.omp?.alive !== true) continue;
      const pipe = new Pipe(chat, this, chat.omp);
      this.#pipes.push(pipe);
      this.runtime.adopt(pipe, chat.omp.greeting, { restartWhenSettled: false });
    }
    world.clock.disk.isBeginning = true;
    void this.runtime.goOnWithWaiting();
    await this.queue.restore();
    void this.threads.tellUntold();
    this.clocks.start((clock) => this.threads.goAhead(clock));
    this.#away.start((back) => this.threads.cameBack(back.map(({ thread }) => thread)));
  }

  /** What is read of a chat's file comes a moment later. */
  #later<T>(value: T): Promise<T> {
    // Nobody can ask a server that begins: no time goes by until it is up.
    if (this.world.server !== this) return Promise.resolve(value);
    return new Promise<T>((resolve) => {
      setTimeout(() => resolve(value), READS_MS);
    });
  }

  #chats(): Json {
    const { world } = this;
    const rowOf = (id: string) => {
      const chat = world.chats.get(id);
      return chat === undefined || chat.isGone
        ? undefined
        : {
            threadId: id,
            folderPath: chat.folder,
            sessionFile: chat.file.path,
            args: ["--resume", chat.file.path],
          };
    };
    return {
      processRegistry: new OmpProcessRegistry({
        createProcess: ((options: { threadId: string }) => {
          if (!this.alive) throw new Error("The server has ended");
          const pipe = new Pipe(world.chats.get(options.threadId) as Chat, this, null);
          this.#pipes.push(pipe);
          return pipe;
        }) as never,
      }),
      replay: this.replay,
      capabilities: {},
      resolveThread: async (id: string) => rowOf(id),
      newestCopy: async () => undefined,
      externalOmp: async () => "none",
      latestThread: async () => undefined,
      sessionFileExists: async () => true,
      serverInfo: {
        instanceId: `instance-${world.servers}`,
        serverVersion: "test",
        launchFolder: world.folder,
        omp: null,
      },
      health: { status: "ok" },
      waitingMessagesDir: `${world.data}/waiting-messages`,
      takenSendsFile: `${world.data}/taken-sends.json`,
      cutOffBy: (file: string) =>
        this.#waited(async () =>
          (await statusAtEnd(file)) === "complete" ? null : "the app had ended with it",
        ),
      saidSince: (file: string, at: number) => this.#waited(() => saidSince(file, at)),
    };
  }

  /** Whatever the chat's program says of itself reaches this server's end of it. */
  crashes(chat: Chat): void {
    const { omp } = chat;
    omp?.dies();
    for (const pipe of this.#pipes) if (pipe.omp === omp) pipe.ended("exited");
  }

  /** A chat's agent calls one of its tools; null when the server ended before it answered. */
  async called(chat: Chat, call: Json, id: string): Promise<string | null> {
    const relay = {
      tell: (to: string, text: string, notice?: string) =>
        this.queue.tell(to, text, notice === undefined ? {} : { id: notice }),
      news: async (to: string, text: string, notice?: string) => {
        await relay.tell(to, text, notice);
        return false;
      },
      known: async (to: string) => this.world.chats.get(to)?.isGone === false,
      titleOf: async (of: string) => `Chat ${of}`,
    };
    const caller = {
      threadId: chat.threadId,
      folder: null,
      title: `Chat ${chat.threadId}`,
    };
    const answer = await Promise.race([
      this.#ended.then(() => null),
      answerThreadCall(
        this.store,
        caller,
        { agent: "main", ...call },
        {
          relay,
          call: id,
          etas: this.#etas,
          shared: this.shares,
          types: this.#types,
          clocks: this.clocks,
          plans: this.#plans,
        },
      ),
    ]);
    if (answer === null) return null;
    const text = answer.content.map((each) => each.text).join("\n");
    return answer.isError === true ? `REFUSED ${text}` : text;
  }

  /** A question's time is over. */
  goesAhead(clock: QuestionClock): void {
    void this.threads.goAhead(clock).catch(() => undefined);
  }

  /** It ends as an update ends it: the chats' programs go on, and every line with it is cut. */
  ends(): void {
    if (!this.alive) return;
    this.alive = false;
    this.world.clock.reading -= this.#reads;
    this.#end();
    for (const stop of this.#stops) stop();
    this.threads.stop();
    this.queue.close();
    for (const pipe of this.#pipes) void pipe.release();
    for (const line of [...this.lines]) line.cut(0, 0);
    void this.runtime.dispose().catch(() => undefined);
  }

  /** Until what it wrote last is on the disk. */
  async written(): Promise<void> {
    await this.store.settled();
    await this.#saves;
  }
}

/** What the person wrote in a thread, as its file has it, and the chats that have to hear of it. */
export interface Written {
  readonly thread: string;
  readonly entry: WorkThreadEntry;
  readonly chats: readonly string[];
}

let worlds = 0;

export class World {
  readonly chats = new Map<string, Chat>();
  readonly drafts = new Drafts();
  readonly data: string;
  server: Server | null = null;
  servers = 0;
  /** How many threads there were. */
  threads = 0;
  /** After how many more moments of its writing the server ends by itself; null: it does not. */
  endsIn: number | null = null;
  hasEnded: () => void = () => undefined;
  /** Every entry any server posted. */
  readonly posted: Written[] = [];

  constructor(
    readonly clock: Clock,
    readonly folder: string,
    chats: number,
  ) {
    worlds += 1;
    this.data = `${folder}/threads-${worlds}`;
    for (let at = 1; at <= chats; at += 1)
      this.chats.set(`chat-${at}`, new Chat(`chat-${at}`, folder, `threads-${worlds}-${at}`));
  }

  hears(summary: WorkThreadSummary, entry: WorkThreadEntry, chats: readonly string[]): void {
    this.posted.push({ thread: summary.id, entry, chats });
  }

  /** The next server starts, on what the one before left. */
  /** When the server that is there now was started. */
  servedAt = 0;
  async serves(): Promise<void> {
    const before = this.server;
    this.clock.reading += 1;
    try {
      await before?.written();
      this.servers += 1;
      const server = new Server(this);
      await server.opens();
      this.server = server;
      this.servedAt = Date.now();
    } finally {
      this.clock.reading -= 1;
    }
  }

  /** The threads as their files have them now. */
  get store(): Store {
    return (this.server as Server).store;
  }
}
