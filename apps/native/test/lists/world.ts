/**
 * The machine of a course: a folder of chats and one more, each chat with its file and, while it runs, its stand-in for
 * omp, and the server of the moment with the app's own lists over them: the files, the pins, the persistent agents, what
 * runs, and the status hub. The server ends at any moment, also between doing something and telling of it (`endsIn`).
 */
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  AppFailure,
  type CapabilityKey,
  CapabilityMap,
  HELPERS_SECTION,
  HostMetadataPort,
  PERSISTENT_CHATS_SECTION,
  PersistentChatsPort,
  type PortName,
  RunningChatsPort,
  SessionFile,
  SessionFileStore,
  streamKey,
  TodosPort,
  WelcomeFrame,
} from "@omp-app/contracts";
import type { Clock } from "../pages/clock";
import { ChatFile, type Json, Omp } from "../pages/omp";
import { HOST_CAN, type Home, type Line, Pipe } from "../pages/place";
import {
  chatAnswersInOrder,
  createA0Runtime,
  createPortRegistry,
  Dispatcher,
  EventReplayHub,
  OmpProcessRegistry,
  ompStandIn,
  saidSince,
  statusAtEnd,
} from "../pages/server";
import {
  type Book,
  ChatHelpersBook,
  createPersistentChats,
  createQuestionsRuntime,
  createRunningChatsRuntime,
  createServerSessionFileStore,
  createSessionFileStoreRegistration,
  createSessionPinStoreRegistration,
  createStatusRuntime,
  type Files,
  FileWatchRegistry,
  type Helpers,
  LISTING_READ_LIMITS,
  type ListsRuntime,
  mapSession,
  PersistentBook,
  processChanges,
  REFRESH_READ_LIMITS,
  type Registration,
  type Registry,
  type Replay,
  runningChatTitle,
  SessionPinStoreService,
  sessionBucketPath,
  sessionDisplayTitle,
} from "./parts";

export const LISTS_CAN: readonly CapabilityKey[] = [
  ...HOST_CAN,
  "host.status",
  "host.session-files",
  "host.session-pins",
  "host.persistent-chats",
  "host.sessions-with-pinned",
  "host.sessions-without-subagents",
] as readonly CapabilityKey[];

/** What a file counts as large from, in a course with large ones: the servers' own limit would take seconds to write. */
const LARGE_BYTES = 1_500;

/** One chat: its file, and its program while it runs. */
export class Chat implements Home {
  file: ChatFile;
  readonly names = { next: 0 };
  readonly inOneRead = false;
  omp: Omp | null = null;
  processId = "";
  starts = 0;
  /** Whether omp in a terminal has it open, and no server. */
  inTerminal = false;
  /** Every name it had, in their order. */
  readonly called: string[] = [];

  constructor(
    readonly world: World,
    readonly id: string,
    readonly folder: string,
  ) {
    const at = new Date().toISOString().replace(/[:.]/g, "-");
    const path = `${world.bucket(folder)}/${at}_${id}.jsonl`;
    this.file = new ChatFile(path, id, folder, true, world.filesLate);
  }

  get threadId(): string {
    return this.file.threadId;
  }
  /** Whether there is anything of it to list. */
  get isThere(): boolean {
    return this.file.isThere && existsSync(this.file.path);
  }

  begins(): Omp {
    const omp = new Omp(this.file, this.folder, this.names, this.inOneRead);
    this.omp = omp;
    return omp;
  }

  /** How often it has a message, written or waiting. */
  times(text: string): number {
    const { file, omp } = this;
    const said = file.entries.filter(({ message }) => {
      const [block] = (message?.role === "user" ? message.content : []) as { text?: string }[];
      return block?.text === text;
    }).length;
    const waits = omp?.alive === true ? [omp.prepares, ...omp.waits] : [];
    return said + waits.filter((each) => each === text).length;
  }

