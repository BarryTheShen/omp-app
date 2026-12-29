/**
 * The person's MCP servers for the chats of other harnesses than omp's: the server's side of the one process that runs
 * them (`chat-host/mcp-servers.ts`). It is started as the first such chat asks and ends some minutes after the last one
 * has gone. When it ends by itself, the calls under way fail with a sentence, and the next one starts it anew, as does a
 * chat that asks what there is, or a change in Settings.
 */
import type {
  McpCallRequest,
  McpListing,
  McpProgramLine,
  McpProgramRequest,
  McpSignInAnswer,
  McpSignInRequest,
  ToolCallAnswer,
} from "@omp-app/contracts/chat-host";
import { CHAT_HOST_MCP_ARG } from "@omp-app/contracts/chat-host/args";

/** What a chat of a folder is answered. Each stops once `signal` fires: the chat has gone, or gave it up. */
export interface McpServers {
  /** The servers, where they are not the ones it knows, else once they change. */
  readonly tools: (
    folder: string,
    known: string | null,
    signal: AbortSignal,
  ) => Promise<McpListing>;
  /** One call; `beside`: the folder of the chat's own files. */
  readonly call: (
    folder: string,
    call: McpCallRequest,
    beside: string,
    signal: AbortSignal,
  ) => Promise<ToolCallAnswer>;
  readonly signIn: (
    folder: string,
    step: McpSignInRequest,
    signal: AbortSignal,
  ) => Promise<McpSignInAnswer>;
  /** The servers of a folder some such chat works in, read anew; undefined: none does. For Settings. */
  readonly now: (folder: string) => Promise<McpListing | undefined>;
  /** The servers, or a sign-in, may be others from now on. */
  readonly changed: () => void;
  /** Ends the process, as the server stops. */
  readonly close: () => void;
}

export interface McpProgramOptions {
  /** The chat host program, before its first argument (`chatHostProgram()`). */
  readonly program: readonly string[];
  /** The chats' environment: omp reads its folders from it, and the servers it starts have it, as in omp's chats. */
  readonly env: Record<string, string>;
  readonly cwd: string;
  /** Whether the chats of a folder have none of them: an agent's. */
  readonly withheld?: (folder: string) => boolean;
  /** How long it stays once no chat is left. */
  readonly idleMs?: number;
  /** How long it may take to say which servers there are. */
  readonly lookMs?: number;
}

const NONE: McpListing = { version: "none", servers: [], tools: [] };
const IDLE_MS = 5 * 60_000;
/** omp starts in about a second, and waits 1.5 s for its servers. */
const LOOK_MS = 30_000;

/** What a call is answered whose process ended. */
export const CUT_OFF =
  "The MCP servers' process ended during this call. It may have been carried out all the same: check before you call it again.";

interface Waiting {
  readonly resolve: (result: never) => void;
  readonly reject: (error: Error) => void;
}

interface Program {
  readonly process: Bun.Subprocess<"pipe", "pipe", "ignore">;
  readonly waiting: Map<number, Waiting>;
}

/** A folder some chat works in, or did. */
interface Place {
  readonly chats: Set<AbortSignal>;
  listing?: McpListing;
  /** Settles with the next listing. */
  next: { readonly promise: Promise<void>; readonly resolve: () => void };
  idle?: ReturnType<typeof setTimeout>;
}

type Asked = McpProgramRequest extends infer Each
  ? Each extends unknown
    ? Omit<Each, "id">
    : never
  : never;

