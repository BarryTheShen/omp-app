/**
 * omp as the pages meet it: one chat's program with its turns, its queue and its file on the disk. It says what omp says,
 * in omp's order; its events go through the chat host's own stream (`chat-host/events.ts`). Each thing it does is one
 * step, so a course can put anything between two of them.
 */
import { appendFileSync, closeSync, openSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { CHAT_HOST_FEATURES, CHAT_HOST_METHODS } from "@omp-app/contracts/chat-host";
import { appEvent, SessionEventStream } from "./server";

export type Json = Record<string, unknown>;
export interface Entry extends Json {
  readonly id: string;
  readonly parentId: string | null;
  readonly type: string;
  readonly timestamp: string;
  readonly message?: Json;
}

export const MODELS = ["m-one", "m-two", "m-three"] as const;
export const PROVIDER = "acme";
export const ROLES = [
  { role: "smol", modelId: "m-one", thinkingLevel: null },
  { role: "default", modelId: "m-two", thinkingLevel: "medium" },
  { role: "slow", modelId: "m-three", thinkingLevel: "high" },
];
const modelOf = (id: string) => ({
  id,
  provider: PROVIDER,
  name: id.toUpperCase(),
  api: "acme-messages",
  contextWindow: 200_000,
  maxTokens: 8_000,
  reasoning: true,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
});
const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** A reply, with nothing said yet. */
export const REPLY = {
  role: "assistant",
  content: [] as readonly Json[],
  api: "acme-messages",
  provider: PROVIDER,
  model: String(MODELS[1]),
  usage: USAGE,
  stopReason: "stop",
};

/** What it takes once, however often it is asked. */
const ONCE = new Set([
  "prompt",
  "steer",
  "follow_up",
  "abort_and_restore_queue",
  "remove_queued_message",
]);
/** How long omp gets a turn ready before it says that it begins. */
const PREPARES_MS = 200;
/** How long after saying a message it has written it into the chat's file. */
const WRITES_MS = 10;
/** How long it waits before it tries again after an error. */
const TRIES_AGAIN_MS = 2_000;
/** How soon it goes on with what waits, after a turn that failed. */
const GOES_ON_MS = 2;

/** How long the line with a chat's name is, which omp writes anew in its place. */
const NAME_BYTES = 256;
/** Every write of a listed file has a time of its own, as two that are apart in a course can fall into one on the disk. */
let writes = 0;

/** The chat's file: what omp has written, and what it is about to (`late`: it writes a moment after it says so). */
export class ChatFile {
  readonly entries: Entry[] = [];
  /** What the chat is called, and who said so. */
  name: { readonly title: string; readonly source: "auto" | "user" } | null = null;
  isThere = false;
  #late = "";
  #last = 0;
  readonly #header: string;

  constructor(
    readonly path: string,
    readonly threadId: string,
    folder: string,
    /** As omp's own: it begins with the line of the chat's name, and is there from the first message on. */
    readonly isListed = false,
    /** As an older omp's: it is there from the first reply on. */
    readonly isLate = false,
  ) {
    const header = { type: "session", version: 3, id: threadId, cwd: folder };
    this.#header = `${JSON.stringify({ ...header, timestamp: new Date().toISOString() })}\n`;
    if (!isListed) this.makes();
  }

  makes(): void {
    if (this.isThere) return;
    this.isThere = true;
    writeFileSync(this.path, `${this.isListed ? this.#nameLine() : ""}${this.#header}`);
    this.#dates();
  }

  #nameLine(): string {
    const { title = "", source } = this.name ?? {};
    const updatedAt = new Date().toISOString();
    const line = { type: "title", v: 1, title, ...(source && { source }), updatedAt, pad: "" };
    const pad = " ".repeat(NAME_BYTES - 1 - Buffer.byteLength(JSON.stringify(line)));
    return `${JSON.stringify({ ...line, pad })}\n`;
  }

  #dates(): void {
    if (!this.isListed) return;
    writes += 1;
    const at = Date.now() / 1_000 + (writes % 1_000) / 1_000_000;
    utimesSync(this.path, at, at);
  }

  /** Names the chat; false: a name of the person's stays. */
  named(title: string, source: "auto" | "user"): boolean {
    if (this.name?.source === "user" && source === "auto") return false;
    this.name = { title, source };
    if (!this.isThere) return true;
    const file = openSync(this.path, "r+");
    writeSync(file, this.#nameLine(), 0);
    closeSync(file);
    this.#dates();
    return true;
  }

  get end(): string | null {
    return this.entries.at(-1)?.id ?? null;
  }

  /** A chat goes on in this file: what the other one held is in it. */
  continues(from: ChatFile): void {
    this.name = from.name;
    this.entries.push(...from.entries);
    this.#last = this.entries.length;
    this.#late = this.entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
    if (from.isThere) this.makes();
    this.write();
  }

  add(parentId: string | null, fields: Json & { readonly type: string }): Entry {
    this.#last += 1;
    const id = `e${String(this.#last).padStart(4, "0")}`;
    const timestamp = new Date().toISOString();
    const entry = { timestamp, ...fields, id, parentId } as Entry;
    this.entries.push(entry);
    this.#late += `${JSON.stringify(entry)}\n`;
    return entry;
  }

  write(): void {
    if (this.#late === "" || !this.isThere) return;
    const late = this.#late;
    this.#late = "";
    appendFileSync(this.path, late);
    this.#dates();
  }

  /** The entries from the chat's start to `leaf`. */
  branch(leaf: string | null): Entry[] {
    const byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    const out: Entry[] = [];
    for (let at = leaf; at !== null; ) {
      const entry = byId.get(at);
      if (entry === undefined) break;
      out.push(entry);
      at = entry.parentId;
    }
    return out.reverse();
  }
}

/** Where the program's lines go: the server's end of its pipe. */
export interface Pipe {
  takes(line: string): void;
}

interface Waiting {
  readonly text: string;
  /** The pictures it goes with, as they came. */
  readonly images?: readonly Json[];
  readonly at: number;
  /** The request whose result is owed once it is taken by a turn. */
  readonly request: string | null;
}

interface Asked {
  readonly id: string;
  readonly params: Json;
}

/** A message taken out of the queue. */
const givenBack = ({ text, images }: Waiting): Json => ({
  text,
  ...(images === undefined ? {} : { images }),
});

/** What omp makes of a command of the chat's own: it stands so in its queue and in the chat. */
export const wordsOf = (text: string): string => text.replace(/^\/say (\d+)$/, "Say it $1 times.");

type Phase = "rests" | "prepares" | "between" | "writes" | "tool" | "retries" | "summary";

export const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : (content as Json[])
        .map((block) => (block.type === "text" ? String(block.text) : ""))
        .join("");

export class Omp {
  alive = true;
  pipe: Pipe | null = null;
  phase: Phase = "rests";
  #before: Phase = "rests";
  pausedAt: number | null = null;
  /** When the turn began. */
  began = 0;
  readonly born = Date.now();
  model: string;
  /** As set (`auto`), and what it comes to. */
  configured: string;
  steering: Waiting[] = [];
  followUp: Waiting[] = [];
  /** How many of `steering` the turn has already, and the chat not yet. */
  taken = 0;
  leaf: string | null;
  open: Asked | null = null;
  todos: Json[] = [];
  shell: { readonly request: string; readonly command: string; readonly at: number } | null = null;
  readonly helpers = new Map<string, Json>();
  #seq = 0;
  #first: Waiting | null = null;
  /** The prompts whose results are owed when the run ends. */
  #owed: string[] = [];
  #reply: Json | null = null;
  #calls: { readonly id: string; readonly name: string; readonly args: Json }[] = [];
  #writing: ReturnType<typeof setTimeout> | null = null;
  #tries = 0;
  #lastAt = 0;
  #tellsHelpers = false;
  #events: SessionEventStream;
  /** The words of a turn that begins by itself. */
  #byItself: string | null = null;
  readonly #sent = new Map<string, Json>();
  /** The requests that wait for a message's answer, by the id it was sent with. */
  readonly #asking = new Map<string, string[]>();

  constructor(
    public file: ChatFile,
    readonly folder: string,
    /** The number of the next thing, and each Retry whose turn began. */
    readonly names: { next: number; readonly retried?: string[] },
    /** It takes no time to begin a turn. */
    readonly isQuick: boolean,
  ) {
    this.leaf = file.end;
    const branch = file.branch(this.leaf);
    const model = branch.findLast(({ type }) => type === "model_change")?.model;
    this.model = typeof model === "string" ? (model.split("/")[1] ?? MODELS[1]) : MODELS[1];
    const level = branch.findLast(({ type }) => type === "thinking_level_change");
    this.configured = String(level?.configured ?? level?.thinkingLevel ?? "medium");
    this.todos = branch.reduce<Json[]>((todos, { message }) => {
      const { phases } = (message as { details?: { phases?: Json[] } } | undefined)?.details ?? {};
      return phases ?? todos;
    }, []);
    this.#events = new SessionEventStream((event) => this.#say(event as Json));
  }

  get level(): string {
    return this.configured === "auto" ? "low" : this.configured;
  }

  get running(): boolean {
    return this.phase !== "rests" && !(this.phase === "summary" && this.#before === "rests");
  }

  /** The reply being written, once it has words: its name (`r12`), if it said more than its thoughts, and its time. */
  get writing(): { readonly name: string | null; readonly time: number } | null {
    const content = (this.#reply?.content ?? []) as Json[];
    if (content.every(({ text, thinking }) => (text ?? thinking ?? "") === "")) return null;
    const words = content.map(({ text }) => String(text ?? "")).find((text) => text !== "");
    return { name: words?.split(".")[0] ?? null, time: Number(this.#reply?.timestamp) };
  }

  /** The words the chat holds, sent or waiting: what a page may show of the person's. */
  /** The message whose turn it prepares. */
  get prepares(): string | null {
    return this.#first?.text ?? null;
  }

  get waits(): readonly string[] {
    return [...this.steering, ...this.followUp].map(({ text }) => text);
  }
  /** The messages it has and the chat does not show yet, with their pictures. */
  get unsaid(): readonly { readonly text: string; readonly images?: readonly Json[] }[] {
    return [...(this.#first === null ? [] : [this.#first]), ...this.steering, ...this.followUp];
  }

  get greeting(): Json {
    return {
      kind: "hello",
      protocol: 1,
      ompVersion: "19.9.1",
      methods: [...CHAT_HOST_METHODS],
      features: [...CHAT_HOST_FEATURES],
      session: { id: this.file.threadId, file: this.file.path, cwd: this.folder },
    };
  }

  hello(): void {
    this.#out(this.greeting);
    // A server that has just attached hears of all of them.
    if (this.helpers.size > 0)
      this.#helpersSay(
        [...this.helpers.values()]
          .filter(({ status }) => status !== "running")
          .map(({ id, status, lastUpdate }) => ({ id, status, at: lastUpdate })),
      );
  }

  dies(): void {
    this.alive = false;
    this.file.write();
    this.pipe = null;
  }

  #out(line: Json): void {
    if (this.alive) this.pipe?.takes(`${JSON.stringify(line)}\n`);
  }

  #say(event: Json): void {
    if (this.pipe === null || !this.alive) return;
    this.#seq += 1;
    this.#out({ kind: "event", seq: this.#seq, event });
  }

  /** omp's own events, through the chat host's stream. */
  #event(event: Json): void {
    // What it said before is in the file by now; what it says now comes there a moment after.
    this.file.write();
    this.#filesSoon();
    this.#events.forward(appEvent(event));
  }

  #filesSoon(): void {
    this.#writing ??= setTimeout(() => {
      this.#writing = null;
      this.file.write();
    }, WRITES_MS);
  }

  #add(fields: Json & { readonly type: string }): Entry {
    const entry = this.file.add(this.leaf, fields);
    this.leaf = entry.id;
    this.#filesSoon();
    return entry;
  }

  #said(message: Json, between?: () => void): void {
    this.#event({ type: "message_start", message });
    between?.();
    this.#event({ type: "message_end", message });
    this.#add({ type: "message", message });
  }

  #queue(): void {
    this.#event({ type: "queue_update", ...this.#queued });
  }

  get #queued(): Json {
    const texts = (list: readonly Waiting[]) => list.map(({ text }) => text);
    const pictures = (list: readonly Waiting[]) => list.map(({ images = [] }) => images);
    const hasSome = [...this.steering, ...this.followUp].some(({ images }) => images !== undefined);
    return {
      steering: texts(this.steering),
      followUp: texts(this.followUp),
      liveSteered: this.taken,
      ...(hasSome
        ? { images: { steering: pictures(this.steering), followUp: pictures(this.followUp) } }
        : {}),
    };
  }

  /** A message of the person's goes into the chat; out of the queue between its start and its end (`queued`). */
  #user({ text, images = [], at, request }: Waiting, queued = false): void {
    if (request !== null) this.#owed.push(request);
    const content = [{ type: "text", text: wordsOf(text) }, ...images];
    this.#said(
      { role: "user", content, attribution: "user", timestamp: at },
      queued ? () => this.#queue() : undefined,
    );
  }

  /** One step on; `chance` says which way, where there are several. */
  goesOn(chance: number): void {
    if (!this.alive) return;
    switch (this.phase) {
      case "rests":
      case "prepares":
      case "retries":
        return;
      case "summary":
        this.#summed(chance);
        return;
      case "between":
        this.#next(chance);
        return;
      case "writes":
        this.#writes(chance);
        return;
      case "tool":
        this.#works(chance);
        return;
    }
  }

  #begins(told?: () => void): void {
    if (!this.#goesOnWithTurn) this.began = Date.now();
    for (const message of this.runs.splice(0)) this.#add({ type: "message", message });
    this.phase = "between";
    this.#event({ type: "agent_start" });
    told?.();
    const first = this.#first;
    this.#first = null;
    if (first !== null) this.#user(first);
    else if (this.#byItself === null) {
      const from = this.steering.length > 0 ? "steering" : "followUp";
      const [next, ...others] = this[from];
      this[from] = others;
      if (next !== undefined) this.#user(next, true);
    }
    if (this.#byItself !== null) {
      const content = this.#byItself;
      this.#byItself = null;
      const message = {
        role: "custom",
        customType: "async-result",
        content,
        display: true,
        attribution: "agent",
        timestamp: this.#stamp(),
      };
      this.#event({ type: "message_start", message });
      this.#event({ type: "message_end", message });
      const { role: _, timestamp, ...fields } = message;
      this.#add({
        type: "custom_message",
        ...fields,
        timestamp: new Date(timestamp).toISOString(),
      });
    }
  }

  /** What was told to it meanwhile, a summary, or the next reply. */
  #next(chance: number): void {
    if (this.pausedAt !== null) return;
    if (this.steering.length > 0) {
      if (this.taken === 0 && chance < 0.3) {
        // Taken, and not in the chat yet.
        this.taken = this.steering.length;
        this.#queue();
        return;
      }
      this.taken = this.steering.length;
      for (const each of this.steering) {
        this.steering = this.steering.slice(1);
        this.taken -= 1;
        this.#user(each, true);
      }
      return;
    }
    if (chance > 0.95) {
      this.#before = "between";
      this.phase = "summary";
      this.#event({
        type: "auto_compaction_start",
        reason: "threshold",
        action: "context-full",
      });
      return;
    }
    this.#answers();
    this.phase = "writes";
    if (chance < 0.6) this.#more(chance < 0.2);
  }

  #answers(): void {
    this.names.next += 1;
    this.#reply = { ...REPLY, content: [], model: this.model, timestamp: this.#stamp() };
    this.#event({ type: "message_start", message: this.#reply });
  }

  /** A few more words of the reply. */
  #more(thinks: boolean): void {
    const reply = this.#reply as Json & { content: Json[] };
    const last = reply.content.at(-1);
    const kind = thinks && reply.content.length === 0 ? "thinking" : "text";
    let at = reply.content.length - 1;
    if (last === undefined || (last.type !== kind && kind === "text")) {
      at += 1;
      reply.content.push({ type: kind, [kind]: "" });
      this.#update({ type: `${kind}_start`, contentIndex: at });
    }
    const block = reply.content[at] as Json;
    const field = String(block.type);
    const words = String(block[field]);
    const count = words === "" ? 0 : words.split(" ").length;
    const delta = `${count === 0 ? "" : " "}${field === "text" ? "r" : "t"}${this.names.next}.${count}`;
    block[field] = words + delta;
    this.#update({ type: `${field}_delta`, contentIndex: at, delta });
  }

  #update(event: Json): void {
    const message = this.#reply;
    this.#event({
      type: "message_update",
      message,
      assistantMessageEvent: { ...event, partial: message },
    });
  }

  #writes(chance: number): void {
    const reply = this.#reply as Json & { content: Json[] };
    if (chance < 0.5 || reply.content.length === 0) {
      this.#more(chance < 0.15);
      return;
    }
    if (chance < 0.72) {
      this.#calls = [];
      for (let count = chance < 0.55 ? 2 : 1; count > 0; count -= 1) {
        this.names.next += 1;
        const id = `call-${this.names.next}`;
        const name = chance > 0.67 ? "todo" : "bash";
        const args = { command: `work ${this.names.next}` };
        this.#calls.push({ id, name, args });
        const at = reply.content.length;
        const toolCall = { type: "toolCall", id, name, arguments: args };
        reply.content.push(toolCall);
        this.#update({ type: "toolcall_start", contentIndex: at });
        this.#update({ type: "toolcall_end", contentIndex: at, toolCall });
      }
      this.#replied("toolUse");
      this.phase = "tool";
      for (const call of this.#calls)
        this.#event({
          type: "tool_execution_start",
          toolCallId: call.id,
          toolName: call.name,
          args: call.args,
        });
      return;
    }
    if (chance > 0.92) {
      if (chance > 0.97) {
        this.fails();
        return;
      }
      this.#replied("error", "503 overloaded");
      this.#tries += 1;
      if (this.#tries <= 2) {
        this.#event({
          type: "auto_retry_start",
          attempt: this.#tries,
          maxAttempts: 2,
          delayMs: TRIES_AGAIN_MS,
          errorMessage: "503 overloaded",
        });
        this.phase = "retries";
        const tries = this.#tries;
        setTimeout(() => {
          if (!this.alive || this.phase !== "retries" || this.#tries !== tries) return;
          this.#event({ type: "agent_pause", messages: [], yielded: false, awaiting: false });
          this.#event({ type: "agent_start" });
          this.phase = "between";
        }, TRIES_AGAIN_MS);
        return;
      }
      this.#event({
        type: "auto_retry_end",
        success: false,
        attempt: this.#tries,
        finalError: "503 overloaded",
      });
      this.#failed("503 overloaded");
      return;
    }
    this.#replied("stop");
    this.phase = "between";
    if (this.steering.length > 0 && this.pausedAt === null) {
      this.#next(1);
      return;
    }
    const next = this.followUp[0];
    if (next === undefined || this.pausedAt !== null) {
      this.#ends("completed");
      return;
    }
    this.followUp = this.followUp.slice(1);
    this.#user(next, true);
  }

  /** The provider refuses the request: omp does not try again by itself. */
  fails(): void {
    if (!this.alive || (this.phase !== "between" && this.phase !== "writes")) return;
    if (this.#reply === null) this.#answers();
    this.#replied("error", "400 refused");
    this.#failed("400 refused");
  }

  /**
   * The turn is over with a failure. omp does not leave there what waits: it takes the first of it at once, and goes on.
   * Was that the last one, its own result is told with those of the turn that failed, before it is in the chat.
   */
  #failed(error: string): void {
    if (this.steering.length + this.followUp.length === 0 || this.pausedAt !== null) {
      this.#ends("error", error);
      return;
    }
    this.#tries = 0;
    this.phase = "prepares";
    this.#event({ type: "agent_end", messages: [], isTerminal: false, yielded: true });
    setTimeout(() => {
      if (!this.alive || this.phase !== "prepares" || this.#first !== null) return;
      this.#begins(() => {
        const [last, ...others] = [...this.steering, ...this.followUp];
        if (last === undefined || others.length > 0) return;
        const results = [...this.#owed.splice(0), ...(last.request === null ? [] : [last.request])];
        const told = (waits: Waiting): Waiting => ({ ...waits, request: null });
        this.steering = this.steering.map(told);
        this.followUp = this.followUp.map(told);
        for (const requestId of results)
          this.#event({
            type: "prompt_result",
            requestId,
            agentInvoked: true,
            status: "error",
            error: { message: error, retryable: false },
            sessionSettled: false,
          });
      });
    }, GOES_ON_MS);
  }

  /** Whether the chat ends with a reply that failed or was stopped, which Retry has omp write again. */
  get failed(): boolean {
    const last = this.file
      .branch(this.leaf)
      .findLast(({ message }) => message !== undefined)?.message;
    return last?.role === "assistant" && /^(error|aborted)$/.test(String(last.stopReason));
  }

  #replied(stopReason: string, errorMessage?: string): void {
    const message = {
      ...(this.#reply as Json),
      stopReason,
      ...(errorMessage === undefined ? {} : { errorMessage }),
    };
    this.#reply = null;
    this.#event({ type: "message_end", message });
    this.#add({ type: "message", message });
    this.file.makes();
    if (this.#tries > 0 && stopReason !== "error" && stopReason !== "aborted") {
      this.#event({ type: "auto_retry_end", success: true, attempt: this.#tries });
      this.#tries = 0;
    }
  }

  #works(chance: number): void {
    const call = this.#calls[0];
    if (call === undefined) {
      this.phase = "between";
      return;
    }
    if (this.open !== null) return;
    if (chance < 0.35) {
      this.#event({
        type: "tool_execution_update",
        toolCallId: call.id,
        toolName: call.name,
        args: call.args,
        partialResult: { content: [{ type: "text", text: `so far ${Math.floor(chance * 1000)}` }] },
      });
      return;
    }
    this.#done(call, "done", false);
  }

  #done(call: { id: string; name: string; args: Json }, text: string, isError: boolean): void {
    this.#calls = this.#calls.filter(({ id }) => id !== call.id);
    let details: Json | undefined;
    if (call.name === "todo" && !isError) {
      this.todos = [
        { name: "Work", tasks: [{ content: String(call.args.command), status: "in_progress" }] },
      ];
      details = { phases: this.todos };
    }
    const result = {
      content: [{ type: "text", text }],
      ...(details === undefined ? {} : { details }),
    };
    this.#event({
      type: "tool_execution_end",
      toolCallId: call.id,
      toolName: call.name,
      result,
      isError,
    });
    this.#said({
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      ...result,
      isError,
      timestamp: this.#stamp(),
    });
    if (this.#calls.length === 0 && this.phase === "tool") this.phase = "between";
  }

  #ends(status: string, error?: string): void {
    this.phase = "rests";
    this.#tries = 0;
    this.#event({ type: "agent_end", messages: [], isTerminal: true, yielded: true });
    const owed = this.#owed;
    this.#owed = [];
    for (const requestId of owed)
      this.#event({
        type: "prompt_result",
        requestId,
        agentInvoked: true,
        status,
        ...(error === undefined ? {} : { error: { message: error, retryable: false } }),
        sessionSettled: true,
      });
    this.#event({ type: "session_settled" });
  }

  /** The time of a message. No two have the same. */
  #stamp(): number {
    this.#lastAt = Math.max(Date.now(), this.#lastAt + 1);
    return this.#lastAt;
  }

  /** Whether what begins is a reply that failed or was stopped, tried again within ten minutes: the same turn. */
  get #goesOnWithTurn(): boolean {
    if (!this.failed || this.#first !== null || this.#byItself !== null) return false;
    if (this.steering.length + this.followUp.length > 0) return false;
    const last = this.file.branch(this.leaf).findLast(({ message }) => message !== undefined);
    return Date.now() - Date.parse(String(last?.timestamp)) <= 10 * 60_000;
  }

  /** Since when a page may say that it works: from the turn's beginning, or, found under way, from one of its messages. */
  worksSince(at: number, late: number): boolean {
    if (at >= this.began - 1_000 && at <= this.began + 2_000 + late) return true;
    return this.file.entries.some(
      ({ message }) =>
        message?.role !== "assistant" && message?.timestamp === at && at > this.began - 1_000,
    );
  }

  #summary(start: boolean): void {
    this.#before = "rests";
    this.phase = "summary";
    this.began = Date.now();
    if (start)
      this.#event({ type: "auto_compaction_start", reason: "threshold", action: "context-full" });
  }

  #summed(chance: number): void {
    this.phase = this.#before;
    const failed = chance > 0.8;
    if (!failed) {
      this.names.next += 1;
      this.#add({
        type: "compaction",
        summary: `what was said, ${this.names.next}`,
        firstKeptEntryId: this.leaf,
        tokensBefore: 1_000,
      });
    }
    this.#event({
      type: "auto_compaction_end",
      action: "context-full",
      result: failed ? undefined : { summary: "what was said", tokensBefore: 1_000 },
      aborted: false,
      willRetry: false,
      ...(failed ? { errorMessage: "no room" } : {}),
    });
    if (this.phase === "rests") this.#summaryOver();
  }

  /** The chat has a name: from omp itself, or from the person. */
  isNamed(title: string, source: "auto" | "user"): boolean {
    if (!this.alive || !this.file.named(title, source)) return false;
    this.#add({ type: "title_change", title, source });
    this.file.write();
    this.#say({ type: "session_info_update", sessionId: this.file.threadId, title });
    return true;
  }

  /** Another program holds the chat's file: it goes on in a new one, as another chat. */
  movesTo(file: ChatFile): void {
    this.file.write();
    file.continues(this.file);
    this.file = file;
    const message = "The chat goes on in a file of its own.";
    this.#say({ type: "notice", level: "warning", source: "session-persistence", message });
  }

  /** What was sent while he waited for a summary is taken once that is over. */
  #afterSummary: (() => void)[] = [];

  get waitsForSummary(): boolean {
    return this.#afterSummary.length > 0;
  }

  #summaryOver(): void {
    this.#event({ type: "session_settled" });
    for (const goes of this.#afterSummary.splice(0)) goes();
  }

  /** A background job ended: a turn begins by itself. */
  wakes(): void {
    if (!this.alive || this.phase !== "rests" || this.pausedAt !== null) return;
    this.names.next += 1;
    this.#byItself = `job ${this.names.next} is done`;
    this.phase = "prepares";
    this.#begins();
  }

  /** The chat asks the person. */
  asks(): void {
    if (!this.alive || this.open !== null || this.pipe === null) return;
    this.names.next += 1;
    this.open = {
      id: `ask-${this.names.next}`,
      params: { title: `May I, ${this.names.next}?`, message: "Yes or no" },
    };
    this.#ask(this.open);
  }

  #ask({ id, params }: Asked): void {
    this.#out({ kind: "request", id, method: "ui.confirm", params });
  }

  helper(chance: number): void {
    if (!this.alive) return;
    const running = [...this.helpers.values()].filter(({ status }) => status === "running");
    const first = running[0];
    if (first === undefined || (chance < 0.4 && running.length < 3)) {
      this.names.next += 1;
      const id = `Helper${this.names.next}`;
      const helper = {
        id,
        index: 0,
        agent: "task",
        agentSource: "bundled",
        status: "running",
        lastUpdate: Date.now(),
      };
      this.helpers.set(id, helper);
      this.#helperSays({
        type: "subagent_lifecycle",
        payload: { id, index: 0, agent: "task", agentSource: "bundled", status: "started" },
      });
      this.#helpersSay([]);
      return;
    }
    const status = chance > 0.8 ? "failed" : "completed";
    this.helpers.set(String(first.id), { ...first, status, lastUpdate: Date.now() });
    this.#helperSays({
      type: "subagent_lifecycle",
      payload: { id: first.id, index: 0, agent: "task", agentSource: "bundled", status },
    });
    this.#helpersSay([{ id: first.id, at: Date.now(), status }]);
  }

  /** The server is told who works now, whatever the pages follow. */
  #helpersSay(ended: readonly Json[]): void {
    const working = [...this.helpers.values()]
      .filter(({ status }) => status === "running")
      .map(({ id }) => id);
    this.#say({ type: "helpers", working, ended });
  }

  #helperSays(event: Json): void {
    if (this.#tellsHelpers) this.#event(event);
  }

  /** Runs that ended while it wrote: omp files them with the next message. */
  runs: Json[] = [];

  shellEnds(): void {
    if (this.shell === null || !this.alive) return;
    const { request, command } = this.shell;
    this.shell = null;
    const run = { output: `out of ${command}`, exitCode: 0, cancelled: false, truncated: false };
    const message = { role: "bashExecution", command, ...run, timestamp: Date.now() };
    if (this.running) this.runs.push(message);
    else this.#add({ type: "message", message });
    this.#answer(request, { ...run, totalLines: 1, totalBytes: 1, outputLines: 1, outputBytes: 1 });
  }

  /** The person stops it, or a summary he asked for does. */
  #stops(status: string): void {
    if (this.phase === "summary" && this.#before === "rests") {
      this.phase = "rests";
      this.#event({
        type: "auto_compaction_end",
        action: "context-full",
        result: undefined,
        aborted: true,
        willRetry: false,
      });
      this.#summaryOver();
      return;
    }
    if (!this.running) return;
    if (this.phase === "summary")
      this.#event({
        type: "auto_compaction_end",
        action: "context-full",
        result: undefined,
        aborted: true,
        willRetry: false,
      });
    if (this.phase === "prepares") {
      const first = this.#first;
      this.#first = null;
      this.#byItself = null;
      this.phase = "rests";
      for (const requestId of [first?.request ?? null, ...this.#owed.splice(0)])
        if (requestId !== null)
          this.#event({
            type: "prompt_result",
            requestId,
            agentInvoked: true,
            status: "aborted",
            sessionSettled: true,
          });
      this.#event({ type: "session_settled" });
      return;
    }
    const writes = this.#reply !== null;
    if (writes) this.#replied("aborted");
    if (this.open !== null) this.#withdraw();
    for (const call of [...this.#calls]) this.#done(call, "stopped", true);
    if (this.phase === "retries")
      this.#event({
        type: "auto_retry_end",
        success: false,
        attempt: this.#tries,
        finalError: "stopped",
      });
    else if (this.#reply === null && writes === false) this.#answers();
    if (this.#reply !== null) this.#replied("aborted");
    this.#ends(status);
  }

  #withdraw(): void {
    const open = this.open;
    this.open = null;
    if (open !== null) this.#event({ type: "ui_cancel", requestId: open.id });
  }

  #answer(id: string, result: unknown): void {
    this.#out({ kind: "response", id, ok: true, result });
  }

  #refuse(id: string, message: string, code = "failed"): void {
    this.#out({ kind: "response", id, ok: false, error: { code, message } });
  }

  get state(): Json {
    return {
      model: modelOf(this.model),
      thinkingLevel: this.level,
      isStreaming: this.running,
      isCompacting: this.phase === "summary",
      steeringMode: "all",
      followUpMode: "one-at-a-time",
      interruptMode: "immediate",
      sessionId: this.file.threadId,
      sessionFile: this.file.path,
      autoCompactionEnabled: true,
      messageCount: this.file.branch(this.leaf).filter(({ type }) => type === "message").length,
      queuedMessageCount: this.steering.length + this.followUp.length,
      hasPendingAsyncWork: false,
      isSettled: this.phase === "rests",
      queuedMessages: this.#queued,
      todoPhases: this.todos,
      fastModeEnabled: false,
      fastModeActive: false,
      tokensPerSecond: null,
      slowModeSupported: false,
      slowModeEnabled: false,
      goal: null,
      ...(this.pausedAt === null ? {} : { pausedAt: this.pausedAt }),
      leafId: this.leaf,
      leafAtEnd: this.leaf === this.file.end,
    };
  }

  hears(line: string): void {
    if (!this.alive) return;
    const said = JSON.parse(line) as Json;
    if (said.kind === "response") {
      if (this.open?.id === said.id) this.open = null;
      return;
    }
    const id = String(said.id);
    const params = (said.params ?? {}) as Json;
    const sendId = typeof params.sendId === "string" ? params.sendId : null;
    const known = sendId === null ? undefined : this.#sent.get(sendId);
    if (known !== undefined) {
      this.#answer(id, known);
      return;
    }
    // Nor is one that is still on its way taken twice (`chat-program/send-once.ts`).
    const asking = sendId === null ? undefined : this.#asking.get(sendId);
    if (asking !== undefined) {
      asking.push(id);
      return;
    }
    const ids = [id];
    if (sendId !== null && ONCE.has(String(said.method))) this.#asking.set(sendId, ids);
    /** What asked again gets the first one's answer. */
    const once = (result: Json): void => {
      if (sendId !== null) {
        this.#sent.set(sendId, result);
        this.#asking.delete(sendId);
      }
      for (const each of ids) this.#answer(each, result);
    };
    switch (said.method) {
      case "prompt":
        this.#prompt(id, params, once);
        return;
      case "steer":
      case "follow_up":
        this.#prompt(
          id,
          { ...params, streamingBehavior: said.method === "steer" ? "steer" : "followUp" },
          once,
        );
        return;
      case "set_session_name":
        this.isNamed(String(params.name), "user");
        this.#answer(id, {});
        return;
      case "get_state":
        this.#answer(id, this.state);
        return;
      case "set_event_options":
        this.#events.setOptions(params as never);
        this.#answer(id, {});
        return;
      case "live_events":
        this.#answer(id, { events: this.#events.live() });
        return;
      case "replay_live":
        if (this.running) this.#say({ type: "agent_start" });
        if (this.pausedAt !== null) this.#say({ type: "pause_changed", pausedAt: this.pausedAt });
        for (const event of this.#events.live()) this.#say(event as Json);
        if (this.open !== null) this.#ask(this.open);
        this.#answer(id, {});
        return;
      case "abort_and_restore_queue": {
        const back = {
          steering: this.steering.map(givenBack),
          followUp: this.followUp.map(givenBack),
        };
        const had = this.waits.length > 0;
        this.steering = [];
        this.followUp = [];
        this.taken = 0;
        if (had) this.#queue();
        this.#stops("aborted");
        once(back);
        return;
      }
      case "abort":
        this.#stops("aborted");
        this.#answer(id, {});
        return;
      case "remove_queued_message": {
        const list = params.queue === "steering" ? this.steering : this.followUp;
        const from = params.queue === "steering" ? this.taken : 0;
        const at = list.findIndex(({ text }, index) => index >= from && text === params.message);
        const found = list[at];
        if (found === undefined) {
          once({ removed: false });
          return;
        }
        list.splice(at, 1);
        this.#queue();
        once({ removed: true, ...givenBack(found) });
        return;
      }
      case "pause":
      case "resume":
        this.#pause(said.method === "pause");
        this.#answer(id, { pausedAt: this.pausedAt });
        return;
      case "set_model": {
        if (params.modelId === MODELS[2] && params.provider !== PROVIDER) {
          this.#refuse(id, "No such model");
          return;
        }
        if (!MODELS.includes(params.modelId as never)) {
          this.#refuse(id, "No such model");
          return;
        }
        this.#picks(String(params.modelId));
        this.#answer(id, modelOf(this.model));
        return;
      }
      case "set_thinking_level":
        this.#thinks(String(params.level));
        this.#answer(id, {});
        return;
      case "use_role_model": {
        const role = ROLES.find((each) => each.role === params.role);
        if (role === undefined) {
          this.#refuse(id, "No such role");
          return;
        }
        this.#picks(role.modelId, role.role);
        if (role.thinkingLevel !== null) this.#thinks(role.thinkingLevel);
        this.#answer(id, this.#role(role));
        return;
      }
      case "get_role_models":
        this.#answer(id, {
          order: ROLES.map(({ role }) => role),
          roles: ROLES.map((role) => this.#role(role)),
          current: ROLES.find(({ modelId }) => modelId === this.model)?.role ?? null,
        });
        return;
      case "navigate_tree":
        this.#back(id, params);
        return;
      case "local_folder":
        this.#answer(id, { folder: `${this.folder}/local-${this.file.threadId}` });
        return;
      case "btw": {
        this.names.next += 1;
        const record = {
          id: `btw-${this.names.next}`,
          question: params.question,
          answer: "",
          status: "running",
          createdAt: Date.now(),
        };
        this.asked.push(String(params.question));
        this.#answer(id, { record });
        return;
      }
      case "bash":
      case "python":
        // One after the other.
        this.shellEnds();
        this.shell = {
          request: id,
          command: String(params.command ?? params.code),
          at: Date.now(),
        };
        return;
      case "abort_bash":
        this.shellEnds();
        this.#answer(id, {});
        return;
      case "get_subagents":
        this.#answer(id, { subagents: [...this.helpers.values()] });
        return;
      case "compact":
        this.#answer(id, {});
        this.#compact();
        return;
      case "get_jobs":
        this.#answer(id, { jobs: [] });
        return;
      case "set_subagent_subscription":
        this.#tellsHelpers = params.level !== "none";
        this.#answer(id, params);
        return;
      case "get_plan_mode":
        this.#answer(id, { enabled: false });
        return;
      case "goal":
        this.#answer(id, { goal: null, state: null });
        return;
      case "get_available_commands":
        this.#answer(id, { commands: [] });
        return;
      case "extension_completions":
        this.#answer(id, { items: [] });
        return;
      default:
        this.other.add(String(said.method));
        this.#answer(id, {});
    }
  }

  /** The side questions it was asked. */
  readonly asked: string[] = [];
  /** How many of the next messages it refuses. */
  refuses = 0;

  /** The requests it only nodded to. */
  readonly other = new Set<string>();

  #role(role: (typeof ROLES)[number]): Json {
    return { ...role, provider: PROVIDER, name: role.modelId.toUpperCase() };
  }

  #picks(modelId: string, role?: string): void {
    this.model = modelId;
    this.#add({
      type: "model_change",
      model: `${PROVIDER}/${modelId}`,
      ...(role === undefined ? {} : { role }),
    });
    this.#event({ type: "model_changed" });
  }

  #thinks(level: string): void {
    if (level === this.configured) return;
    this.configured = level;
    this.#add({ type: "thinking_level_change", thinkingLevel: this.level, configured: level });
    this.#event({ type: "thinking_level_changed", thinkingLevel: this.level, configured: level });
  }

  #compact(): void {
    if (this.phase === "summary") return;
    this.#stops("aborted");
    // Gone back to before the first message: omp has nothing to sum up, and says so.
    if (this.leaf === null) return;
    this.#summary(true);
  }

  #pause(on: boolean): void {
    if (on === (this.pausedAt !== null)) return;
    this.pausedAt = on ? Date.now() : null;
    this.#event({ type: "pause_changed", pausedAt: this.pausedAt });
    // What was said while it was paused at rest goes in now.
    if (!on && this.phase === "rests") this.#takesUp();
  }

  /** The first of what waited in a paused chat begins a turn: it stands in the queue until the chat shows it. */
  #takesUp(): void {
    if (this.steering.length + this.followUp.length === 0) return;
    // omp is given each as the chat goes on, and dates it then.
    const now = (waits: Waiting): Waiting => ({ ...waits, at: this.#stamp() });
    this.steering = this.steering.map(now);
    this.followUp = this.followUp.map(now);
    this.phase = "prepares";
    this.#begins();
  }

  #prompt(id: string, params: Json, answer: (result: Json) => void): void {
    const text = String(params.text);
    if (text === "/compact") {
      answer({ resultFollows: false });
      this.#compact();
      return;
    }
    if (this.phase === "summary" && !this.running) {
      this.#afterSummary.push(() => this.#prompt(id, params, answer));
      return;
    }
    if (text.startsWith("/retry")) {
      this.#again(id, text, answer);
      return;
    }
    if (this.refuses > 0) {
      this.refuses -= 1;
      const ids = this.#asking.get(String(params.sendId)) ?? [id];
      this.#asking.delete(String(params.sendId));
      for (const each of ids) this.#refuse(each, "This message is refused.");
      return;
    }
    const behavior = params.streamingBehavior;
    const images = params.images as readonly Json[] | undefined;
    // No two of a millisecond: a message is known by its time.
    const message: Waiting = {
      text,
      ...(images === undefined || images.length === 0 ? {} : { images }),
      at: this.#stamp(),
      request: id,
    };
    if (!this.file.isLate) this.file.makes();
    if (this.phase === "rests" && this.pausedAt === null) {
      this.phase = "prepares";
      this.#first = message;
      answer({ resultFollows: true });
      if (this.isQuick) {
        this.#begins();
        return;
      }
      setTimeout(() => {
        if (this.alive && this.phase === "prepares" && this.#first === message) this.#begins();
      }, PREPARES_MS);
      return;
    }
    if (behavior === undefined && (this.pausedAt === null || this.running)) {
      // All that wait for its answer hear it: the next server may have asked for it again.
      const ids = this.#asking.get(String(params.sendId)) ?? [id];
      this.#asking.delete(String(params.sendId));
      for (const each of ids) this.#refuse(each, "Agent is already processing.", "agent_busy");
      return;
    }
    const waits = { ...message, text: wordsOf(text) };
    (behavior === "followUp" ? this.followUp : this.steering).push(waits);
    this.#queue();
    answer({ resultFollows: true });
  }

  /** Retry: omp begins the turn once more by itself, a quick one before it answers. */
  #again(id: string, text: string, answer: (result: Json) => void): void {
    if (this.phase !== "rests" || this.pausedAt !== null || !this.failed) {
      answer({ resultFollows: false });
      return;
    }
    this.#owed.push(id);
    this.phase = "prepares";
    if (this.isQuick) {
      this.names.retried?.push(text);
      this.#begins();
      answer({ resultFollows: true });
      return;
    }
    answer({ resultFollows: true });
    setTimeout(() => {
      if (!this.alive || this.phase !== "prepares" || !this.#owed.includes(id)) return;
      this.names.retried?.push(text);
      this.#begins();
    }, PREPARES_MS);
  }

  #back(id: string, { entryId }: Json): void {
    if (this.phase !== "rests") {
      this.#refuse(id, "The chat is busy.", "session_busy");
      return;
    }
    const entry = this.file.entries.find((each) => each.id === entryId);
    if (entry === undefined) {
      this.#refuse(id, "No such entry");
      return;
    }
    const isUser = entry.message?.role === "user";
    const pictures = ((entry.message?.content ?? []) as Json[]).filter(
      ({ type }) => type === "image",
    );
    this.leaf = isUser ? entry.parentId : entry.id;
    this.#event({ type: "leaf_changed", leafId: this.leaf, atEnd: this.leaf === this.file.end });
    this.#answer(id, {
      cancelled: false,
      leafId: this.leaf,
      ...(isUser ? { editorText: textOf(entry.message?.content) } : {}),
      ...(isUser && pictures.length > 0 ? { editorImages: pictures } : {}),
    });
  }
}
