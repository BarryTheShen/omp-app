/**
 * The frame of a chat's program: it reads the server's requests, answers each with exactly one response, and numbers the
 * chat's events, all in order through one writer. What a request does is the program's own (`ChatMethods`).
 *
 * - A message (`prompt`, `steer`, `follow_up`) is answered outside the order of the other requests, so an abort or a state
 *   read overtakes one that is still being taken. The program takes them one after another, in the order they were read
 *   (`inOrder`), and an abort read later leaves behind those that have not begun (`isCurrent`).
 * - The methods the program names (`outsideTheOrder`) are answered as soon as they finish; the others one at a time, in
 *   the order they were read.
 */
import {
  CHAT_HOST_METHODS,
  CHAT_HOST_PROTOCOL_VERSION,
  type ChatEvent,
  type ChatHostHello,
  type ChatHostMethod,
  type ChatHostMethodMap,
  isChatHostMethod,
  type PromptAnswer,
  parseChatHostParams,
  parseServerLine,
} from "@omp-app/contracts/chat-host";
import { InputGate } from "./input";
import { HostMethodError } from "./method-error";
import type { LineWriter } from "./output";
import { HostRequests } from "./requests";
import { type HostAnswer, SendOnce, sendIdOf } from "./send-once";

/** The program's link to the server. */
export interface ChatLink {
  /** The server's lines, in order; the chat ends when they end. */
  readonly lines: AsyncIterable<string>;
  readonly writer: LineWriter;
  /** Diagnostics for the server's stderr tail. */
  readonly log: (message: string) => void;
  /** Ends the server's lines. */
  readonly stopInput: () => void;
  /**
   * Tells each time another server attaches to the running chat (D2, a program on a socket). Returns the function that
   * stops telling.
   */
  readonly onServerAttached?: (listener: () => void) => () => void;
  /** Whether a server is there now; left out: for as long as the link is open. */
  readonly attached?: () => boolean;
}

/** A request, as its method gets it beside the parameters. */
export interface Call {
  /** By which a prompt's result names its prompt. */
  readonly id: string;
  /** Its number among what was read (`isCurrent`, `sessionChanged`). */
  readonly sequence: number;
}

/**
 * A message to a chat at rest is answered before its turn is told, as omp does it: the server and the apps take a turn
 * told before for another one, which the message waits for.
 */
export interface PromptCall extends Call {
  /** Answers now; what the method returns is told to nobody then. */
  readonly answer: (answer: PromptAnswer) => void;
}

/** What a program answers. The server hears exactly these in the hello; any other method gets `unknown_method`. */
export type ChatMethods = {
  readonly [Method in ChatHostMethod]?: (
    params: ChatHostMethodMap[Method]["params"],
    call: Method extends "prompt" ? PromptCall : Call,
  ) => Promise<ChatHostMethodMap[Method]["result"]>;
};

/** What a person says to the chat. The same one sent again is taken once (`sendId`). */
const MESSAGES: ReadonlySet<ChatHostMethod> = new Set(["prompt", "steer", "follow_up"]);
/** The requests that leave behind the messages read before them. */
const ABORTS: ReadonlySet<ChatHostMethod> = new Set(["abort", "abort_and_restore_queue"]);
/** The requests whose answer holds what they took out of the queue, which is nowhere else: each is done once, too. */
const TAKE_OUT: ReadonlySet<ChatHostMethod> = new Set([
  "abort_and_restore_queue",
  "remove_queued_message",
]);
/** How often a program asked to hand its chat back checks that the turn it runs has finished. */
const HAND_BACK_CHECK_MS = 500;

export class ChatFrame {
  /** What the program asks the server: its dialogs, the app's own tools. */
  readonly requests: HostRequests;
  readonly #link: ChatLink;
  readonly #hidden: <Told>(told: Told) => Told;
  readonly #sends: SendOnce;
  readonly #gate = new InputGate();
  /** Answers outside the order, and work put in the messages' own: drained before the chat ends. */
  readonly #running = new Set<Promise<unknown>>();
  #methods: ChatMethods = {};
  #detach: (() => void) | undefined;
  #seq = 0;
  #stopped = false;