  /** What it said first, as the lists show it; null: nothing yet. */
  get first(): string | null {
    const said = this.file.entries.find(({ message }) => message?.role === "user")?.message;
    const [block] = (said?.content ?? []) as { readonly text?: string }[];
    return block?.text ?? null;
  }
}

/** The program of one process: a new chat's is known by the name its server gave it until it has one of its own. */
class Started implements Home {
  constructor(
    readonly threadId: string,
    readonly chat: Chat,
  ) {}
  readonly inOneRead = false;
  get folder() {
    return this.chat.folder;
  }
  get processId() {
    return this.chat.processId;
  }
  set processId(id: string) {
    this.chat.processId = id;
  }
  get starts() {
    return this.chat.starts;
  }
  set starts(count: number) {
    this.chat.starts = count;
  }
  begins(): Omp {
    return this.chat.begins();
  }
}

const never = new Promise<never>(() => undefined);

/** A port of which a list uses only this much. */
const only = (
  port: { readonly name: string; readonly methods: object },
  handlers: Record<string, (args: never) => Promise<unknown>>,
) => ({
  port,
  handlers: Object.fromEntries(
    Object.keys(port.methods).map((name) => [
      name,
      handlers[name] ??
        (async () => {
          throw new AppFailure({ code: "not_found", message: name, retryable: false });
        }),
    ]),
  ),
});
type Method = (...args: unknown[]) => Promise<unknown>;

/** One run of the server. */
export class Server {
  alive = true;
  readonly lines = new Set<Line>();
  readonly replay: Replay;
  readonly #pipes = new Map<Pipe, Chat>();
  #reads = 0;
  readonly #stops: (() => void)[] = [];
  runtime!: ListsRuntime;
  dispatcher!: Dispatcher;
  registry!: Registry;
  files!: Files;
  pins!: InstanceType<typeof SessionPinStoreService>;
  book!: Book;
  helpers!: Helpers;

  constructor(readonly world: World) {
    this.replay = new EventReplayHub(256) as Replay;
  }