export function mcpProgram({
  program: command,
  env,
  cwd,
  withheld = () => false,
  idleMs = IDLE_MS,
  lookMs = LOOK_MS,
}: McpProgramOptions): McpServers {
  const places = new Map<string, Place>();
  let current: Program | undefined;
  let lastId = 0;

  const ended = (program: Program): void => {
    if (current === program) current = undefined;
    program.process.kill();
    for (const { reject } of program.waiting.values()) reject(new Error(CUT_OFF));
    program.waiting.clear();
  };

  const heard = (program: Program, line: McpProgramLine): void => {
    if ("folder" in line) {
      settle(line.folder, line.listing);
      return;
    }
    const waiting = program.waiting.get(line.id);
    program.waiting.delete(line.id);
    if ("error" in line) waiting?.reject(new Error(line.error));
    else waiting?.resolve(line.result as never);
  };

  const start = (): Program => {
    const child = Bun.spawn([...command, CHAT_HOST_MCP_ARG], {
      cwd,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    // The server's end ends it: its stdin closes. It never holds the server open.
    child.unref();
    const program: Program = { process: child, waiting: new Map() };
    current = program;
    void (async () => {
      const decoder = new TextDecoder();
      let rest = "";
      for await (const chunk of child.stdout) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) if (line !== "") heard(program, JSON.parse(line));
      }
    })()
      .catch(() => undefined)
      .finally(() => ended(program));
    // The chats that were there before hear of changes again.
    for (const [folder, { listing }] of places)
      if (listing !== undefined) void look(folder).catch(() => undefined);
    return program;
  };

  const ask = <Result>(asked: Asked, signal?: AbortSignal): Promise<Result> => {
    signal?.throwIfAborted();
    const program = current ?? start();
    const id = ++lastId;
    const { promise, resolve, reject } = Promise.withResolvers<Result>();
    const send = (request: McpProgramRequest): void => {
      program.process.stdin.write(`${JSON.stringify(request)}\n`);
      program.process.stdin.flush();
    };
    const stop = (): void => {
      if (!program.waiting.delete(id)) return;
      send({ id: ++lastId, ask: "stop", which: id });
      reject(new Error("Nobody waits for this any more."));
    };
    program.waiting.set(id, { resolve, reject });
    signal?.addEventListener("abort", stop, { once: true });
    try {
      send({ ...asked, id } as McpProgramRequest);
    } catch {
      ended(program);
    }
    return promise.finally(() => signal?.removeEventListener("abort", stop));
  };

  const settle = (folder: string, listing: McpListing): void => {
    const place = places.get(folder);
    if (place === undefined || place.listing?.version === listing.version) return;
    place.listing = listing;
    place.next.resolve();
    place.next = Promise.withResolvers();
  };

  const look = async (folder: string): Promise<void> => {
    const program = current ?? start();
    // One that does not even say what there is, is of no use to anybody.
    const late = setTimeout(() => ended(program), lookMs);
    try {
      settle(folder, await ask<McpListing>({ ask: "look", folder }));
    } finally {
      clearTimeout(late);
    }
  };

  const leave = (folder: string): void => {
    places.delete(folder);
    if (current === undefined) return;
    if (places.size > 0) {
      void ask({ ask: "leave", folder }).catch(() => undefined);
      return;
    }
    close();
  };

  /** The process ends its servers, and then itself. */
  const close = (): void => {
    current?.process.stdin.end();
    current = undefined;
  };

  /** The folder, with the chat in it that `signal` tells the end of. */
  const enter = (folder: string, signal: AbortSignal): Place => {
    const place: Place = places.get(folder) ?? { chats: new Set(), next: Promise.withResolvers() };
    places.set(folder, place);
    clearTimeout(place.idle);
    if (!place.chats.has(signal)) {
      place.chats.add(signal);
      const gone = (): void => {
        place.chats.delete(signal);
        if (place.chats.size > 0) return;
        place.idle = setTimeout(leave, idleMs, folder);
        place.idle.unref();
      };
      signal.addEventListener("abort", gone, { once: true });
    }
    return place;
  };

  return {
    tools: async (folder, known, signal) => {
      signal.throwIfAborted();
      const { promise: left, reject } = Promise.withResolvers<never>();
      // Nobody waits for it while the servers are being looked at.
      left.catch(() => undefined);
      const gone = (): void => reject(new Error("The chat has gone."));
      signal.addEventListener("abort", gone, { once: true });
      try {
        if (withheld(folder)) return known === NONE.version ? await left : NONE;
        const place = enter(folder, signal);
        if (known === null || place.listing === undefined) await look(folder);
        for (;;) {
          signal.throwIfAborted();
          if (place.listing !== undefined && place.listing.version !== known) return place.listing;
          await Promise.race([place.next.promise, left]);
        }
      } finally {
        signal.removeEventListener("abort", gone);
      }
    },
    call: async (folder, call, beside, signal) => {
      try {
        if (withheld(folder)) throw new Error("This chat has no MCP servers.");
        return await ask<ToolCallAnswer>({ ask: "call", folder, call, beside }, signal);
      } catch (error) {
        signal.throwIfAborted();
        return { content: [{ type: "text", text: (error as Error).message }], isError: true };
      }
    },
    signIn: async (folder, step, signal) => {
      if (withheld(folder)) throw new Error("This chat has no MCP servers.");
      return ask({ ask: "sign_in", folder, step }, signal);
    },
    now: async (folder) => {
      const place = places.get(folder);
      if (place === undefined || place.chats.size === 0) return undefined;
      await look(folder);
      return place.listing;
    },
    changed: () => {
      if (places.size === 0) return;
      // One that has ended reads them as it starts.
      if (current === undefined) start();
      else void ask({ ask: "reread" }).catch(() => undefined);
    },
    close,
  };
}
