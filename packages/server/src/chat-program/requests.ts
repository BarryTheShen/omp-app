import {
  type ChatHostHostMethod,
  type ChatHostHostMethodMap,
  type ChatHostResponse,
  HOST_METHOD_ANSWERS,
} from "@omp-app/contracts/chat-host";

interface PendingRequest {
  readonly method: ChatHostHostMethod;
  /** What was asked, to ask a server that attaches later again. */
  readonly params: unknown;
  /** A server was there to hear it. */
  heard: boolean;
  readonly resolve: (answer: unknown) => void;
  readonly reject: (error: Error) => void;
}

/** What may have been done though no answer came: a server that attaches later is not asked for it again. */
const ONCE: Partial<Record<ChatHostHostMethod, string>> = {
  "app.mcp_call":
    "The app started anew during this call. It may have been carried out all the same: check before you call it again.",
};

/** The host's requests to the server that wait for an answer. */
export class HostRequests {
  readonly #write: (message: object) => boolean;
  readonly #attached: () => boolean;
  readonly #pending = new Map<string, PendingRequest>();
  #next = 0;
  #closed: Error | undefined;

  /** `attached`: whether a server is there now. */
  constructor(write: (message: object) => boolean, attached: () => boolean = () => true) {
    this.#write = write;
    this.#attached = attached;
  }

  /** Sends a request; its answer is checked against the method's answer before omp sees it. */
  send<M extends ChatHostHostMethod>(
    method: M,
    params: ChatHostHostMethodMap[M]["params"],
  ): { readonly id: string; readonly answer: Promise<ChatHostHostMethodMap[M]["result"]> } {
    const id = `host-${++this.#next}`;
    const { promise, resolve, reject } =
      Promise.withResolvers<ChatHostHostMethodMap[M]["result"]>();
    if (this.#closed) {
      reject(this.#closed);
      return { id, answer: promise };
    }
    this.#pending.set(id, {
      method,
      params,
      heard: this.#attached(),
      resolve: resolve as (answer: unknown) => void,
      reject,
    });
    if (!this.#write({ kind: "request", id, method, params })) {
      this.#pending.delete(id);
      reject(new Error("The server's line is closed"));
    }
    return { id, answer: promise };
  }

  /**
   * The answer to a request, for as long as `signal` lets it be waited for: then this fails at once, a late answer finds
   * nothing, and `stopped` is told which request it was.
   */
  async ask<M extends ChatHostHostMethod>(
    method: M,
    params: ChatHostHostMethodMap[M]["params"],
    signal?: AbortSignal,
    stopped?: (id: string) => void,
  ): Promise<ChatHostHostMethodMap[M]["result"]> {
    // Its "abort" was told already, and would be waited for without end.
    if (signal?.aborted === true) throw new Error("The call was stopped.");
    const { id, answer } = this.send(method, params);
    const { promise: ended, reject } = Promise.withResolvers<never>();
    const stop = (): void => {
      this.forget(id);
      stopped?.(id);
      reject(new Error("The call was stopped."));
    };
    signal?.addEventListener("abort", stop, { once: true });
    try {
      return await Promise.race([answer, ended]);
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }

  /** Forgets a request omp closed itself, so a late answer finds nothing. */
  forget(id: string): void {
    this.#pending.delete(id);
  }

  /**
   * For a server that attaches to the running chat (D2): each request still waiting for an answer goes to it again,
   * under its own id, so the question shows there and its answer reaches omp. What must not be done twice (`ONCE`) fails
   * instead, unless no server has heard it.
   */
  resend(): void {
    for (const [id, pending] of this.#pending) {
      const once = pending.heard ? ONCE[pending.method] : undefined;
      if (once !== undefined) {
        this.#pending.delete(id);
        pending.reject(new Error(once));
        continue;
      }
      pending.heard = true;
      this.#write({ kind: "request", id, method: pending.method, params: pending.params });
    }
  }

  /** Settles the request a response answers; false when none waits for it. */
  settle(response: ChatHostResponse): boolean {
    const pending = this.#pending.get(response.id);
    if (!pending) return false;
    this.#pending.delete(response.id);
    if (!response.ok) {
      pending.reject(new Error(`The app refused ${pending.method}: ${response.error.message}`));
      return true;
    }
    const answer = HOST_METHOD_ANSWERS[pending.method].safeParse(response.result);
    if (answer.success) pending.resolve(answer.data);
    else
      pending.reject(
        new Error(`The app's answer to ${pending.method} is not one the chat's program takes`),
      );
    return true;
  }

  /** Nobody is left to answer: the chat ends. */
  get closed(): boolean {
    return this.#closed !== undefined;
  }

  /** Fails every waiting and later request: nobody is left to answer them. */
  closeAll(message: string): void {
    this.#closed ??= new Error(message);
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const request of pending) request.reject(this.#closed);
  }
}
