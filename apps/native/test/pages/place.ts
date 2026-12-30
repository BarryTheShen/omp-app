/**
 * The server a course's pages are linked to: the app's own chat sessions, event history, dispatcher and paced link, over
 * a chat's file on the disk and a stand-in for omp (`omp.ts`), and the line between it and a page, which is slow, drops
 * at any moment, or stands still.
 */
import type { WebSocketLike } from "@omp-app/client";
import {
  AppFailure,
  type CapabilityKey,
  CapabilityMap,
  type ServerFrame,
  SessionFileStore,
  type StreamKey,
  WelcomeFrame,
} from "@omp-app/contracts";
import { type Clock, whose } from "./clock";
import { ChatFile, type Json, Omp, REPLY, textOf } from "./omp";
import {
  type A0Runtime,
  chatAnswersInOrder,
  createA0Runtime,
  createPortRegistry,
  Dispatcher,
  EventReplayHub,
  LINK_BEAT_LOOK_MS,
  LinkBeat,
  OmpProcessRegistry,
  PacedLink,
  readEntryWindow,
  saidSince,
  statusAtEnd,
} from "./server";

export const HOST_CAN: readonly CapabilityKey[] = [
  "host.open-early",
  "host.window-since",
  "host.window-light",
  "host.window-thinking-cut",
  "host.window-details-cut",
  "host.send-once",
  "host.link-beat",
];

/** A chat, as far as its program's pipe asks about it. */
export interface Home {
  readonly threadId: string;
  readonly folder: string;
  processId: string;
  readonly inOneRead: boolean;
  starts: number;
  begins(): Omp;
}

/** The server's end of the chat's program: started by it, or one that outlived the server before. */
export class Pipe {
  readonly #chunks = new Set<(chunk: Uint8Array) => void>();
  readonly #closes = new Set<(cause?: unknown) => void>();
  readonly #events = new Set<(event: Json) => void>();
  readonly #text = new TextEncoder();
  #late = "";
  readonly pid = 7;
  readonly stderrTail = "";
  processId: string | undefined;
  status: string;
  omp: Omp | null;
  #started: Promise<void> | null = null;

  constructor(
    readonly place: Home,
    readonly server: { readonly alive: boolean },
    omp: Omp | null,
  ) {
    this.omp = omp;
    this.status = omp === null ? "starting" : "ready";
    if (omp !== null) {
      this.processId = place.processId;
      omp.pipe = this;
      // It says who it is to every server that connects.
      this.#started = Promise.resolve();
      setTimeout(() => {
        if (this.omp === omp) omp.hello();
      }, 5);
    }
  }

  get threadId() {
    return this.place.threadId;
  }
  get folder() {
    return this.place.folder;
  }

