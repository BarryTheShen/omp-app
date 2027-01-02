/**
 * The server's side of the chat host protocol (SDK plan H5.1): requests to one chat host and its events, over the host's
 * stdin and stdout. It works on any line duplex; `OmpProcess` (`process/omp-process.ts`) is one.
 *
 * - `hello` resolves with the host's first line, and rejects if the host ends before sending it.
 * - `request` resolves with the method's result, or rejects with `ChatHostRequestError` (the host's code and message,
 *   or `closed` when the host ended first). Requests may be answered out of order; each answer carries its id.
 * - Events reach `onEvent` listeners in the order the host wrote them, and after the answers it wrote before them.
 * - The host's own requests (its dialogs, SDK plan H5.2d) go to the `onRequest` handler, whose result or error is sent
 *   back as the response. Without a handler, or for a method the host does not have, the answer is `unknown_method`.
 */
import { asSentence } from "@omp-app/contracts";
import {
  type ChatEvent,
  type ChatHostErrorCode,
  type ChatHostHello,
  type ChatHostMethod,
  type ChatHostMethodMap,
  type ChatHostRequest,
  type HostRequest,
  isChatHostHostMethod,
  parseHostLine,
} from "@omp-app/contracts/chat-host";

/** Answers one of the host's requests; the host checks the answer against the method's own. */
export type HostRequestHandler = (request: HostRequest) => Promise<unknown>;

/** A transport of lines: the host's stdin to write, its stdout to read. */
export interface LineDuplex {
  /** Writes one line, including its newline. */
  writeLine(line: string): void | PromiseLike<void>;
  onChunk(listener: (chunk: Uint8Array) => void): () => void;
  onClose(listener: (cause?: unknown) => void): () => void;
}

export class ChatHostRequestError extends Error {
  readonly code: ChatHostErrorCode | "closed";
  constructor(code: ChatHostErrorCode | "closed", message: string) {
    super(message);
    this.name = "ChatHostRequestError";
    this.code = code;
  }
}

export type ChatEventListener = (event: ChatEvent, seq: number) => void;

/** Pictures make lines long; one without an end, which an agent's host may send, was held whole. */
const LONGEST_LINE = 128 * 1024 * 1024;

interface Pending {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: ChatHostRequestError) => void;
}