  /**
   * `hidden`: takes out of an event what is not to be told, the saved secrets' values (`secrets.ts`). Not out of the other
   * lines, which name files and chats: a name with a secret's value in it would be another's.
   */
  constructor(link: ChatLink, hidden: <Told>(told: Told) => Told = (told) => told) {
    this.#link = link;
    this.#hidden = hidden;
    this.requests = new HostRequests((message) => this.#write(message), link.attached);
    this.#sends = new SendOnce((id, answer) => this.#respond(id, answer));
  }

  /** Sends one of the chat's events. */
  readonly emit = (event: ChatEvent): void => {
    if (this.#write({ kind: "event", seq: this.#seq + 1, event: this.#hidden(event) }))
      this.#seq += 1;
    if (event.type === "prompt_result") this.#sends.over(event.requestId);
  };

  /**
   * Says to the server what this chat is and what it answers, and again to each server that attaches later: that one must
   * learn the chat's id and file as they are then. What is live it asks for when its chat is opened (`replay_live`): until
   * then it reads nothing, so what is sent before would reach nobody.
   */
  introduce(
    methods: ChatMethods,
    about: () => Omit<ChatHostHello, "kind" | "protocol" | "methods" | "pid">,
  ): void {
    this.#methods = methods;
    const names = CHAT_HOST_METHODS.filter((method) => methods[method] !== undefined);
    const hello = (): void => {
      const said: ChatHostHello = {
        kind: "hello",
        protocol: CHAT_HOST_PROTOCOL_VERSION,
        methods: names,
        pid: process.pid,
        ...about(),
      };
      this.#write(said);
    };
    hello();
    this.#detach = this.#link.onServerAttached?.(hello);
  }

  /**
   * Does `work` in the order of the messages: it begins once what was put there before it has been taken. The chat does
   * not end before it is done.
   */
  inOrder<T>(work: () => Promise<T>): Promise<T> {
    return this.#track(this.#gate.enqueue(work));
  }

  /** Work that goes on beside the requests: the chat is not handed back before it is over, nor does it end. */
  during<T>(work: Promise<T>): Promise<T> {
    return this.#track(work);
  }

  /** Whether something that may take long is still being answered: a command, a summary, a sign-in, a side question. */
  get answering(): boolean {
    return this.#running.size > 0;
  }

  /** Whether a message read as `sequence` still counts: no abort and no other session since, and the chat goes on. */
  isCurrent(sequence: number): boolean {
    return !this.#stopped && this.#gate.isCurrent(sequence);
  }

  /** The request read as `sequence` made another session: what was read before it does not reach that one. */
  sessionChanged(sequence: number): void {
    this.#gate.commitSessionChange(sequence);
  }

  /** Ends the chat from within: nothing read from now on is answered. */
  stop(): void {
    this.#stopped = true;
    this.#link.stopInput();
  }

  /**
   * `hand_back`: the answer goes first. A turn that runs is finished first, as when the program hands back on its own
   * (`handback.ts`); then the link closes and the chat ends as when the server's lines end.
   */
  handBack(settled: () => boolean): ChatHostMethodMap["hand_back"]["result"] {
    setImmediate(() => {
      void (async () => {
        while (!settled()) await Bun.sleep(HAND_BACK_CHECK_MS);
        await this.#link.writer.flush().catch(() => undefined);
        this.#link.stopInput();
      })();
    });
    return { handedBack: true };
  }

  /**
   * Answers the server until its lines end or the chat is stopped. Then nobody is left to answer: the program's waiting
   * requests fail instead of holding it, `close` ends what it holds, and what still runs is waited for. `close` is given
   * the end of the requests answered one at a time.
   */
  async serve({
    outsideTheOrder,
    close,
  }: {
    readonly outsideTheOrder: ReadonlySet<ChatHostMethod>;
    readonly close: (answered: Promise<void>) => Promise<void>;
  }): Promise<void> {
    const { lines, log } = this.#link;
    let answered: Promise<void> = Promise.resolve();
    for await (const line of lines) {
      if (this.#stopped) break;
      if (line.trim() === "") continue;
      const parsed = parseServerLine(line);
      if (!parsed.ok) {
        log(`chat host: skipped a line from the server: ${parsed.error.message}`);
        continue;
      }
      if (parsed.value.kind === "response") {
        if (!this.requests.settle(parsed.value))
          log(`chat host: an answer to no waiting dialog: ${parsed.value.id}`);
        continue;
      }
      const { id, method } = parsed.value;
      const answer = isChatHostMethod(method) ? this.#methods[method] : undefined;
      if (!isChatHostMethod(method) || answer === undefined) {
        this.#refuse(id, new HostMethodError("unknown_method", `Unknown method: ${method}`));
        continue;
      }
      const sendId = sendIdOf(parsed.value.params);
      // Numbered as read: an abort leaves behind the messages read before it, and so does a session change once made. A
      // Stop asked again ended what there was at its first time: what was sent since stays.
      const aborts = ABORTS.has(method) && !this.#sends.isRepeat(sendId);
      const sequence = this.#gate.accept(aborts ? "abort" : "input");
      const params = parseChatHostParams(method, parsed.value.params);
      if (!params.ok) {
        this.#refuse(id, new HostMethodError("invalid_params", params.error.message));
        continue;
      }
      // The table is typed per method; the request's method and its checked params belong together.
      const run = answer as (params: unknown, call: PromptCall) => Promise<unknown>;
      const respond = (): Promise<void> =>
        this.#answer(id, (now) => run(params.value, { id, sequence, answer: now }));
      const once = (): Promise<void> => this.#sends.take(id, sendId, respond);
      if (MESSAGES.has(method)) this.#track(once());
      else if (outsideTheOrder.has(method)) this.#track(respond());
      else answered = answered.then(TAKE_OUT.has(method) ? once : respond);
    }
    this.#detach?.();
    this.requests.closeAll("The app closed the chat");
    await close(answered);
    await answered;
    while (this.#running.size > 0) await Promise.allSettled([...this.#running]);
  }

  async #answer(
    id: string,
    run: (now: (result: unknown) => void) => Promise<unknown>,
  ): Promise<void> {
    let isAnswered = false;
    const answer = (result: unknown): void => {
      if (isAnswered) return;
      isAnswered = true;
      this.#settle(id, { ok: true, result });
    };
    try {
      answer(await run(answer));
    } catch (error) {
      if (isAnswered) this.#link.log(`chat host: failed after its answer: ${String(error)}`);
      else this.#refuse(id, error);
    }
  }

  #refuse(id: string, error: unknown): void {
    this.#settle(id, {
      ok: false,
      error: {
        code: error instanceof HostMethodError ? error.code : "failed",
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }

  /** The one answer to a request; the same message sent again gets it too. */
  #settle(id: string, answer: HostAnswer): void {
    this.#respond(id, answer);
    this.#sends.answered(id, answer);
  }

  #respond(id: string, answer: HostAnswer): void {
    this.#write({ kind: "response", id, ...answer });
  }

  #track<T>(task: Promise<T>): Promise<T> {
    const done = (): void => void this.#running.delete(task);
    this.#running.add(task);
    task.then(done, done);
    return task;
  }

  /** Writes one line; false when the message is none that JSON can hold. */
  #write(message: object): boolean {
    let text: string;
    try {
      text = JSON.stringify(message);
    } catch (error) {
      this.#link.log(`chat host: a message could not be written: ${String(error)}`);
      return false;
    }
    this.#link.writer.write(text);
    return true;
  }
}