  takes(line: string): void {
    this.#late += line;
    if (!this.place.inOneRead) this.#arrives();
    else if (this.#late === line) queueMicrotask(() => this.#arrives());
  }

  #arrives(): void {
    if (this.#late === "") return;
    const bytes = this.#text.encode(this.#late);
    this.#late = "";
    if (this.server.alive) for (const listener of [...this.#chunks]) listener(bytes);
  }

  start(): Promise<void> {
    this.#started ??= (async () => {
      this.place.starts += 1;
      this.place.processId = `process-${this.place.starts}`;
      this.processId = this.place.processId;
      const omp = this.place.begins();
      this.omp = omp;
      omp.pipe = this;
      setTimeout(() => {
        if (this.omp !== omp || !omp.alive) return;
        this.status = "ready";
        this.#tell("ready");
        omp.hello();
      }, 300);
    })();
    return this.#started;
  }

  async stop(): Promise<void> {
    const { omp } = this;
    if (omp?.alive !== true) return;
    omp.dies();
    this.ended("stopped");
  }

  async release(): Promise<void> {
    if (this.omp !== null) this.omp.pipe = null;
    this.omp = null;
  }

  ended(status: "stopped" | "exited"): void {
    this.#arrives();
    this.status = status;
    this.#tell(status);
    for (const listener of [...this.#closes]) listener();
  }

  #tell(status: string): void {
    const error = { code: "omp_exited", message: "omp ended", retryable: true };
    const event = {
      type: "process_status",
      threadId: this.threadId,
      status,
      ...(this.processId === undefined ? {} : { processId: this.processId }),
      ...(status === "exited" ? { error } : {}),
    };
    for (const listener of [...this.#events]) listener(event);
  }

  async writeLine(line: string): Promise<void> {
    if (this.omp?.alive !== true) throw new Error("omp has ended");
    this.omp.hears(line);
  }
  onChunk(listener: (chunk: Uint8Array) => void) {
    this.#chunks.add(listener);
    return () => this.#chunks.delete(listener);
  }
  onClose(listener: (cause?: unknown) => void) {
    this.#closes.add(listener);
    return () => this.#closes.delete(listener);
  }
  onEvent(listener: (event: Json) => void) {
    this.#events.add(listener);
    return () => this.#events.delete(listener);
  }
}

type Handlers = Record<string, (args: never) => Promise<unknown>>;

export class Server {
  alive = true;
  readonly runtime: A0Runtime;
  readonly dispatcher: Dispatcher;
  readonly replay: object;
  readonly lines = new Set<Line>();
  pipe: Pipe | null = null;

  constructor(readonly place: Place) {
    this.replay = new EventReplayHub(place.eventsKept);
    const chat = {
      threadId: place.threadId,
      folderPath: place.folder,
      sessionFile: place.file.path,
      args: ["--resume", place.file.path],
    };
    const context = {
      processRegistry: new OmpProcessRegistry({
        createProcess: () => {
          this.pipe = new Pipe(place, this, null);
          return this.pipe;
        },
      }),
      replay: this.replay,
      capabilities: {},
      resolveThread: async () => chat,
      newestCopy: async () => undefined,
      externalOmp: async () => "none",
      latestThread: async () => undefined,
      sessionFileExists: async () => true,
      serverInfo: {
        instanceId: `instance-${place.servers}`,
        serverVersion: "test",
        launchFolder: place.folder,
        omp: null,
      },
      health: { status: "ok" },
      waitingMessagesDir: `${place.data}/waiting-messages`,
      takenSendsFile: `${place.data}/taken-sends.json`,
      // A program that outlives its server may have finished the reply.
      cutOffBy: (file: string) =>
        place.reads(async () =>
          (await statusAtEnd(file)) === "complete" ? null : "the app had ended with it",
        ),
      saidSince: (file: string, at: number) => place.reads(() => saidSince(file, at)),
    };
    this.runtime = createA0Runtime(context);
    const files: Handlers = {
      readEntryWindow: ({ sessionFile, ...asked }: Json & { sessionFile: string }) =>
        place.reads(async () => ({
          sessionFile,
          ...(await readEntryWindow(sessionFile, {
            ...asked,
            ...(place.windowBytes === null || typeof asked.byteBudget !== "number"
              ? {}
              : { byteBudget: Math.min(asked.byteBudget, place.windowBytes) }),
            blobsDir: place.folder,
          } as never)),
        })),
      listSubagents: async ({ sessionFile, newest }: { sessionFile: string; newest?: number }) => {
        const all = place.transcripts();
        return {
          sessionFile,
          transcripts: newest === undefined ? all : all.slice(-newest),
          ...(newest === undefined ? {} : { total: all.length }),
        };
      },
      listContinuing: async () => ({ chats: [] }),
      listUsagePauses: async () => ({ chats: [] }),
    };
    for (const method of Object.keys(SessionFileStore.methods))
      files[method] ??= async () => {
        place.unknown.add(method);
        throw new AppFailure({ code: "not_found", message: method, retryable: false });
      };
    this.dispatcher = new Dispatcher({
      registry: createPortRegistry([
        ...this.runtime.registrations,
        { port: SessionFileStore, handlers: files } as never,
      ]),
      replay: this.replay,
      welcome: WelcomeFrame.parse({
        type: "welcome",
        protocol: "omp-app/1",
        instanceId: `instance-${place.servers}`,
        serverVersion: "test",
        omp: null,
        capabilities: CapabilityMap.parse(
          Object.fromEntries(HOST_CAN.map((key) => [key, { state: "available", via: "host" }])),
        ),
      }),
      answerOrder: chatAnswersInOrder((id) => this.runtime.sessionFileOf(id)),
    });
    if (place.omp?.alive === true) {
      const pipe = new Pipe(place, this, place.omp);
      this.pipe = pipe;
      this.runtime.adopt(pipe as never, place.omp.greeting as never, {
        restartWhenSettled: false,
      });
    }
    place.clock.disk.isBeginning = true;
    void this.runtime.goOnWithWaiting();
  }

  /** It ends as an update ends it: what runs of omp goes on, and every line with it is cut. */
  ends(): void {
    this.alive = false;
    void this.pipe?.release();
    for (const line of [...this.lines]) line.cut(0, 0);
    void this.runtime.dispose().catch(() => undefined);
  }
}

let places = 0;

/** A reply omp was writing as it ended: no file has it. */
interface Cut {
  /** What its words begin with; null when it had said nothing but its thoughts. */
  readonly name: string | null;
  readonly time: number;
  /** The entry it stands under. */
  readonly after: string | null;
  readonly at: number;
  /** The chat went back to an earlier message since, maybe to before it. */
  mayGo: boolean;
}

/** The machine: one chat's file, its omp, and the server of the moment. */
export class Place {
  readonly threadId = "chat-1";
  readonly file: ChatFile;
  /** Where its servers keep their own files. */
  readonly data: string;
  readonly names = { next: 0, retried: [] as string[] };
  /** How much of the file a page gets at once, in a chat with much said before; null: all of it. */
  windowBytes: number | null = null;
  omp: Omp | null = null;
  server: Server | null = null;
  servers = 0;
  starts = 0;
  processId = "";
  /** What was asked of the server and of omp that the stand-ins only nod to. */
  readonly unknown = new Set<string>();
  readonly #agents = new Map<string, Json>();

  constructor(
    readonly clock: Clock,
    readonly folder: string,
    name: string,
    /** omp begins a turn as it answers, and what it says at once comes to the server in one read. */
    readonly inOneRead: boolean,
    /** How many of the chat's events the server keeps: with a few it is as one that has been at work for hours. */
    readonly eventsKept: number,
  ) {
    places += 1;
    this.data = `${folder}/data-${places}`;
    this.file = new ChatFile(`${folder}/${name}.jsonl`, this.threadId, folder);
  }

  /** What was said in the chat with another program, the last of it now. */
  isSaidElsewhere(turns: number): void {
    const { file } = this;
    for (let at = 0; at < turns; at += 1) {
      this.#elsewhere += 1;
      const name = `elsewhere ${this.#elsewhere}`;
      const time = Date.now() - (turns - at) * 1_000;
      const say = (message: Json): void =>
        void file.add(file.end, { type: "message", message: { ...message, timestamp: time } });
      say({ role: "user", content: [{ type: "text", text: name }] });
      say({ ...REPLY, content: [{ type: "text", text: `reply to ${name}` }] });
    }
    file.write();
  }
  #elsewhere = 0;

  serves(): void {
    this.servers += 1;
    this.server = new Server(this);
  }

  begins(): Omp {
    this.#remembers();
    this.omp = new Omp(this.file, this.folder, this.names, this.inOneRead);
    return this.omp;
  }

  /** How often omp ended by itself. */
  ended = 0;

  readonly cuts: Cut[] = [];
  /** Commands whose turn omp prepared as it ended by itself: none is run a second time. */
  readonly unrun = new Set<string>();

  #endedAt = 0;

  /** It ended in a turn, and the next was given a message, not the app's word of it: no file says that a turn ended. */
  get isUnsaid(): boolean {
    return (
      this.#endedAt > 0 &&
      !this.file.entries.some(
        ({ message }) =>
          Number(message?.timestamp) > this.#endedAt &&
          textOf(message?.content ?? "").startsWith('<app-notice source="restart"'),
      )
    );
  }

  /** omp ends by itself. */
  crashes(): void {
    const { omp } = this;
    if (omp?.alive !== true) return;
    this.ended += 1;
    if (omp.running) this.#endedAt = Date.now();
    const { writing } = omp;
    if (writing !== null)
      this.cuts.push({ ...writing, after: omp.leaf, at: Date.now(), mayGo: false });
    if (omp.prepares?.startsWith("/") === true) this.unrun.add(omp.prepares);
    omp.dies();
    const pipe = this.server?.pipe;
    if (pipe?.omp === omp) pipe.ended("exited");
  }

  #remembers(): void {
    for (const [id, helper] of this.omp?.helpers ?? []) this.#agents.set(id, helper);
  }

  /** The helpers' files beside the chat's, as the server reads them. */
  transcripts(): Json[] {
    this.#remembers();
    return [...this.#agents.values()].map(({ id, status, lastUpdate }) => ({
      key: id,
      agentId: id,
      parent: null,
      leafId: null,
      entryCount: 1,
      aborted: false,
      sessionFile: `${this.folder}/${String(id)}.jsonl`,
      agent: "task",
      status: status === "running" ? "unknown" : status,
      endedAt: status === "running" ? null : new Date(Number(lastUpdate)).toISOString(),
    }));
  }

  async reads<T>(read: () => Promise<T>): Promise<T> {
    this.clock.reading += 1;
    try {
      return await read();
    } finally {
      this.clock.reading -= 1;
    }
  }
}

/** How a page's line is at the moment. */
export interface Way {
  /** No network: nothing gets through, and nothing opens. */
  off: boolean;
  slow: boolean;
  /** Nothing moves, and nobody is told. */
  still: boolean;
}

/** Milliseconds one way. */
const tripOf = ({ slow }: Way): number => (slow ? 400 : 20);

interface Parcel {
  readonly at: number;
  readonly open: () => void;
}

let connections = 0;

/** Where a line leads: a server, while there is one. */
export interface Far {
  readonly server: {
    readonly alive: boolean;
    readonly lines: Set<Line>;
    readonly dispatcher: Dispatcher;
  } | null;
}

/** One WebSocket, both of its ends. */
export class Line implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readyState = 0;
  readonly #up: Parcel[] = [];
  readonly #down: Parcel[] = [];
  #upAt = 0;
  #downAt = 0;
  #hears: ((text: string) => void) | null = null;
  #serverEnd: (() => void) | null = null;
  #lost = false;
  /** The page it is of: what it hears, it hears as itself. */
  readonly #owner = whose.getStore() ?? "";

