/**
 * The person's MCP servers in a chat of a harness that is not omp: omp runs them for it in a process of its own
 * (`process/mcp-program.ts`). Which there are and what they offer comes from the server (`app.mcp_tools`), which is asked
 * again as soon as it has answered and then answers with the next change; each call goes the same way (`app.mcp_call`).
 */
import type {
  ChatEvent,
  ChatHostMethodMap,
  McpCallRequest,
  McpListing,
  McpSignInAnswer,
  McpSignInRequest,
  ToolCallAnswer,
} from "@omp-app/contracts/chat-host";
import { SIGN_IN_ADDRESS_PROMPT } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "./requests";

/** How long a chat's first run waits for the servers: omp's program has to start, and then waits 1.5 s for them. */
const FIRST_MS = 6_000;
/** How long after a failure the servers are asked for again. */
const AGAIN_MS = 30_000;

/** What a chat answers that is sent omp's command for them, which only omp has. */
export const NO_MCP_COMMAND =
  "This chat has no /mcp. It has the same MCP servers: see Settings, Tools, MCP servers.";

export const isMcpCommand = (text: string): boolean => /^\s*\/mcp(?:\s|$)/.test(text);

export class McpServers {
  readonly #requests: HostRequests;
  readonly #emit: (event: ChatEvent) => void;
  readonly #first = Promise.withResolvers<void>();
  #listing: McpListing | undefined;
  /** Ends the sign-in under way. */
  #cancel: (() => void) | undefined;

  constructor(requests: HostRequests, emit: (event: ChatEvent) => void) {
    this.#requests = requests;
    this.#emit = emit;
  }

  /** The servers as last heard of; undefined: nothing was heard yet. */
  get listing(): McpListing | undefined {
    return this.#listing;
  }

  /** Hears of every change for as long as the chat runs. */
  async follow(log: (message: string) => void): Promise<void> {
    while (!this.#requests.closed) {
      try {
        await this.#read(this.#listing?.version ?? null);
      } catch (error) {
        if (this.#requests.closed) return;
        log(`MCP servers: ${(error as Error).message}`);
        this.#first.resolve();
        await Bun.sleep(AGAIN_MS);
      }
      this.#first.resolve();
    }
  }

  /** Settles once the servers were heard of, or none was in time. */
  async heard(signal: AbortSignal): Promise<void> {
    if (this.#listing !== undefined || signal.aborted) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, FIRST_MS);
    signal.addEventListener("abort", () => resolve(), { once: true });
    await Promise.race([this.#first.promise, promise]);
    clearTimeout(timer);
  }

  /** Has a tool called; fails at once when `signal` fires, and the call ends at its server. */
  call(call: McpCallRequest, signal?: AbortSignal): Promise<ToolCallAnswer> {
    return this.#requests.ask("app.mcp_call", call, signal, (requestId) =>
      this.#emit({ type: "tool_cancel", requestId }),
    );
  }

  /**
   * Signs in to a server from the chat (`mcp_reauth`): its page opens where the person is. A browser on this computer comes
   * back by itself; elsewhere it ends on an address that is asked for.
   */
  async signIn(name: string): Promise<ChatHostMethodMap["mcp_reauth"]["result"]> {
    if (this.#cancel !== undefined) throw new Error("A sign-in is running already.");
    this.#cancel = () => void this.#step({ name, step: "cancel" }).catch(() => undefined);
    let question: string | undefined;
    try {
      const { page, status: already } = await this.#step({ name, step: "begin" });
      if (page === undefined) return ended(name, already);
      this.#emit({ type: "ui_open_url", ...page });
      const over = this.#step({ name, step: "finish" });
      const { id, answer } = this.#requests.send("ui.input", {
        title: SIGN_IN_ADDRESS_PROMPT,
        placeholder: "http://localhost:…",
        signIn: { url: page.url, name },
      });
      question = id;
      answer
        .then(async (given) => {
          question = undefined;
          if ("value" in given) await this.#step({ name, step: "address", address: given.value });
          else this.#cancel?.();
        })
        .catch(() => undefined);
      const { status } = await over;
      // The next message has its tools already: the news of them may come after it.
      if (status === "connected") await this.#read(null);
      return ended(name, status);
    } finally {
      this.#cancel = undefined;
      if (question !== undefined) {
        this.#requests.forget(question);
        this.#emit({ type: "ui_cancel", requestId: question });
      }
    }
  }

  /** Ends the sign-in under way; false: there is none. */
  cancelSignIn(): boolean {
    this.#cancel?.();
    return this.#cancel !== undefined;
  }

  /** `known`: answered once the servers are others than these; null: at once, read anew. */
  async #read(known: string | null): Promise<void> {
    this.#listing = await this.#requests.send("app.mcp_tools", { known }).answer;
  }

  #step(step: McpSignInRequest): Promise<McpSignInAnswer> {
    return this.#requests.send("app.mcp_sign_in", step).answer;
  }
}

/** What a chat's agent has of the servers, and a helper of its. */
export type TheirTools = Pick<McpServers, "heard" | "listing" | "call">;

/** Of these servers the ones by these names alone: of any other nothing is said, and none of its tools is called. */
export function onlyServers(servers: McpServers, names: readonly string[]): TheirTools {
  const listing = (): McpListing | undefined => {
    const all = servers.listing;
    return (
      all && {
        ...all,
        servers: all.servers.filter(({ name }) => names.includes(name)),
        tools: all.tools.filter(({ server }) => names.includes(server)),
      }
    );
  };
  return {
    get listing() {
      return listing();
    },
    heard: async (signal) => {
      if (names.length > 0) await servers.heard(signal);
    },
    call: async (call, signal) => {
      if (listing()?.servers.some(({ prefix }) => call.tool.startsWith(prefix)) !== true)
        throw new Error("The tools of this server are not for you.");
      return servers.call(call, signal);
    },
  };
}

const ended = (name: string, status: McpSignInAnswer["status"]) => ({
  name,
  status: status ?? null,
  cancelled: status === null || status === undefined,
});