  /** What it reads or writes is waited for, unless it ends meanwhile. */
  async #waited<T>(run: () => Promise<T> | T): Promise<T> {
    if (!this.alive) return never;
    this.#counts(1);
    try {
      return await run();
    } finally {
      if (this.alive) this.#counts(-1);
    }
  }
  #counts(by: number): void {
    this.world.clock.reading += by;
    this.#reads += by;
  }
  /** Within something waited for: it waits for more than the disk. */
  async #aside<T>(run: () => Promise<T>): Promise<T> {
    if (!this.alive) return never;
    this.#counts(-1);
    try {
      return await run();
    } finally {
      if (this.alive) this.#counts(1);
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
    this.ends(true);
    world.hasEnded();
    return never;
  }

  /** The disk is waited for in each of these. */
  #reading<Of extends object>(of: Of, names: readonly string[]): Of {
    const methods = of as Record<string, Method>;
    for (const name of names) {
      const does = methods[name];
      if (does === undefined) throw new Error(`No ${name}`);
      methods[name] = (...args) => this.#waited(() => does.apply(of, args));
    }
    return of;
  }

  /** An answer about the lists: the server can end before and after it, and what it read comes a moment later. */
  #asked(registration: Registration): Registration {
    const handlers = Object.fromEntries(
      Object.entries(registration.handlers).map(([name, run]) => [
        name,
        async (args: unknown, call: unknown) => {
          await this.#gate();
          const value = await run(args, call);
          await this.#gate();
          return this.#later(value);
        },
      ]),
    );
    return { ...registration, handlers };
  }

  #later<T>(value: T): Promise<T> {
    return new Promise<T>((resolve) => {
      setTimeout(() => resolve(value), this.world.readsMs());
    });
  }

  async opens(): Promise<void> {
    const { world, replay } = this;
    const { clock, data } = world;
    const publish = replay.publish.bind(replay);
    this.helpers = await ChatHelpersBook.open(`${data}/helpers.json`);
    this.book = await PersistentBook.open({ appDataDir: data });
    this.registry = new OmpProcessRegistry({
      createProcess: ((chat: ChatStart) => this.#starts(chat)) as never,
    }) as Registry;
    this.runtime = createA0Runtime(this.#chats()) as ListsRuntime;
    const { runtime, registry, book } = this;
    if (process.env.TRACE !== undefined)
      for (const [what, on] of Object.entries({
        busy: registry.onBusyChange,
        named: registry.onTitleChange,
      }) as [string, (heard: (...of: unknown[]) => void) => void][])
        on.call(registry, (...of) => world.tells(`      server: ${what} ${of}`));
    const { views } = runtime;
    this.files = this.#reading(
      createServerSessionFileStore({
        sessionsRoot: world.sessions,
        home: world.folder,
        appDataDir: data,
        chats: {
          has: (id: string) => registry.has(id),
          isStopping: (id: string) => (registry as never as Json & Shuts).isStopping(id),
          watched: (id: string) => (registry as never as Json & Shuts).watched(id),
          stopIfUnwatched: (...of: [string, string, number]) =>
            this.#aside(() => (registry as never as Json & Shuts).stopIfUnwatched(...of)),
          busyOf: (id: string) => registry.busyOf(id),
          busyIn: (folder: string) => (registry as never as Json & Shuts).busyIn(folder),
        },
        leaseProbe: async (id: string) => (world.chats.get(id)?.inTerminal ? "active" : "inactive"),
        views: {
          ...views,
          naming: (id: string) => {
            const waits = views.naming(id) as Promise<void> | undefined;
            return waits === undefined ? undefined : this.#aside(() => waits);
          },
        },
        firstPromptOf: (id: string) => runtime.firstPromptOf(id),
        deleted: (id: string) => runtime.forgetWaiting(id),
      }),
      [
        "listSessions",
        "findSession",
        "readSessionRow",
        "resolveThread",
        "newestCopy",
        "readEntryWindow",
        "deleteSession",
        "named",
      ],
    );
    const { files } = this;
    clock.disk.waitsFor({ written: () => files.refreshed() });
    this.pins = this.#reading(
      new SessionPinStoreService({
        agentDir: world.agent,
        watchRegistry: new FileWatchRegistry({
          watchDirectory: () => Object.assign(new EventEmitter(), { close: () => undefined }),
        }),
      }),
      ["list", "set"],
    );
    const titleOf = (id: string) =>
      runningChatTitle(id, {
        sessionFileOf: (of: string) => runtime.sessionFileOf(of),
        readFile: (file: string) => files.readSessionRow(file),
        findById: (of: string) => files.findSession(of),
        display: sessionDisplayTitle,
      });
    const persistent = createPersistentChats({
      book,
      rowOf: async (id: string) => {
        const known = runtime.sessionFileOf(id);
        const file = await (known === undefined
          ? files.findSession(id)
          : files.readSessionRow(known as string)
        ).catch((error: unknown) => {
          if (error instanceof AppFailure && error.appError.code === "not_found") return undefined;
          throw error;
        });
        if (file === undefined) return registry.has(id) ? null : undefined;
        return SessionFile.safeParse(mapSession({ ...file, subagents: [] })).data;
      },
      harnessOf: () => undefined,
      onRowChange: (heard: (id: string, gone: boolean) => void) =>
        replay.subscribe(streamKey(SessionFileStore.name, "changed"), ({ payload }) => {
          const { id, kind } = payload as { readonly id: string; readonly kind: string };
          heard(id, kind === "removed");
        }),
      isJob: () => false,
      counts: () => true,
      tellAtWork: () => runtime.tellAtWork(),
      publish,
    });
    world.marks = persistent.marks;
    book.subscribe((id) => runtime.persistentChanged(id));
    const running = createRunningChatsRuntime({
      held: () => registry.held(),
      waitingFor: (id: string) => runtime.waiting.waitingFor(id),
      titleOf,
      sessionFileOf: (id: string) => runtime.sessionFileOf(id),
      harnessOf: () => undefined,
      changes: [
        ...processChanges(registry),
        (heard: () => void) => runtime.waiting.onWaitingChange(heard),
      ],
      publish,
      views: {
        viewsOf: (id: string, connection: string) => views.viewsOf(id, connection),
        watcherCount: (id: string) => views.watcherCount(id),
      },
      busyOf: (id: string) => registry.busyOf(id),
      abortTurn: (id: string, call: unknown) => runtime.abortTurn(id, call),
      cancelContinue: (id: string) => runtime.cancelContinue(id),
      stopChat: (id: string, own: number) => registry.stop(id, own),
      sleep: (ms: number) => new Promise((goes) => setTimeout(goes, ms)),
    });
    this.#stops.push(running.stop);
    const watchStreamActivity = replay.registerStreamActivity.bind(replay);
    const lists = {
      sessionFileStore: files,
      sessionPinStore: this.pins,
      processBusy: registry,
      processPause: registry,
      processTitles: registry,
      processContinue: runtime.continuing,
      processUsagePause: runtime.usagePauses,
      helperEnds: (file: string) => this.helpers.endsOf(file),
      publish,
      watchStreamActivity,
    };
    const questions = createQuestionsRuntime({ waiting: runtime.waiting, titleOf, publish });
    const news =
      (port: { readonly name: PortName }) =>
      (_id: unknown, changed: () => void): (() => void) =>
        replay.subscribe(streamKey(port.name, "changed"), () => changed());
    const status = createStatusRuntime({
      sections: [
        {
          name: "running",
          scope: "app",
          read: async () => this.#later(await running.registration.handlers.list?.({}, undefined)),
          watch: news(RunningChatsPort),
        },
        {
          name: PERSISTENT_CHATS_SECTION,
          scope: "app",
          read: async () => this.#later(await persistent.list()),
          watch: news(PersistentChatsPort),
        },
        {
          name: HELPERS_SECTION,
          scope: "app",
          read: async () => this.helpers.list(),
          watch: (_id: unknown, changed: () => void) => this.helpers.subscribe(changed),
        },
      ],
      publish,
      latestSeq: replay.latestSeq.bind(replay),
      registerStreamActivity: watchStreamActivity,
    });
    this.dispatcher = new Dispatcher({
      registry: createPortRegistry([
        ...runtime.registrations,
        this.#asked(createSessionFileStoreRegistration(lists)),
        this.#asked(createSessionPinStoreRegistration(lists)),
        this.#asked(persistent.registration),
        this.#asked(running.registration),
        this.#asked(questions.registration),
        status.registration,
        only(HostMetadataPort, {
          read: async ({ folder }: { folder: string }) => ({
            hostname: "place",
            displayPath: folder.replace(world.folder, "~"),
          }),
        }),
        only(TodosPort, { list: async () => ({ items: [], lists: [], revision: 0 }) }),
        ...world.more({ publish, watchStreamActivity }),
      ]),
      replay,
      welcome: WelcomeFrame.parse({
        type: "welcome",
        protocol: "omp-app/1",
        instanceId: `instance-${world.servers}`,
        serverVersion: "test",
        omp: null,
        capabilities: CapabilityMap.parse(
          Object.fromEntries(world.can.map((key) => [key, { state: "available", via: "host" }])),
        ),
      }),
      answerOrder: chatAnswersInOrder((id) => runtime.sessionFileOf(id)),
    });
    for (const chat of world.chats.values()) {
      if (chat.omp?.alive !== true || chat.inTerminal) continue;
      const pipe = new Pipe(new Started(chat.threadId, chat), this, chat.omp);
      this.#pipes.set(pipe, chat);
      runtime.adopt(pipe, chat.omp.greeting, { restartWhenSettled: false });
    }
    clock.disk.isBeginning = true;
    void runtime.goOnWithWaiting();
  }

  #starts({ threadId, folder, goesOn }: ChatStart): Pipe {
    if (!this.alive) throw new Error("The server has ended");
    const chat =
      goesOn === undefined
        ? this.world.newChat(folder)
        : [...this.world.chats.values()].find((each) => each.file.path === goesOn);
    if (chat === undefined) throw new Error(`No chat in ${goesOn}`);
    const pipe = new Pipe(new Started(threadId, chat), this, null);
    this.#pipes.set(pipe, chat);
    return pipe;
  }

  #chats(): Json {
    const { world } = this;
    const { data } = world;
    return {
      processRegistry: this.registry,
      newChatsReady: world.isReadyAhead,
      replay: this.replay,
      capabilities: {},
      resolveThread: async (id: string) => {
        const file = await this.files.resolveThread(id);
        return file && { threadId: id, folderPath: file.cwd, sessionFile: file.sessionFile };
      },
      newestCopy: (file: string, id: string) => this.files.newestCopy(file, id),
      harnesses: ompStandIn({
        heldElsewhere: async ({ id }: { id: string }) =>
          world.chats.get(id)?.inTerminal ? "yes" : "no",
      }),
      latestThread: async () => undefined,
      sessionFileExists: async (file: string) => existsSync(file),
      sessionFileGone: (file: string) => this.files.isGone(file),
      serverInfo: {
        instanceId: `instance-${world.servers}`,
        serverVersion: "test",
        launchFolder: world.work,
        omp: null,
      },
      health: { status: "ok" },
      helpers: this.helpers,
      persistent: {
        quietSummary: () => ({ above: null }),
        setAsleep: () => undefined,
        moved: (from: string, to: string) => (world.marks as Json & Shuts).moved(from, to),
        agentCall: async () => ({ content: [] }),
      },
      toTell: this.book.toTell,
      waitingMessagesDir: `${data}/waiting-messages`,
      takenSendsFile: `${data}/taken-sends.json`,
      cutOffBy: (file: string) =>
        this.#waited(async () =>
          (await statusAtEnd(file)) === "complete" ? null : "the app had ended with it",
        ),
      saidSince: (file: string, at: number) => this.#waited(() => saidSince(file, at)),
    };
  }

  /** The program of a chat goes on with another: its file was held by another program. */
  moves(from: Chat, to: Chat): void {
    for (const [pipe, of] of this.#pipes) if (of === from) this.#pipes.set(pipe, to);
  }

  /** The program of a chat ends by itself. */
  crashes(chat: Chat): void {
    const { omp } = chat;
    omp?.dies();
    for (const [pipe, of] of this.#pipes) if (of === chat && pipe.omp === omp) pipe.ended("exited");
  }

  /** It ends as an update ends it, or at once (`cut`): the chats' programs go on, and every line with it is cut. */
  ends(cut: boolean): void {
    if (!this.alive) return;
    this.alive = false;
    const { world } = this;
    world.clock.reading -= this.#reads;
    for (const stop of this.#stops) stop();
    for (const pipe of this.#pipes.keys()) void pipe.release();
    for (const line of [...this.lines]) line.cut(0, 0);
    void this.runtime.dispose().catch(() => undefined);
    // What it knew of the chats' files is written now and then, and as it ends in order.
    const kept = `${world.data}/session-summaries.json`;
    const before = existsSync(kept) ? readFileSync(kept, "utf8") : null;
    this.#ended = Promise.all([this.files.close(), this.helpers.close()]).then(() => {
      if (cut && before !== null) writeFileSync(kept, before);
    });
  }
  #ended: Promise<unknown> = Promise.resolve();

  /** Until what it wrote last is on the disk. */
  written(): Promise<unknown> {
    return this.#ended;
  }
}

interface ChatStart {
  readonly threadId: string;
  readonly folder: string;
  /** The file of the chat it goes on with; none: a new one. */
  readonly goesOn?: string;
}
interface Shuts {
  isStopping(id: string): boolean;
  watched(id: string): boolean;
  stopIfUnwatched(id: string, why: string, own: number): Promise<unknown>;
  busyIn(folder: string): string[];
  moved(from: string, to: string): void;
}

let worlds = 0;

export class World {
  readonly chats = new Map<string, Chat>();
  /** The folder the pages show, and the other one. */
  readonly work: string;
  readonly other: string;
  readonly agent: string;
  readonly sessions: string;
  readonly data: string;
  server: Server | null = null;
  servers = 0;
  marks: unknown = null;
  /** After how many more moments of its doing the server ends by itself; null: it does not. */
  endsIn: number | null = null;
  hasEnded: () => void = () => undefined;
  tells: (what: string) => void = () => undefined;
  /** How long what is read of the lists takes. */
  readsMs: () => number = () => 12;
  can = LISTS_CAN;
  /** What each of its servers answers beside the lists. */
  more: (server: Json) => readonly Registration[] = () => [];
  /** Whether the server keeps a new chat ready. */
  isReadyAhead = true;
  /** Whether a new chat's file is there from its first reply on, as an older omp's. */
  filesLate = false;

  constructor(
    readonly clock: Clock,
    root: string,
    hasLarge: boolean,
  ) {
    worlds += 1;
    this.folder = `${root}/lists-${worlds}`;
    this.work = `${this.folder}/work`;
    this.other = `${this.folder}/other`;
    this.agent = `${this.folder}/agent`;
    this.sessions = `${this.agent}/sessions`;
    this.data = `${this.folder}/data`;
    for (const each of [this.work, this.other, this.data]) mkdirSync(each, { recursive: true });
    for (const each of [this.work, this.other]) mkdirSync(this.bucket(each), { recursive: true });
    for (const limits of [LISTING_READ_LIMITS, REFRESH_READ_LIMITS])
      limits.largeBytes = hasLarge ? LARGE_BYTES : 16 * 1024 * 1024;
  }
  readonly folder: string;

  bucket(folder: string): string {
    return sessionBucketPath(folder, this.sessions, { home: this.folder });
  }

  /** The pinned chats, as omp's file has them. */
  get pinned(): readonly string[] {
    const file = `${this.agent}/session-pins.json`;
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as string[]) : [];
  }

  newChat(folder: string): Chat {
    const chat = new Chat(this, `chat-${this.chats.size + 1}x`, folder);
    this.chats.set(chat.id, chat);
    return chat;
  }

  /** omp in a terminal says something in a chat, which nobody tells the server of. */
  saysInTerminal(chat: Chat, text: string, at = this.clock.now): void {
    const { file } = chat;
    for (const [role, words] of [
      ["user", text],
      ["assistant", "r"],
    ])
      file.add(file.end, {
        type: "message",
        message: {
          role,
          content: [{ type: "text", text: words }],
          timestamp: at,
        },
        timestamp: new Date(at).toISOString(),
      });
    file.makes();
    file.write();
  }

  /** omp in a terminal pins a chat, or takes the pin off. */
  pinsInTerminal(id: string, pinned: boolean): void {
    const pins = this.pinned.filter((each) => each !== id);
    writeFileSync(`${this.agent}/session-pins.json`, JSON.stringify(pinned ? [...pins, id] : pins));
  }

  /** A chat's program goes on in a file of its own: another chat from now on, and the one before stays as it was. */
  moves(chat: Chat): Chat {
    const { omp } = chat;
    if (omp === null) throw new Error("Nothing runs");
    const to = this.newChat(chat.folder);
    omp.movesTo(to.file);
    to.omp = omp;
    chat.omp = null;
    Object.assign(to, { processId: chat.processId, starts: chat.starts });
    to.called.push(...chat.called);
    this.server?.moves(chat, to);
    return to;
  }

  /** The next server starts, on what the one before left. */
  async serves(): Promise<void> {
    const before = this.server;
    this.clock.reading += 1;
    try {
      await before?.written();
      this.servers += 1;
      const server = new Server(this);
      await server.opens();
      this.server = server;
    } finally {
      this.clock.reading -= 1;
    }
  }
}