  constructor(
    readonly place: Far,
    readonly way: Way,
  ) {
    setTimeout(() => this.#opens(), 2 * tripOf(way) + 1);
  }

  #opens(): void {
    if (this.readyState !== 0) return;
    const { server } = this.place;
    if (this.way.off || server?.alive !== true) {
      this.#closes(1006);
      return;
    }
    this.readyState = 1;
    server.lines.add(this);
    connections += 1;
    const id = `connection-${connections}`;
    const beat = new LinkBeat();
    let last = Date.now();
    const write = (frame: ServerFrame): number => {
      const text = JSON.stringify(frame);
      last = Date.now();
      this.#carry(this.#down, text.length, () =>
        whose.run(this.#owner, () => this.onmessage?.({ data: text })),
      );
      return text.length;
    };
    const paced = new PacedLink({
      write,
      // Answered by the page's socket itself, in line with what it was sent.
      ping: (ping) =>
        this.#carry(this.#down, 0, () => this.#carry(this.#up, 0, () => paced.pong(ping))),
    });
    paced.open();
    const session = server.dispatcher.open(
      {
        id,
        send: (frame: ServerFrame, after?: StreamKey) => paced.send(frame, after),
        follows: (stream, seq) => paced.follows(stream, seq),
        drop: (stream) => paced.drop(stream),
        hold: (stream) => paced.hold(stream),
        release: (stream) => paced.release(stream),
        close: () => this.cut(0, 0),
        isOpen: () => !this.#lost,
      },
      "test",
    );
    // The server's own timers go on when the page that asked is over.
    this.#hears = (text) => whose.exit(() => session.receive(text));
    const beats = setInterval(() => {
      const frame = beat.due(Date.now(), last);
      if (frame !== null && !this.#lost) write(frame);
    }, LINK_BEAT_LOOK_MS);
    this.#serverEnd = () => {
      clearInterval(beats);
      server.lines.delete(this);
      paced.close();
      whose.exit(() => server.dispatcher.close(session, { code: 1006 }));
    };
    whose.run(this.#owner, () => this.onopen?.({}));
  }

  send(text: string): void {
    // As a WebSocket does: before it is open it refuses, and what is sent after its end goes nowhere.
    if (this.readyState === 0) throw new Error("Still connecting");
    if (this.readyState !== 1) return;
    this.#carry(this.#up, text.length, () => this.#hears?.(text));
  }

  close(): void {
    if (this.readyState === 3) return;
    this.cut(0, 0);
  }

  /** It ends: of what is on its way, the first `up` and `down` still arrive. */
  cut(up: number, down: number): void {
    if (this.readyState === 3) return;
    const arrive = (parcels: Parcel[], count: number): void => {
      for (const parcel of parcels.splice(0).slice(0, count)) parcel.open();
    };
    arrive(this.#up, up);
    arrive(this.#down, down);
    this.#closes(1006);
  }

  #closes(code: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#lost = true;
    this.#serverEnd?.();
    this.#serverEnd = null;
    whose.run(this.#owner, () => this.onclose?.({ code, reason: "" }));
  }

  #carry(parcels: Parcel[], bytes: number, open: () => void): void {
    if (this.readyState !== 1) return;
    const down = parcels === this.#down;
    const now = Date.now();
    const before = down ? this.#downAt : this.#upAt;
    const at =
      Math.max(now + tripOf(this.way), before) + (down ? bytes / (this.way.slow ? 8 : 200) : 0);
    if (down) this.#downAt = at;
    else this.#upAt = at;
    parcels.push({ at, open });
    setTimeout(() => this.#arrives(parcels), Math.ceil(at) - now);
  }

  /** The next message is heard, if its time has come: each by itself, as a page and a server hear them. */
  #arrives(parcels: Parcel[]): void {
    if (this.readyState !== 1 || this.way.still) return;
    if (parcels[0] !== undefined && parcels[0].at <= Date.now()) parcels.shift()?.open();
  }

  /** What stood still goes on. */
  goesOn(): void {
    const now = Date.now();
    for (const parcels of [this.#up, this.#down])
      for (const { at } of parcels) if (at <= now) setTimeout(() => this.#arrives(parcels), 0);
  }

  get onTheWay(): { readonly up: number; readonly down: number } {
    return { up: this.#up.length, down: this.#down.length };
  }
}
