/**
 * What a person and the app say in one chat, at random: pages and the server itself send, steer, queue, take back, pause
 * and stop, while the lines drop, the chat's program starts, works, ends by itself or is replaced, and the server is
 * started anew on the same files, or dropped at any moment, with the program or without. At the end each message reached
 * the chat once or waits where the person sees it.
 *
 * One course: `COURSE=<seed> bun test src/ports/A0/messages-at-random.test.ts`; many: `COURSES=<first>-<last>`. The disk's
 * own time varies, so one that failed may come through the next time: `TRACE=1` goes through it until it fails, and tells
 * all that was said between the servers and the programs.
 */
import { afterAll, beforeAll, describe, spyOn, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import {
  AppFailure,
  FolderPath,
  OmpProcessId,
  RequestId,
  SessionFilePath,
  splitAppNotice,
  ThreadId,
} from "@omp-app/contracts";
import { CHAT_HOST_METHODS } from "@omp-app/contracts/chat-host";
import { writesDone } from "../../modules/A1/fs/atomic-file";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { type OmpProcess, type OmpProcessEvent, OmpProcessRegistry } from "../../process";
import { EventReplayHub } from "../../replay";
import { ompStandIn } from "../../test-fixtures/harnesses";
import { type A0PortContext, type A0Runtime, createA0Runtime } from "./index";
import { TakenSends } from "./taken-sends";
import { CUTS_TAKEN_UP, WaitingMessages } from "./waiting-messages";

const folder = FolderPath.parse(join(process.cwd(), "nowhere"));
const threadId = ThreadId.parse("omp-session-at-random");
const sessionFile = SessionFilePath.parse(join(folder, "at-random.jsonl"));
const scratch = join(process.cwd(), ".data", `at-random-${crypto.randomUUID()}`);

/** Numbers from 0 to 1, the same ones for the same seed. */
function numbers(seed: number): () => number {
  let state = seed * 2_654_435_761;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** What keeps the messages of the servers there were. */
const stores = new Set<{ written: () => Promise<void> }>();
/** How often they were given something of the chat to keep. */
let keeps = 0;

/** What `TRACE=1` prints. */
const tells = { on: false, lines: [] as string[] };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
async function ticks(count: number): Promise<void> {
  for (let tick = 0; tick < count; tick += 1) await turn();
}

/** A folder's files as they are at this moment. */
function copyNow(from: string, to: string): void {
  for (const each of readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [join(from, each.name), join(to, each.name)];
    if (each.isDirectory()) {
      mkdirSync(target, { recursive: true });
      copyNow(source, target);
    } else {
      try {
        writeFileSync(target, readFileSync(source));
      } catch {
        // A file half written had its name for a moment only.
      }
    }
  }
}

type Queue = "steering" | "followUp";
interface Prompt {
  readonly text: string;
  readonly streamingBehavior?: "steer" | "followUp";
  readonly sendId?: string;
}
interface Request {
  readonly id: string;
  readonly method: string;
  readonly params: Record<string, unknown>;
}
interface Waits {
  readonly text: string;
  readonly queue: Queue;
}

/** What there is beside the server: the chat's file, its programs, and what went wrong. */
class World {
  /** The user's messages in the chat's file. */
  readonly said: { readonly text: string; readonly at: number }[] = [];
  /** The last reply came to its end. */
  complete = true;
  programs: Program[] = [];
  /** The programs live through the server's end, as on Linux. */
  detached = true;
  /** The computer was started again since the chat was last written on. */
  startedAgain = false;
  /** What a Stop took from a turn that was still prepared: omp lets go of it. */
  readonly letGo = new Set<string>();
  /**
   * What a program took for a server that was gone before its answer. The page sends it again, and only that program knows
   * it has it: with another one started in between it is said once more.
   */
  readonly unheard = new Set<string>();
  /**
   * How many requests are made once more after a lost line. What a program answered to a server that is gone only that
   * program knows: it lives on for the moment the page needs to ask again.
   */
  again = 0;
  /** The last reply failed, which Retry has written again. */
  failed = false;
  /** The program that was stopped with the chat closed: what waits then does so until somebody opens it. */
  letBe = 0;
  /** Stopped by a person, and nothing was said since: the chat does nothing. */
  stopped = false;
  readonly wrong: string[] = [];
  readonly did: string[] = [];
  /** How many servers there were so far. */
  servers = 0;
  readonly slowly: () => number;

  constructor(readonly seed: number) {
    this.slowly = numbers(-seed);
  }

  get program(): Program | undefined {
    return this.programs.find(({ alive }) => alive);
  }

  /** Nobody opened the chat since it was closed, or left it before its program was given anything. */
  get staysClosed(): boolean {
    const { letBe, programs } = this;
    if (programs.length === 0) return true;
    return letBe > 0 && programs.slice(letBe).every(({ alive, isNew }) => isNew && !alive);
  }

  note(what: string): void {
    if (tells.on) tells.lines.push(`${what}\n`);
    this.did.push(what);
  }
}

/** A chat's program, by what the real one says and does (`chat-host/loop.ts`, `waiting.ts`, omp's queue). */
class Program {
  alive = true;
  greeted = false;
  pausedAt: number | null = null;
  /** `prepares`: omp took a message and does not show its turn yet. */
  turn: "none" | "prepares" | "runs" = "none";
  #preparing: { readonly text: string; readonly waited: boolean } | null = null;
  /** Held here while the chat is paused at rest. */
  held: Waits[] = [];
  queue: Waits[] = [];
  readonly #taken = new Map<string, unknown>();
  /** The request whose message began the turn. */
  #asker = "";
  /** Requests read later, as by a program that is busy. */
  readonly #inbox: Request[] = [];
  readonly slow: boolean;
  #seq = 0;
  link: Link | null = null;
  stopping = false;
  livesOn = false;
  /** It was given no message yet. */
  isNew = true;

  get stays(): boolean {
    return this.livesOn || this.world.again > 0;
  }

  constructor(readonly world: World) {
    this.slow = world.slowly() < 0.5;
    if (world.program !== undefined) world.wrong.push("two programs run on one file");
    world.programs.push(this);
    if (tells.on) tells.lines.push(`      program ${world.programs.length} starts\n`);
  }

  get shown(): readonly Waits[] {
    const begins = this.#preparing?.waited === true ? [this.#preparing.text] : [];
    return [
      ...begins.map((text) => ({ text, queue: "steering" as const })),
      ...this.held,
      ...this.queue,
    ];
  }

  /** The message whose turn it prepares, which no list shows: the page that sent it does. */
  get prepared(): string | null {
    return this.#preparing?.waited === false ? this.#preparing.text : null;
  }

  #texts(queue: Queue): string[] {
    return this.shown.flatMap((each) => (each.queue === queue ? [each.text] : []));
  }

  hello() {
    return {
      kind: "hello" as const,
      protocol: 1 as const,
      ompVersion: "18.12.6",
      methods: [...CHAT_HOST_METHODS],
      session: { id: threadId, file: sessionFile, cwd: folder },
    };
  }

  greet(): void {
    if (!this.alive || this.greeted || this.link === null) return;
    this.greeted = true;
    this.link.receive(this.hello());
    this.#tellQueue();
  }

  emit(event: Record<string, unknown>): void {
    this.#seq += 1;
    this.link?.receive({ kind: "event", seq: this.#seq, event });
  }

  #tellQueue(): void {
    this.emit({
      type: "queue_update",
      steering: this.#texts("steering"),
      followUp: this.#texts("followUp"),
      liveSteered: 0,
    });
  }

  asked(request: Request): void {
    this.#inbox.push(request);
    if (!this.slow) this.reads();
  }

  /** Reads what it was asked. */
  reads(): void {
    for (let next = this.#inbox.shift(); next !== undefined; next = this.#inbox.shift()) {
      if (!this.alive || this.stopping) return;
      this.#answer(next);
    }
  }

  #answer({ id, method, params }: Request): unknown {
    const respond = (result: unknown) =>
      this.link?.receive({ kind: "response", id, ok: true, result });
    const refuse = (code: string) =>
      this.link?.receive({ kind: "response", id, ok: false, error: { code, message: code } });
    switch (method) {
      case "prompt":
        this.isNew = false;
        if (this.link?.hears(id) !== true) this.world.unheard.add(params.text as string);
        return this.#prompt(id, params as unknown as Prompt, respond, refuse);
      case "get_state":
        return respond({
          sessionId: threadId,
          sessionFile,
          messageCount: this.world.said.length,
          isStreaming: this.turn !== "none",
          isCompacting: false,
          isSettled: this.turn === "none" && this.shown.length === 0,
          queuedMessages: {
            steering: this.#texts("steering"),
            followUp: this.#texts("followUp"),
            liveSteered: 0,
          },
        });
      case "replay_live":
        if (this.turn !== "none") this.emit({ type: "agent_start" });
        if (this.pausedAt !== null) this.emit({ type: "pause_changed", pausedAt: this.pausedAt });
        return respond({});
      case "pause":
        if (this.pausedAt === null) {
          this.pausedAt = Date.now();
          this.emit({ type: "pause_changed", pausedAt: this.pausedAt });
        }
        return respond({ pausedAt: this.pausedAt });
      case "resume":
        if (this.pausedAt !== null) {
          this.pausedAt = null;
          this.emit({ type: "pause_changed", pausedAt: null });
          this.#goOn();
        }
        return respond({ pausedAt: null });
      case "remove_queued_message": {
        if (this.#again(params.sendId)) return respond(this.#taken.get(params.sendId as string));
        const at = (of: readonly Waits[]) =>
          of.findIndex(({ text, queue }) => text === params.message && queue === params.queue);
        for (const of of [this.held, this.queue])
          if (at(of) !== -1) {
            of.splice(at(of), 1);
            this.#tellQueue();
            if (of === this.held) this.#settles();
            const removed = { removed: true, text: params.message };
            this.#taken.set(params.sendId as string, removed);
            return respond(removed);
          }
        return respond({ removed: false });
      }
      case "abort_and_restore_queue": {
        if (this.#again(params.sendId)) return respond(this.#taken.get(params.sendId as string));
        const back = this.shown;
        const waited = this.held.length > 0;
        this.held = [];
        this.queue = [];
        const ran = this.turn !== "none";
        if (this.#preparing?.waited === false) this.world.letGo.add(this.#preparing.text);
        this.turn = "none";
        this.#preparing = null;
        this.world.stopped = true;
        this.#tellQueue();
        // One that waited in a paused chat has its result as it is taken back.
        if (ran || waited) this.#settles();
        const restored = {
          steering: back.filter(({ queue }) => queue === "steering"),
          followUp: back.filter(({ queue }) => queue === "followUp"),
        };
        this.#taken.set(params.sendId as string, restored);
        return respond(restored);
      }
      default:
        return respond({});
    }
  }

  #again(sendId: unknown): boolean {
    return typeof sendId === "string" && this.#taken.has(sendId);
  }

  #prompt(
    id: string,
    { text, streamingBehavior, sendId }: Prompt,
    respond: (result: unknown) => void,
    refuse: (code: string) => void,
  ): void {
    const { world } = this;
    if (sendId !== undefined && this.#taken.has(sendId)) {
      // Asked again by a server that hears the answer: that one knows of it now.
      if (this.link?.hears(id) === true) world.unheard.delete(text);
      respond({ resultFollows: this.#taken.get(sendId) === true });
      return;
    }
    if (text === "/retry") {
      const again = this.turn === "none" && this.pausedAt === null && world.failed;
      if (sendId !== undefined) this.#taken.set(sendId, again);
      // omp says that the turn begins before it answers, or after.
      const before = world.slowly() < 0.5;
      if (!before) respond({ resultFollows: again });
      if (again) {
        this.#asker = id;
        this.turn = "runs";
        world.stopped = false;
        this.#starts();
      }
      if (before) respond({ resultFollows: again });
      return;
    }
    const word = splitAppNotice(text)?.source === "restart";
    if (this.turn !== "none" && streamingBehavior === undefined) {
      refuse("agent_busy");
      return;
    }
    if (word && world.stopped) world.wrong.push("a stopped chat was told to go on");
    if (!word) world.stopped = false;
    if (sendId !== undefined) this.#taken.set(sendId, true);
    const queue = streamingBehavior === "followUp" ? "followUp" : "steering";
    if (this.pausedAt !== null && this.turn === "none") {
      this.held.push({ text, queue });
      this.#tellQueue();
    } else if (this.turn !== "none") {
      this.queue.push({ text, queue });
      this.#tellQueue();
    } else {
      this.turn = "prepares";
      this.#preparing = { text, waited: false };
      this.#asker = id;
    }
    respond({ resultFollows: true });
  }

  #goOn(): void {
    const [first, ...rest] = this.held;
    if (first === undefined) return;
    this.held = [];
    if (this.turn === "none") {
      this.turn = "prepares";
      this.#preparing = { text: first.text, waited: true };
      this.queue.push(...rest);
    } else this.queue.push(first, ...rest);
  }

  #says(text: string): void {
    if (tells.on) tells.lines.push(`      SAID ${text}\n`);
    this.world.said.push({ text, at: Date.now() });
  }

  /** The turn goes on by one step: it begins, reads what was steered into it, or ends. */
  step(): void {
    if (!this.alive || this.stopping || this.pausedAt !== null) return;
    if (this.turn === "prepares") {
      const preparing = this.#preparing;
      this.#preparing = null;
      this.turn = "runs";
      this.#starts();
      if (preparing !== null) this.#says(preparing.text);
      if (preparing?.waited === true) this.#tellQueue();
      return;
    }
    if (this.turn !== "runs") return;
    const steered = this.queue.filter(({ queue }) => queue === "steering");
    const next = steered.length > 0 ? steered : this.queue.slice(0, 1);
    if (next.length > 0) {
      this.queue = this.queue.filter((each) => !next.includes(each));
      for (const { text } of next) this.#says(text);
      this.#tellQueue();
      return;
    }
    this.turn = "none";
    this.world.complete = true;
    this.#settles();
  }

  #starts(): void {
    this.world.complete = false;
    this.world.failed = false;
    this.emit({ type: "agent_start" });
  }

  /** The provider refuses the reply: the turn is over, and nothing tries it again by itself. */
  fails(): void {
    if (!this.alive || this.stopping || this.turn !== "runs" || this.queue.length > 0) return;
    this.turn = "none";
    this.world.failed = true;
    this.#settles("error");
  }

  #settles(status = "completed"): void {
    this.livesOn = false;
    // The result of each went out: none follows a repeat.
    for (const [sendId, answer] of this.#taken) if (answer === true) this.#taken.set(sendId, false);
    this.emit({
      type: "prompt_result",
      requestId: this.#asker,
      agentInvoked: true,
      status,
      sessionSettled: true,
    });
    this.emit({ type: "session_settled" });
  }

  /** Ends by itself. */
  ends(): void {
    if (!this.alive || this.stays) return;
    this.alive = false;
    this.link?.ended("exited");
  }
}

/** One server's line to a program. */
class Link implements OmpProcess {
  readonly threadId = threadId;
  readonly folder = folder;
  readonly processId = OmpProcessId.parse("process-at-random");
  readonly pid = 777;
  readonly stderrTail = "";
  status: OmpProcessEvent["status"] = "starting";
  readonly #chunks = new Set<(chunk: Uint8Array) => void>();
  readonly #closes = new Set<(cause?: unknown) => void>();
  #coming = "";
  readonly #events = new Set<(event: OmpProcessEvent) => void>();

  constructor(
    readonly server: Server,
    public program: Program | null,
  ) {
    if (program !== null) {
      program.link = this;
      this.status = "running";
    }
  }

  start(): Promise<void> {
    if (!this.server.alive || this.server.closing) return new Promise(() => undefined);
    if (this.program === null && this.status === "stopped")
      return Promise.reject(new Error("This omp process was already stopped"));
    if (this.program === null) {
      this.program = new Program(this.server.world);
      this.program.link = this;
      this.#say("running");
      if (this.server.world.slowly() < 0.5) this.program.greet();
    } else {
      this.receive(this.program.hello());
    }
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    if (!this.server.alive) return new Promise(() => undefined);
    const { program } = this;
    if (program?.alive === true) {
      program.stopping = true;
      if (this.server.world.slowly() < 0.5) {
        const through = Promise.withResolvers<void>();
        this.server.stops.push(through.resolve);
        await through.promise;
      }
      program.alive = false;
    }
    if (tells.on) tells.lines.push(`      a program was stopped\n`);
    if (this.status !== "exited") this.ended("stopped");
  }

  close(): Promise<void> {
    return this.stop();
  }

  get release(): (() => Promise<void>) | undefined {
    if (!this.server.world.detached) return undefined;
    return async () => {
      if (this.program !== null) this.program.link = null;
    };
  }

  writeLine(line: string): Promise<void> {
    if (!this.server.alive) return new Promise(() => undefined);
    if (this.status !== "running") return Promise.reject(new Error("omp is not there"));
    const message = JSON.parse(line) as Request & { readonly kind: string };
    if (tells.on) tells.lines.push(`      > ${line.slice(0, 200)}`);
    // Never in the same breath, as over a socket.
    if (message.kind === "request") {
      const request = { ...message, id: `${this.server.name}${message.id}` };
      queueMicrotask(() => this.program?.asked(request));
    }
    return Promise.resolve();
  }

  /** Whether the answer to this request comes to its server. */
  hears(id: string): boolean {
    return this.server.alive && !this.server.closing && id.startsWith(this.server.name);
  }

  receive(said: object): void {
    let line = said as Record<string, unknown>;
    if (line.kind === "response") {
      // Answers go to who asked, and a server that ended hears none.
      const id = String(line.id);
      if (!id.startsWith(this.server.name)) return;
      line = { ...line, id: id.slice(this.server.name.length) };
    }
    const event = line.event as Record<string, unknown> | undefined;
    if (event?.type === "prompt_result" && String(event.requestId).startsWith(this.server.name))
      line = {
        ...line,
        event: { ...event, requestId: String(event.requestId).slice(this.server.name.length) },
      };
    if (tells.on) tells.lines.push(`      < ${JSON.stringify(line).slice(0, 200)}\n`);
    if (!this.server.alive) return;
    // What is said in one breath comes in one piece, as over a socket.
    if (this.#coming === "") queueMicrotask(() => this.#arrives());
    this.#coming += `${JSON.stringify(line)}\n`;
  }

  #arrives(): void {
    const bytes = new TextEncoder().encode(this.#coming);
    this.#coming = "";
    if (!this.server.alive || bytes.length === 0) return;
    for (const listener of [...this.#chunks]) listener(bytes);
  }

  ended(status: "exited" | "stopped"): void {
    if (!this.server.alive) return;
    this.#arrives();
    this.#say(status);
    for (const listener of [...this.#closes]) listener();
  }

  #say(status: "running" | "exited" | "stopped"): void {
    this.status = status;
    const { appError } = new AppFailure({
      code: "omp_exited",
      message: "omp exited",
      retryable: true,
    });
    const event = {
      status,
      processId: this.processId,
      ...(status === "exited" ? { error: appError } : {}),
    } as OmpProcessEvent;
    for (const listener of [...this.#events]) listener(event);
  }

  onChunk(listener: (chunk: Uint8Array) => void): () => void {
    this.#chunks.add(listener);
    return () => this.#chunks.delete(listener);
  }
  onClose(listener: (cause?: unknown) => void): () => void {
    this.#closes.add(listener);
    return () => this.#closes.delete(listener);
  }
  onEvent(listener: (event: OmpProcessEvent) => void): () => void {
    this.#events.add(listener);
    return () => this.#events.delete(listener);
  }
}

type Handler = (args: unknown, context: unknown) => unknown;

class Server {
  alive = true;
  closing = false;
  readonly stops: (() => void)[] = [];
  readonly runtime: A0Runtime;
  readonly registry: OmpProcessRegistry;
  readonly #timers = new Map<number, () => void>();
  #timer = 0;

  constructor(
    readonly world: World,
    readonly dir: string,
    /** Its requests' names begin with it, as each server's differ. */
    readonly name: string,
    movesWhenSettled: boolean,
  ) {
    const timer = {
      setTimeout: (handler: () => void) => {
        this.#timer += 1;
        this.#timers.set(this.#timer, handler);
        return this.#timer;
      },
      clearTimeout: (handle: unknown) => void this.#timers.delete(handle as number),
    };
    const never = { setTimeout: () => 0, clearTimeout: () => undefined };
    this.registry = new OmpProcessRegistry({
      createProcess: () => new Link(this, null),
      timer: never,
    });
    const chat = { threadId, folderPath: folder, sessionFile, goesOn: sessionFile };
    const context: A0PortContext = {
      processRegistry: this.registry,
      replay: new EventReplayHub(),
      capabilities: {},
      resolveThread: async () => chat,
      newestCopy: async () => undefined,
      harnesses: ompStandIn(),
      latestThread: async () => undefined,
      sessionFileExists: async () => true,
      serverInfo: {
        instanceId: "instance-at-random",
        serverVersion: "test",
        launchFolder: folder,
        omp: null,
      },
      health: { status: "ok" },
      ...(tells.on
        ? {
            logger: {
              warn: (what: string, more: object) =>
                tells.lines.push(`      WARN ${what} ${JSON.stringify(more)}\n`),
              info: () => undefined,
            } as never,
          }
        : {}),
      waitingMessagesDir: join(dir, "waiting-messages"),
      takenSendsFile: join(dir, "taken-sends.json"),
      usageResumeClock: { now: Date.now, timer },
      cutOffBy: async () => {
        if (world.startedAgain) return "the computer was started again";
        return world.complete ? null : "the app had ended with it";
      },
      saidSince: async (_, at) =>
        world.said.filter((each) => each.at >= at).map(({ text }) => text),
    };
    this.runtime = createA0Runtime(context);
    const { program } = world;
    if (program !== undefined) {
      const link = new Link(this, program);
      this.runtime.adopt(link, program.hello(), { restartWhenSettled: movesWhenSettled });
    }
    void this.runtime.goOnWithWaiting();
  }

  /** What waits in the chat, which has no program, goes to it once somebody opens it: paused, or cut off too often. */
  get leavesIt(): boolean {
    try {
      const file = join(this.dir, "waiting-messages", `${encodeURIComponent(threadId)}.json`);
      const { pausedAt, cuts = 0 } = JSON.parse(readFileSync(file, "utf8"));
      return pausedAt !== null || cuts >= CUTS_TAKEN_UP;
    } catch {
      return false;
    }
  }

  /** Ends as it does when it is asked to. */
  async closes(): Promise<void> {
    let closed = false;
    this.closing = true;
    const closing = this.runtime.dispose().then(() => {
      closed = true;
    });
    while (!closed) {
      this.stops.shift()?.();
      await turn();
    }
    await closing;
    this.alive = false;
  }

  fires(): void {
    const due = [...this.#timers.values()];
    this.#timers.clear();
    for (const handler of due) handler();
  }

  async ask(name: string, args: unknown, connectionId: string, signal: AbortSignal) {
    const [port] = this.runtime.registrations;
    const handler = port?.handlers[name] as Handler;
    return handler(args, {
      signal,
      connectionId,
      requestId: RequestId.parse("at-random"),
      portContext: undefined,
    });
  }
}

class LinkLost extends Error {}

/** One message, and what became of it as far as who said it knows. */
interface Said {
  readonly text: string;
  readonly by: string;
  readonly sendId: string;
  readonly at: number;
  readonly mode: "steer" | "followUp" | undefined;
  /** `back`: in its page's box again; `removed`: taken out of the queue by hand. */
  is: "under way" | "taken" | "back" | "removed";
  why?: string;
  /** What became of the app's notice before its queue knew that the chat has it. */
  was?: Said["is"];
}

class Page {
  #line = 0;
  lost = Promise.withResolvers<never>();
  #gone = new AbortController();
  #opened: Promise<unknown> | null = null;

  constructor(
    readonly name: string,
    readonly course: Course,
  ) {
    this.lost.promise.catch(() => undefined);
  }

  get connection(): string {
    return `${this.name}-${this.#line}`;
  }

  /** Its line drops; the server hears of it, unless it is gone itself. */
  drops(): void {
    const { server } = this.course;
    this.#gone.abort();
    if (server.alive) void server.runtime.registrations[0]?.onConnectionClosed?.(this.connection);
    this.lost.reject(new LinkLost());
    this.#line += 1;
    this.lost = Promise.withResolvers<never>();
    this.lost.promise.catch(() => undefined);
    this.#gone = new AbortController();
    this.#opened = null;
  }

  async ask<T>(name: string, args: object): Promise<T> {
    await this.course.serverThere();
    // The answer takes its time on the way: a line that drops meanwhile loses it.
    const answer = this.course.server
      .ask(name, { threadId, ...args }, this.connection, this.#gone.signal)
      .finally(() => ticks(Math.floor(this.course.world.slowly() * 4)));
    return (await Promise.race([answer, this.lost.promise])) as T;
  }

  /** Its chat ended on the server, and it is told so. */
  forgets(): void {
    this.#opened = null;
  }

  opens(): Promise<unknown> {
    if (this.#opened === null) {
      const opening = this.ask("open", {});
      this.#opened = opening;
      opening.catch(() => {
        if (this.#opened === opening) this.#opened = null;
      });
    }
    return this.#opened;
  }

  /** A request that is made again under its id until its answer comes. */
  async once<T>(method: string, params: object, sendId: string): Promise<T> {
    const { world } = this.course;
    let again = false;
    try {
      for (let gone = 0; ; ) {
        const opening = this.opens();
        try {
          return await this.ask<T>("request", { method, params, sendId });
        } catch (failure) {
          if (failure instanceof LinkLost) {
            if (!again) world.again += 1;
            again = true;
            continue;
          }
          const code = failure instanceof AppFailure ? failure.appError.code : "";
          gone += 1;
          if (gone > 1 || (code !== "not_found" && code !== "omp_exited")) throw failure;
          // Opened again, and once more.
          await opening.catch(() => undefined);
          this.#opened = null;
          await this.opens().catch(() => undefined);
        }
      }
    } finally {
      if (again) world.again -= 1;
    }
  }

  async says(said: Said): Promise<void> {
    const { text, mode, sendId } = said;
    const prompt = (streamingBehavior: Said["mode"]) =>
      this.once("prompt", { text, ...(streamingBehavior && { streamingBehavior }) }, sendId);
    try {
      await prompt(mode).catch((failure: unknown) => {
        if (!(failure instanceof AppFailure) || failure.appError.code !== "agent_busy")
          throw failure;
        return prompt("steer");
      });
      if (said.is === "under way") said.is = "taken";
    } catch (failure) {
      said.is = "back";
      said.why = failure instanceof Error ? failure.message : String(failure);
    }
  }
}

/** One thing that happens in a course: who does what, the number it chooses by, and for how long nothing happens then. */
interface Step {
  readonly page: number;
  readonly what: string;
  readonly choice: number;
  readonly rest: number;
}

const OFTEN = [
  ...["says", "says", "steers", "says for later", "the app tells it", "opens"],
  ...["hello comes", "the program reads", "the program reads"],
  ...["the turn goes on", "the turn goes on", "the turn goes on"],
];
const SELDOM = [
  ...["loses its line", "loses its line", "pauses", "lets it go on", "stops", "takes one back"],
  ...["the program ends", "a stop is through", "time passes", "time passes"],
  ...["starts it again by hand", "the chat is let go", "the reply fails", "presses Retry"],
  ...["the server is replaced", "the server is dropped", "the computer goes down"],
  ...["the server is dropped, then the program ends"],
];

function planOf(seed: number): readonly Step[] {
  const next = numbers(seed);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)] as T;
  return Array.from({ length: 24 }, () => ({
    page: Math.floor(next() * 2),
    what: pick(next() < 0.65 ? OFTEN : SELDOM),
    choice: next(),
    rest: Math.floor(next() * 4),
  }));
}

class Course {
  /** What the step under way chooses by. */
  #choice = 0;
  readonly world: World;
  server: Server;
  readonly pages: readonly Page[];
  readonly messages: Said[] = [];
  /** The app's own notices that were not told yet, as its queue keeps them. */
  #notices: Said[] = [];
  #there = Promise.withResolvers<void>();
  #telling = false;
  /** The server kept the app's last notice back, as the chat is paused: it may be that with no program. */
  #heldBack = false;
  #asks = 0;
  /** What was asked and is not answered yet. */
  #open = 0;

  constructor(
    readonly seed: number,
    readonly plan: readonly Step[],
  ) {
    this.world = new World(seed);
    this.world.detached = numbers(-seed)() < 0.7;
    this.server = new Server(this.world, this.#dir(), "0/", false);
    this.#there.resolve();
    this.pages = ["phone", "desktop"].map((name) => new Page(name, this));
  }

  #dir(): string {
    const dir = join(scratch, crypto.randomUUID());
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Once a server is there. */
  async serverThere(): Promise<void> {
    await this.#there.promise;
  }

  #runs(what: Promise<unknown>): void {
    this.#open += 1;
    void what
      .catch(() => undefined)
      .finally(() => {
        this.#open -= 1;
      });
  }

  message(by: string, mode: Said["mode"]): Said {
    const number = this.messages.length + 1;
    // The desktop's clock is ahead of the server's in some.
    const at = Date.now() + (by === "desktop" && this.seed % 3 === 0 ? 5_000 : 0);
    const said: Said = {
      text: `m${number}`,
      by,
      // A page's says when it was sent (`newSendId`), the app's own names the notice.
      sendId: by === "the app" ? `task:${number}` : `send-${at.toString(36)}-${number}`,
      at,
      mode,
      is: "under way",
    };
    this.messages.push(said);
    return said;
  }

  says(page: Page, mode: Said["mode"]): void {
    const said = this.message(page.name, mode);
    this.world.note(`${page.name} says ${said.text}${mode === undefined ? "" : ` (${mode})`}`);
    this.#runs(page.says(said));
  }

  /** The app's queue gives its notices to the chat, one after another, and forgets each once that is kept. */
  async #tells(): Promise<void> {
    if (this.#telling) return;
    this.#telling = true;
    const { server } = this;
    for (const notice of [...this.#notices]) {
      const { outcome } = await Promise.race([
        server.runtime.tasks.deliver({ kind: "chat", threadId }, notice.text, {
          steer: true,
          sendId: notice.sendId,
          since: notice.at,
        }),
        this.#dropped.promise,
      ]);
      this.#heldBack = outcome === "paused";
      if (outcome !== "sent") continue;
      // Written to its file.
      await ticks(Math.floor(this.world.slowly() * 4));
      if (!server.alive) break;
      this.#notices = this.#notices.filter((each) => each !== notice);
      const { program, said } = this.world;
      const there =
        program?.prepared === notice.text ||
        [...said, ...(program?.shown ?? [])].some(({ text }) => text === notice.text);
      notice.is = (there ? undefined : notice.was) ?? "taken";
    }
    if (server === this.server) this.#telling = false;
  }
  #dropped = Promise.withResolvers<{ readonly outcome: "shut" }>();

  tells(): void {
    void this.#tells();
  }

  readonly acts: Readonly<Record<string, (page: Page) => void | Promise<void>>> = {
    says: (page) => this.says(page, undefined),
    steers: (page) => this.says(page, "steer"),
    "says for later": (page) => this.says(page, "followUp"),
    "the app tells it": () => {
      const said = this.message("the app", "steer");
      this.world.note(`(${said.text})`);
      this.#notices.push(said);
      this.tells();
    },
    opens: (page) => void page.opens().catch(() => undefined),
    "loses its line": (page) => page.drops(),
    pauses: (page) => this.#asked(page.ask("request", { method: "pause", params: {} })),
    "lets it go on": (page) => this.#asked(page.ask("request", { method: "resume", params: {} })),
    stops: (page) => {
      this.#asks += 1;
      const stop = page.once<Record<Queue, readonly { text: string }[]>>(
        "abort_and_restore_queue",
        {},
        `stop-${this.#asks}-at-random`,
      );
      this.#runs(
        stop.then(({ steering, followUp }) => {
          for (const { text } of [...steering, ...followUp]) this.#becomes(text, "back");
        }),
      );
    },
    "presses Retry": (page) => {
      this.#asks += 1;
      this.#runs(page.once("prompt", { text: "/retry" }, `retry-${this.#asks}-at-random`));
    },
    "the reply fails": () => this.world.program?.fails(),
    "takes one back": (page) => {
      const waits = this.world.program?.shown ?? [];
      if (waits.length === 0) return;
      const { text, queue } = waits[Math.floor(this.#choice * waits.length)] as Waits;
      this.world.note(`(${text})`);
      this.#asks += 1;
      const removed = page.once<{ removed: boolean }>(
        "remove_queued_message",
        { message: text, queue },
        `take-${this.#asks}-at-random`,
      );
      this.#runs(removed.then((answer) => answer.removed && this.#becomes(text, "removed")));
    },
    "hello comes": () => this.world.program?.greet(),
    "the program reads": () => this.world.program?.reads(),
    "the turn goes on": () => this.world.program?.step(),
    "the program ends": () => this.world.program?.ends(),
    "a stop is through": () => this.server.stops.shift()?.(),
    "time passes": () => {
      this.server.fires();
      this.tells();
    },
    "starts it again by hand": (page) => {
      if (this.world.program?.stays !== true) this.#asked(page.ask("restart", {}));
    },
    "the chat is let go": async () => {
      if (this.world.program?.stays === true) return;
      // What was said before and what is said while it stops are told apart by the time.
      await Bun.sleep(2);
      for (const page of this.pages) page.forgets();
      this.world.letBe = this.world.programs.length;
      this.#asked(this.server.registry.stop(threadId, this.server.registry.watcherCount(threadId)));
    },
    "the server is replaced": async () => {
      const { server } = this;
      this.#there = Promise.withResolvers();
      for (const page of this.pages) page.drops();
      await server.closes();
      this.#begins(server.dir);
    },
    "the server is dropped": () => this.#drop(false),
    "the server is dropped, then the program ends": async () => {
      await this.#drop(false);
      await ticks(Math.floor(this.#choice * 12));
      this.world.program?.ends();
    },
    "the computer goes down": () => this.#drop(true),
  };

  #becomes(text: string, is: Said["is"]): void {
    const said = this.messages.find((each) => each.text === text);
    if (said === undefined) return;
    // A notice of the app's that its queue still has may be told again.
    if (this.#notices.includes(said)) said.was = is;
    else said.is = is;
  }

  #asked(what: Promise<unknown>): void {
    void what.catch(() => undefined);
  }

  /** All the server took is on the disk: one write leads to the next, the messages', then the answers that rest on them. */
  async #written(): Promise<void> {
    for (let quiet = 0, before = keeps; quiet < 3; quiet += 1) {
      for (const store of stores) await store.written();
      await writesDone(1_000);
      await ticks(2);
      if (keeps !== before) [quiet, before] = [0, keeps];
    }
  }

  async #drop(down: boolean): Promise<void> {
    const { server, world } = this;
    const computer = down && world.program?.stays !== true;
    // With the program gone too, what came in the last moment before is lost: no file has it yet.
    const running = world.program;
    // The same for a program that ends before the next server knows it: this one lives on until a turn of it is over.
    if (running !== undefined && !computer)
      running.livesOn =
        !running.stopping &&
        (running.livesOn || this.#choice < 0.5) &&
        running.shown.length + (running.prepared === null ? 0 : 1) > 0;
    if (computer || !world.detached || running?.greeted !== true || !running.livesOn)
      await this.#written();
    // It may have been started while the last writes were waited for.
    const { program } = world;
    const dir = this.#dir();
    // What is on the disk at this moment, a file half written among it: the server that goes writes on in its own.
    copyNow(server.dir, dir);
    server.alive = false;
    if (program !== undefined) {
      program.link = null;
      if (computer || !world.detached || program.stopping) program.alive = false;
    }
    if (computer) world.startedAgain = true;
    this.#there = Promise.withResolvers();
    for (const page of this.pages) page.drops();
    this.#begins(dir);
  }

  #begins(dir: string): void {
    const { program } = this.world;
    // One that did not say hello yet is found by no server.
    // One that was asked to stop ends without its server too.
    if (program?.greeted === false || program?.stopping === true) program.alive = false;
    this.server.alive = false;
    // Those that asked it in its last moment too.
    for (const page of this.pages) page.drops();
    this.#dropped.resolve({ outcome: "shut" });
    this.#dropped = Promise.withResolvers();
    this.#telling = false;
    this.world.servers += 1;
    // Not while an answer is on its way: its program is exchanged seconds after at the soonest, the page asks at once.
    const moves = this.#choice < 0.3 && this.#open === 0 && this.#notices.length === 0;
    this.server = new Server(this.world, dir, `${this.world.servers}/`, moves);
    this.#there.resolve();
    this.tells();
  }

  /** What was held back goes on, until nothing moves any more; `opened`: the pages have the chat open meanwhile. */
  async #comesToRest(opened = true): Promise<void> {
    const { world } = this;
    // The chat's program, or a message on its way to it unless it is paused: a file is still read, on a busy machine.
    const awaited = () =>
      (opened && world.program?.alive !== true) ||
      world.program?.greeted === false ||
      world.program?.stopping === true ||
      this.#open > 0 ||
      (this.#notices.length > 0 && world.program?.pausedAt === null);
    for (let still = 0, before = "", round = 0; still < (awaited() ? 40 : 6); round += 1) {
      if (round > 400) {
        world.wrong.push("it does not come to rest");
        return;
      }
      if (opened) {
        // A chat the server no longer has is opened anew by its page.
        if (!this.server.registry.has(threadId)) for (const page of this.pages) page.forgets();
        for (const page of this.pages) void page.opens().catch(() => undefined);
      }
      world.program?.greet();
      this.server.stops.shift()?.();
      world.program?.reads();
      world.program?.step();
      await ticks(3);
      if (round % 3 === 2) {
        this.server.fires();
        this.tells();
      }
      const now = JSON.stringify([
        world.said.length,
        world.programs.length,
        world.program?.shown,
        world.program?.turn,
        this.#open,
        this.#notices.length,
      ]);
      still = now === before ? still + 1 : 0;
      if (still > 0) {
        for (const store of stores) await store.written();
        await writesDone(1_000);
      }
      if (still > 3 && awaited()) await Bun.sleep(2);
      before = now;
    }
  }

  async run(): Promise<void> {
    const { world } = this;
    for (const { page: at, what, choice, rest } of this.plan) {
      const page = this.pages[at] as Page;
      this.#choice = choice;
      if (!/^(says|steers)/.test(what))
        world.note(/^(the|hello|a|time)\b/.test(what) ? what : `${page.name} ${what}`);
      await this.acts[what]?.(page);
      await ticks(rest);
    }
    world.note("END");
    if (this.seed % 2 === 0) await this.#unwatched();
    await this.#atRest("at rest");
    if (this.#isPaused) {
      void this.pages[0]?.ask("request", { method: "resume", params: {} }).catch(() => undefined);
      await this.#atRest("gone on");
    }
    await this.server.closes();
    if (world.wrong.length > 0)
      throw new Error(`${world.did.join(", ")}: ${[...new Set(world.wrong)].join("; ")}`);
  }

  /** A paused chat whose program ended with nobody there gets another one once something is asked of it. */
  get #isPaused(): boolean {
    const { program } = this.world;
    return program === undefined ? this.#heldBack : program.pausedAt !== null;
  }

  /** Nobody looks: what a chat is still to do it does by itself, unless it is paused. */
  async #unwatched(): Promise<void> {
    const waits = (): string[] => {
      const { said, letGo } = this.world;
      return this.messages.flatMap(({ text, is }) =>
        is === "taken" && !letGo.has(text) && !said.some((each) => each.text === text)
          ? [text]
          : [],
      );
    };
    const paused = () =>
      this.world.staysClosed ||
      (this.world.program === undefined
        ? this.server.leavesIt
        : this.world.program.pausedAt !== null);
    await this.#comesToRest(false);
    for (let time = 0; waits().length > 0 && !paused() && time < 5; time += 1) {
      await Bun.sleep(30);
      await this.#comesToRest(false);
    }
    if (!paused())
      this.world.wrong.push(
        ...waits().map((text) => `${text} waits until somebody opens the chat`),
      );
  }

  /** What is wrong at rest and stays so: on a busy machine a file may still be read when nothing seems to move. */
  async #atRest(when: string): Promise<void> {
    await this.#comesToRest();
    let wrong = this.#look(when);
    for (let time = 0; wrong.length > 0 && time < 5; time += 1) {
      await Bun.sleep(30);
      await this.#comesToRest();
      wrong = this.#look(when);
    }
    this.world.wrong.push(...wrong);
  }

  #look(when: string): string[] {
    const { world } = this;
    const wrong: string[] = [];
    const { program } = world;
    const paused = this.#isPaused;
    if (this.#open > 0) wrong.push(`${when}: ${this.#open} never answered`);
    const rests = program?.turn === "none" && program.shown.length === 0;
    if (rests && this.server.registry.busyOf(threadId) === true)
      wrong.push(`${when}: it says that it works`);
    for (const { text, is, why, by } of this.messages) {
      const said = world.said.filter((each) => each.text === text).length;
      const waits =
        (program?.shown ?? []).filter((each) => each.text === text).length +
        (program?.prepared === text ? 1 : 0);
      const told = `${when}: ${text} of ${by}`;
      if (said + waits > 1 && !world.unheard.has(text))
        wrong.push(`${told} is there ${said + waits} times`);
      if (is === "taken" && said + waits === 0 && !world.letGo.has(text))
        wrong.push(`${told} is lost`);
      if ((is === "removed" || is === "back") && said + waits > 0)
        wrong.push(`${told} is ${is} (${why ?? "handed back"}) and said`);
      if (!paused && waits > 0) wrong.push(`${told} waits in a chat that is not paused`);
      if (is === "under way" && !(paused && by === "the app"))
        wrong.push(`${told} is still under way`);
    }
    return wrong;
  }
}

/** Goes through a course; what went wrong in it, null: nothing. */
async function goes(seed: number, plan: readonly Step[]): Promise<string | null> {
  const course = new Course(seed, plan);
  const late = Promise.withResolvers<string>();
  const timer = setTimeout(
    () => late.resolve(`${course.world.did.join(", ")}: it stands still`),
    5_000,
  );
  try {
    return await Promise.race([course.run().then(() => null), late.promise]);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
  }
}

/** The same course without the steps it goes wrong without as well. */
async function shortest(seed: number, plan: readonly Step[], wrong: string): Promise<string> {
  let [steps, told] = [plan, wrong];
  for (let at = 0; at < steps.length; ) {
    const without = steps.toSpliced(at, 1);
    const still = await goes(seed, without);
    if (still === null) at += 1;
    else [steps, told] = [without, still];
  }
  if (Bun.env.TRACE !== undefined) {
    tells.on = true;
    let wrong: string | null = null;
    for (let tries = 0; tries < 100 && wrong === null; tries += 1) {
      tells.lines = ["=====\n"];
      wrong = await goes(seed, steps);
    }
    process.stderr.write(`${tells.lines.join("")}=> ${wrong}\n`);
    tells.on = false;
  }
  return told;
}

describe("what is said in a chat, at random", () => {
  const spies: { mockRestore: () => void }[] = [];
  beforeAll(async () => {
    mkdirSync(scratch, { recursive: true });
    // The disk is not waited for: a course writes dozens of files.
    const file = await open(join(scratch, "any"), "w");
    const handles = Object.getPrototypeOf(file) as { sync: () => Promise<void> };
    spies.push(spyOn(handles, "sync").mockImplementation(turn));
    await file.close();
    // Which of them write, for a server that ends once they are through.
    const { keep } = WaitingMessages.prototype;
    spies.push(
      spyOn(WaitingMessages.prototype, "keep").mockImplementation(function (
        this: WaitingMessages,
        ...kept
      ) {
        stores.add(this);
        keeps += 1;
        keep.apply(this, kept);
      }),
    );
    const { once } = TakenSends.prototype;
    spies.push(
      spyOn(TakenSends.prototype, "once").mockImplementation(function (this: TakenSends, ...asked) {
        stores.add(this);
        return once.apply(this, asked);
      }),
    );
  });
  afterAll(async () => {
    for (const spy of spies) spy.mockRestore();
    await removeTree(scratch);
  }, 120_000);

  const [first = 1, last = 200] = (Bun.env.COURSES ?? Bun.env.COURSE ?? "1-200")
    .split("-")
    .map(Number);
  test("each message reaches the chat once, or waits where the person sees it", async () => {
    const failed: string[] = [];
    for (let seed = first; seed <= (Bun.env.COURSE === undefined ? last : first); seed += 1) {
      const plan = planOf(seed);
      stores.clear();
      let wrong = await goes(seed, plan);
      for (let at = 0; Bun.env.TRACE !== undefined && wrong === null && at < 150; at += 1)
        wrong = await goes(seed, plan);
      if (wrong !== null) failed.push(`Course ${seed}: ${await shortest(seed, plan, wrong)}`);
      if (Bun.env.COURSES === undefined && failed.length > 0) break;
    }
    if (failed.length > 0)
      throw new Error(`${failed.length} courses failed:\n${failed.slice(0, 12).join("\n\n")}`);
  }, 3_600_000);
});