export class ChatHostClient {
  readonly hello: Promise<ChatHostHello>;
  readonly #duplex: LineDuplex;
  readonly #pending = new Map<string, Pending>();
  readonly #listeners = new Set<ChatEventListener>();
  readonly #onInvalidLine: (reason: string) => void;
  readonly #helloSettled: {
    resolve: (hello: ChatHostHello) => void;
    reject: (error: Error) => void;
  };
  readonly #unsubscribe: (() => void)[];
  readonly #decoder = new TextDecoder();
  /** The pieces of a line whose end has not come yet. */
  #parts: string[] = [];
  /** Lines that came and are not handled yet, and whether an answer before them is still on its way (`#goOn`). */
  readonly #lines: { readonly line: string; readonly at: number }[] = [];
  #answering = false;
  #cameAt = Date.now();
  /** The host ended: nothing comes after these lines. */
  #over = false;
  readonly #ids: string;
  /** The line that comes: how long its parts are together, and whether it was let go as too long. */
  #length = 0;
  #tooLong = false;
  readonly #longestLine: number;
  #nextId = 0;
  #closed: ChatHostRequestError | undefined;
  #requestHandler: HostRequestHandler | undefined;

  constructor(
    duplex: LineDuplex,
    options: {
      readonly onInvalidLine?: (reason: string) => void;
      /**
       * What this server's request ids begin with. A host outlives its server and answers whoever is connected by the id alone:
       * counted from 1 by each, a late answer to the server before could be taken for one of this server's.
       */
      readonly ids?: string;
      /** The most characters of one line; a longer one is let go. */
      readonly longestLine?: number;
    } = {},
  ) {
    this.#duplex = duplex;
    this.#longestLine = options.longestLine ?? LONGEST_LINE;
    this.#ids = options.ids ?? "";
    this.#onInvalidLine = options.onInvalidLine ?? (() => undefined);
    const hello = Promise.withResolvers<ChatHostHello>();
    this.hello = hello.promise;
    // A host that never says hello rejects it; a caller that never asks must not see an unhandled rejection.
    this.hello.catch(() => undefined);
    this.#helloSettled = hello;
    this.#unsubscribe = [
      duplex.onChunk((chunk) => this.#read(chunk)),
      duplex.onClose(() => {
        this.#over = true;
        if (!this.#answering) this.#goOn();
      }),
    ];
  }

  request<M extends ChatHostMethod>(
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): Promise<ChatHostMethodMap[M]["result"]> {
    return this.send(method, params).answer;
  }

  /** Sends a request and gives its id with the answer: the `prompt_result` that follows a `prompt` carries that id. */
  send<M extends ChatHostMethod>(
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): { readonly id: string; readonly answer: Promise<ChatHostMethodMap[M]["result"]> } {
    const id = `${this.#ids}${++this.#nextId}`;
    if (this.#closed) return { id, answer: Promise.reject(this.#closed) };
    const answer = Promise.withResolvers<ChatHostMethodMap[M]["result"]>();
    this.#pending.set(id, {
      resolve: (result) => answer.resolve(result as ChatHostMethodMap[M]["result"]),
      reject: answer.reject,
    });
    Promise.resolve(
      this.#duplex.writeLine(`${JSON.stringify({ kind: "request", id, method, params })}\n`),
    ).catch((error: unknown) => {
      this.#settle(id, () =>
        answer.reject(
          new ChatHostRequestError(
            "closed",
            `Could not send the request. ${asSentence(error instanceof Error ? error.message : String(error))}`,
          ),
        ),
      );
    });
    return { id, answer: answer.promise };
  }

  onEvent(listener: ChatEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** When the line that was handled last came (epoch ms): what the host said after it is still to be heard. */
  get cameAt(): number {
    return this.#cameAt;
  }

  /** Sets the one handler that answers the host's requests (its dialogs). */
  onRequest(handler: HostRequestHandler): void {
    this.#requestHandler = handler;
  }

  /** Stops reading the host; open requests reject as closed. */
  dispose(): void {
    this.#end(new ChatHostRequestError("closed", "The chat host client was closed."));
  }

  /**
   * Looks for a line's end in the new piece only, and puts the line together once: searched from its start again at each
   * piece, a line of 64 MB took 5.8 s, in which the server did nothing else (measured 2026-12-23).
   */
  #read(chunk: Uint8Array): void {
    const text = this.#decoder.decode(chunk, { stream: true });
    const at = Date.now();
    let from = 0;
    for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", from)) {
      this.#keep(text.slice(from, end));
      from = end + 1;
      const line = this.#parts.join("");
      this.#parts = [];
      this.#length = 0;
      this.#tooLong = false;
      if (line.trim() !== "") this.#lines.push({ line, at });
    }
    if (from < text.length) this.#keep(text.slice(from));
    if (!this.#answering) this.#goOn();
  }

  /**
   * Handles the lines that came. A listener hears an event at once, but who asked goes on only when this is through: of an
   * answer and the events behind it in one piece, an app was told the events first, and then the older answer took their
   * place (a side answer lost a word until its end). So those events wait until the answer has gone out.
   */
  #goOn(): void {
    this.#answering = false;
    for (let next = this.#lines.shift(); next !== undefined; next = this.#lines.shift()) {
      this.#cameAt = next.at;
      if (this.#handle(next.line) !== "answer" || this.#lines.length === 0) continue;
      this.#answering = true;
      setImmediate(() => this.#goOn());
      return;
    }
    if (this.#over) this.#end(new ChatHostRequestError("closed", "The chat host ended."));
  }

  /** Settles once what a host that ended said before has been heard, in its order. */
  async heard(): Promise<void> {
    while (this.#answering) await new Promise((resolve) => setImmediate(resolve));
  }

  #keep(part: string): void {
    if (this.#tooLong) return;
    this.#length += part.length;
    if (this.#length <= this.#longestLine) {
      this.#parts.push(part);
      return;
    }
    this.#tooLong = true;
    this.#parts = [];
    this.#onInvalidLine(`a line of more than ${this.#longestLine} characters`);
  }

  #handle(line: string): "answer" | undefined {
    const parsed = parseHostLine(line);
    if (!parsed.ok) {
      this.#onInvalidLine(parsed.error.message);
      return;
    }
    const message = parsed.value;
    switch (message.kind) {
      case "hello":
        this.#helloSettled.resolve(message);
        return;
      case "response":
        this.#settle(message.id, (pending) => {
          if (message.ok) pending.resolve(message.result);
          else pending.reject(new ChatHostRequestError(message.error.code, message.error.message));
        });
        return "answer";
      case "event": {
        // The host writes the events it builds; the envelope check above is the boundary.
        const event = message.event as ChatEvent;
        for (const listener of this.#listeners) listener(event, message.seq);
        return;
      }
      case "request":
        void this.#answer(message);
        return;
    }
  }

  /** Answers one of the host's requests through the handler. */
  async #answer(request: ChatHostRequest): Promise<void> {
    let body: object;
    const handler = this.#requestHandler;
    if (!handler || !isChatHostHostMethod(request.method)) {
      body = {
        ok: false,
        error: { code: "unknown_method", message: `Unknown method: ${request.method}` },
      };
    } else {
      try {
        // The host sends its own methods' params; the handler reads them as such.
        const result = await handler({ ...request, method: request.method } as HostRequest);
        body = { ok: true, result };
      } catch (error) {
        body = {
          ok: false,
          error: {
            code: "failed",
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }
    if (this.#closed) return;
    await Promise.resolve(
      this.#duplex.writeLine(`${JSON.stringify({ kind: "response", id: request.id, ...body })}\n`),
    ).catch((error: unknown) =>
      this.#onInvalidLine(
        `an answer to the host's ${request.method} could not be sent: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }

  #settle(id: string, settle: (pending: Pending) => void): void {
    const pending = this.#pending.get(id);
    if (!pending) {
      this.#onInvalidLine(`an answer to no open request (${id})`);
      return;
    }
    this.#pending.delete(id);
    settle(pending);
  }

  #end(reason: ChatHostRequestError): void {
    if (this.#closed) return;
    this.#closed = reason;
    for (const unsubscribe of this.#unsubscribe) unsubscribe();
    this.#helloSettled.reject(reason);
    for (const pending of this.#pending.values()) pending.reject(reason);
    this.#pending.clear();
    this.#lines.length = 0;
  }
}
