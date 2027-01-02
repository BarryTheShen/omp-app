/**
 * The chat session runtime (`chat-session.ts`) over a fake chat host: opens, views, stops, crash recovery, host requests
 * and renames, case by case. The same cases ran against A0's RPC runtime until H5.6b deleted it; the real chat host runs
 * them end to end in `test/e2e/sdk-chat-session-*.test.ts`.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AppFailure,
  chatSessionEventStream,
  FolderPath,
  OmpProcessId,
  type OmpProcessId as OmpProcessIdType,
  RequestId,
  SessionFilePath,
  type StreamKey,
  splitAppNotice,
  ThreadId,
  type UsageLimitsResult,
} from "@omp-app/contracts";
import { CHAT_HOST_METHODS, type ChatHostHello } from "@omp-app/contracts/chat-host";
import { ChatHelpersBook } from "../../chat-helpers";
import { type ChatStart, Harnesses } from "../../harness/harness";
import { ompArguments } from "../../harness/omp";
import type { Logger } from "../../logging";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { newestCopy } from "../../modules/A1/sessions/continuation";
import { createUsageLimitStore, LimitsByHarness } from "../../modules/A1/usage-limits";
import { type OmpProcess, type OmpProcessEvent, OmpProcessRegistry } from "../../process";
import type { PortHandlerContext as ServerPortHandlerContext } from "../../registry/ports";
import { EventReplayHub } from "../../replay";
import { harnessStandIn, ompStandIn } from "../../test-fixtures/harnesses";
import { type A0PortContext, createA0Runtime, type ThreadBootstrap } from "./index";

/** A `/…` path as an absolute path where the tests run: on Windows under `C:\`, as `path.join` there would make `\…`. */
function hostPath(posix: string): string {
  return process.platform === "win32" && posix.startsWith("/")
    ? `C:${posix.replaceAll("/", "\\")}`
    : posix;
}

const encoder = new TextEncoder();
const folder = FolderPath.parse(hostPath("/workspace/a0-7"));
const authorityThread = ThreadId.parse("omp-session-a0-7");
const authorityFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/authoritative.jsonl"));
const bootstrap: ThreadBootstrap = {
  threadId: authorityThread,
  folderPath: folder,
  sessionFile: authorityFile,
};

interface FakeIdentity {
  readonly threadId: ThreadId;
  readonly sessionFile: SessionFilePath;
}

interface FakeRequest {
  readonly id: string;
  readonly method: string;
  readonly params: Record<string, unknown>;
}

/** The names a registration carries, as the host answers them. */
function namesOf(items: unknown, key: "name" | "scheme"): string[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) =>
    typeof item === "object" && item !== null && typeof item[key] === "string" ? [item[key]] : [],
  );
}

/** A chat host on our protocol: it says hello, answers the server's requests, sends events, and can crash. */
class FakeChatHost implements OmpProcess {
  readonly threadId: ThreadId;
  readonly folder: FolderPath;
  readonly args: readonly string[];
  readonly processId: OmpProcessIdType = OmpProcessId.parse("process-a0-7");
  readonly requests: FakeRequest[] = [];
  /** The server's answers to the host's own requests (its dialogs and tool calls), in order. */
  readonly responses: Record<string, unknown>[] = [];
  identity: FakeIdentity;
  nextIdentity: FakeIdentity | undefined;
  /** Extra fields the fake reports in `get_state` (for example `messageCount: 4`). */
  extraState: Record<string, unknown> = {};
  /** When set, `stop()` finishes only after this resolves, like a host flushing before exit. */
  stopGate: Promise<void> | undefined;
  /** When set, the host's answer to `set_host_tools` waits for this, like a host that answers late. */
  holdHostTools: Promise<void> | undefined = undefined;
  /** When set, the host's answer to a `bash` request waits for this, like a command that runs for a while. */
  holdBash: Promise<void> | undefined = undefined;
  /** When set, the host refuses a `bash` request, like a host that stopped while the command ran. */
  failBash = false;
  /** How many more times the host refuses each method named, like a request that fails once. */
  readonly refuse = new Map<string, number>();
  /** The code those refusals carry. */
  refusal = "failed";
  /** When set, the host's answer to `get_state` waits for this, like a host busy with a long request. */
  holdState: Promise<void> | undefined = undefined;
  /** When set, the host answers `prompt` only after this, like omp preparing a turn (its memory recall) first. */
  holdPrompt: Promise<void> | undefined = undefined;
  /** When set, the host answers `leave_notice` only after this, like a turn that has not read the notice yet. */
  holdNotice: Promise<void> | undefined = undefined;
  /** Whose program the chat was started with; undefined: omp's. */
  readonly harness: string | undefined;
  /** What its hello says it answers: fewer for a host from before one of them. */
  answers: readonly string[] = CHAT_HOST_METHODS;
  /** When set, `stop()` leaves the process open: a request the host has not answered is still pending after the stop. */
  keepPendingOnStop = false;
  /** When set, `start()` fails with it, like a host that cannot be spawned. */
  startFailure: AppFailure | undefined;
  /** Set before the process starts: the start waits for it, and a line written meanwhile is refused, as omp's is. */
  startGate: Promise<void> | undefined;
  /** The stderr the host printed before it stopped: the tail the server reads for why it stopped. */
  stderr = "";
  /** When set, the fake exits on its next request instead of answering it: a host that dies after it started. */
  exitOnWrite = false;
  /** Set before the process starts: its hello waits for `sendHello()`, so the chat is still starting. */
  holdHello = false;
  /** Events the fake sends right after its hello: the conversation omp restored when its autoResume setting is on. */
  startupEvents: Record<string, unknown>[] = [];
  /** When set, the host refuses `new_session`, like an extension that cancels it. */
  cancelNewSession = false;
  /** The fake's pause gate, as omp's: when it paused (epoch ms), or null while it runs. */
  pausedAt: number | null = null;
  #seq = 0;
  #status: OmpProcessEvent["status"] = "starting";
  #eventListeners = new Set<(event: OmpProcessEvent) => void>();
  #chunkListeners = new Set<(chunk: Uint8Array) => void>();
  #closeListeners = new Set<(cause?: unknown) => void>();

  constructor(chat: ChatStart, identity: FakeIdentity) {
    this.threadId = chat.threadId;
    this.folder = chat.folder;
    this.harness = chat.harness;
    this.args = ompArguments(chat);
    this.identity = identity;
  }

  get status(): OmpProcessEvent["status"] {
    return this.#status;
  }

  get pid(): number | undefined {
    return 777;
  }

  get stderrTail(): string {
    return this.stderr;
  }

  /** The methods the server asked, in order. */
  get methods(): string[] {
    return this.requests.map((request) => request.method);
  }

  start(): Promise<void> {
    if (this.startFailure !== undefined) {
      // Like the real process: a start that fails leaves it in the error state.
      this.emitStatus({
        status: "error",
        processId: this.processId,
        error: this.startFailure.appError,
      });
      return Promise.reject(this.startFailure);
    }
    const started = (): void => {
      this.emitStatus({ status: "running", processId: this.processId });
      if (!this.holdHello) this.sendHello();
    };
    if (this.startGate !== undefined) return this.startGate.then(started);
    started();
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    await this.stopGate;
    this.emitStatus({ status: "stopped", processId: this.processId });
    if (this.keepPendingOnStop) return;
    for (const listener of [...this.#closeListeners]) listener();
  }

  async close(): Promise<void> {
    await this.stop();
  }

  writeLine(line: string): Promise<void> {
    if (this.#status === "starting") return Promise.reject(new Error("omp is not running"));
    if (this.exitOnWrite) {
      this.exitOnWrite = false;
      this.crash();
      return Promise.resolve();
    }
    const message = JSON.parse(line) as Record<string, unknown>;
    // The server's answers to the host's own requests are kept apart from its requests.
    if (message.kind === "response") this.responses.push(message);
    if (message.kind !== "request") return Promise.resolve();
    const request: FakeRequest = {
      id: String(message.id),
      method: String(message.method),
      params: (message.params ?? {}) as Record<string, unknown>,
    };
    this.requests.push(request);
    /** The host refused this request: a refused prompt gets no result and no settle. */
    let refused = false;
    const respond = (): void => {
      if (request.method === "bash" && this.failBash) {
        this.send({
          kind: "response",
          id: request.id,
          ok: false,
          error: { code: "failed", message: "omp stopped the command" },
        });
        return;
      }
      const refusals = this.refuse.get(request.method) ?? 0;
      if (refusals > 0) {
        this.refuse.set(request.method, refusals - 1);
        refused = true;
        this.send({
          kind: "response",
          id: request.id,
          ok: false,
          error: { code: this.refusal, message: `the host refused ${request.method}` },
        });
        return;
      }
      if (request.method === "pause" || request.method === "resume") this.#gate(request.method);
      this.send({ kind: "response", id: request.id, ok: true, result: this.resultOf(request) });
    };
    if (request.method === "set_host_tools" && this.holdHostTools !== undefined) {
      void this.holdHostTools.then(respond);
    } else if (request.method === "bash" && this.holdBash !== undefined) {
      void this.holdBash.then(respond);
    } else if (request.method === "get_state" && this.holdState !== undefined) {
      void this.holdState.then(respond);
    } else if (request.method === "leave_notice" && this.holdNotice !== undefined) {
      void this.holdNotice.then(respond);
    } else if (request.method === "prompt" && this.holdPrompt !== undefined) {
      void this.holdPrompt.then(() => {
        respond();
        if (!refused) this.#promptEvents(request);
      });
      return Promise.resolve();
    } else {
      respond();
    }
    // A fresh session has no messages, as omp reports it.
    if (request.method === "new_session" && !this.cancelNewSession) {
      this.extraState = { ...this.extraState, messageCount: 0 };
    }
    if (
      ["branch", "new_session", "set_session_name"].includes(request.method) &&
      this.nextIdentity !== undefined
    ) {
      this.identity = this.nextIdentity;
    }
    // Never before who asked knows the request's id, as over a socket.
    if (request.method === "prompt" && !refused) queueMicrotask(() => this.#promptEvents(request));
    return Promise.resolve();
  }

  /** omp's result of a prompt it took, and the settle. */
  #promptEvents(request: FakeRequest): void {
    this.emitEvent({
      type: "prompt_result",
      requestId: request.id,
      agentInvoked: true,
      status: "completed",
      sessionSettled: false,
    });
    this.emitEvent({ type: "session_settled" });
  }

  resultOf(request: FakeRequest): unknown {
    switch (request.method) {
      case "prompt":
        return { resultFollows: true };
      case "get_state":
        return {
          sessionId: this.identity.threadId,
          sessionFile: this.identity.sessionFile,
          messageCount: 0,
          isStreaming: false,
          isSettled: true,
          queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
          ...this.extraState,
        };
      case "new_session":
        return { cancelled: this.cancelNewSession };
      case "branch":
        return { text: "", cancelled: false };
      case "set_subagent_subscription":
        return { level: request.params.level };
      case "set_event_options":
        return { messageUpdates: request.params.messageUpdates };
      case "set_host_tools":
        return { toolNames: namesOf(request.params.tools, "name") };
      case "set_host_uri_schemes":
        return { schemes: namesOf(request.params.schemes, "scheme") };
      case "bash":
        return { output: "hi\n", exitCode: 0, cancelled: false, truncated: false };
      case "pause":
      case "resume":
        return { pausedAt: this.pausedAt };
      default:
        return {};
    }
  }

  onChunk(listener: (chunk: Uint8Array) => void): () => void {
    this.#chunkListeners.add(listener);
    return () => this.#chunkListeners.delete(listener);
  }

  onClose(listener: (cause?: unknown) => void): () => void {
    this.#closeListeners.add(listener);
    return () => this.#closeListeners.delete(listener);
  }

  onEvent(listener: (event: OmpProcessEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  /** Writes lines of the host's output, in one piece. */
  send(...lines: Record<string, unknown>[]): void {
    const bytes = encoder.encode(lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    for (const listener of [...this.#chunkListeners]) listener(bytes);
  }

  /** One of omp's session events (or the app's own), as the host streams it; a pause it tells moves the fake's gate. */
  emitEvent(event: Record<string, unknown>): void {
    if (event.type === "pause_changed") this.pausedAt = (event.pausedAt as number | null) ?? null;
    this.#seq += 1;
    this.send({ kind: "event", seq: this.#seq, event });
  }

  /** omp's pause gate: a change is told (`pause_changed`) before the answer, as the real host does. */
  #gate(method: "pause" | "resume"): void {
    const next = method === "pause" ? (this.pausedAt ?? 1_700_000_000_000 + this.#seq) : null;
    if (next === this.pausedAt) return;
    this.emitEvent({ type: "pause_changed", pausedAt: next });
  }

  /** A request of the host's own (a dialog, a tool call), which the server answers. */
  emitRequest(id: string, method: string, params: Record<string, unknown>): void {
    this.send({ kind: "request", id, method, params });
  }

  crash(): void {
    const error = new AppFailure({ code: "omp_exited", message: "omp exited", retryable: true });
    this.emitStatus({ status: "exited", processId: this.processId, error: error.appError });
    for (const listener of [...this.#closeListeners]) listener(error);
  }

  /** Sends the host's hello: a process that held it back (`holdHello`) finishes its start from here. */
  sendHello(): void {
    this.send({
      kind: "hello",
      protocol: 1,
      ompVersion: "18.12.6",
      methods: this.answers,
      session: {
        id: this.identity.threadId,
        file: this.identity.sessionFile,
        cwd: this.folder,
      },
    });
    for (const event of this.startupEvents) this.emitEvent(event);
  }

  private emitStatus(event: OmpProcessEvent): void {
    this.#status = event.status;
    for (const listener of [...this.#eventListeners]) listener(event);
  }
}

/** What the fake host reports when it starts: the conversation it restored, if any. */
interface FakeStartup {
  readonly extraState?: Record<string, unknown>;
  readonly startupEvents?: readonly Record<string, unknown>[];
  readonly cancelNewSession?: boolean;
  readonly holdHello?: boolean;
  readonly startGate?: Promise<void>;
  readonly onCreate?: (process: FakeChatHost) => void;
}

function fakeHost(
  created: FakeChatHost[],
  identity: FakeIdentity = { threadId: authorityThread, sessionFile: authorityFile },
  startup: FakeStartup = {},
): (options: ChatStart) => FakeChatHost {
  return (options) => {
    const process = new FakeChatHost(options, identity);
    process.extraState = { ...startup.extraState };
    process.startupEvents = [...(startup.startupEvents ?? [])];
    process.cancelNewSession = startup.cancelNewSession ?? false;
    process.holdHello = startup.holdHello ?? false;
    process.startGate = startup.startGate;
    created.push(process);
    startup.onCreate?.(process);
    return process;
  };
}

function context(
  created: FakeChatHost[],
  identity: FakeIdentity = { threadId: authorityThread, sessionFile: authorityFile },
  startup: FakeStartup = {},
): A0PortContext {
  return {
    processRegistry: new OmpProcessRegistry({
      createProcess: fakeHost(created, identity, startup),
    }),
    replay: new EventReplayHub(),
    capabilities: {},
    resolveThread: async (threadId) => ({ ...bootstrap, threadId }),
    newestCopy,
    harnesses: ompStandIn(),
    latestThread: async () => undefined,
    sessionFileExists: async () => true,
    serverInfo: {
      instanceId: "instance-a0-7",
      serverVersion: "test",
      launchFolder: FolderPath.parse(hostPath("/workspace")),
      omp: null,
    },
    health: { status: "ok" },
  };
}

/**
 * A context whose stop limit runs out at once: a delete that waits on the host's stop is refused as omp not stopping in
 * time, and the stop goes on. Other timers never fire, so the idle close cannot run during a test.
 */
function contextStopLimitAtOnce(
  created: FakeChatHost[],
  overrides: Partial<A0PortContext> = {},
): A0PortContext {
  return {
    ...context(created),
    processRegistry: new OmpProcessRegistry({
      createProcess: fakeHost(created),
      timer: {
        setTimeout: (handler: () => void, delayMs: number) => {
          if (delayMs === 10 * 1000) handler();
          return 0;
        },
        clearTimeout: () => undefined,
      },
    }),
    ...overrides,
  };
}

type Handler = (args: unknown, context: ServerPortHandlerContext) => unknown;
type HandlerSet = Readonly<Record<string, Handler>>;

/** The chat session port's handlers over a context. */
function handlersFor(runtimeContext: A0PortContext): HandlerSet {
  const registration = createA0Runtime(runtimeContext).registrations[0];
  if (registration === undefined) throw new Error("missing registration");
  return registration.handlers as HandlerSet;
}

function getHandler(handlers: HandlerSet, name: string): Handler {
  const handler = handlers[name];
  if (handler === undefined) throw new Error(`missing handler ${name}`);
  return handler;
}

function payloadKind(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("kind" in value)) return undefined;
  return typeof value.kind === "string" ? value.kind : undefined;
}

/** The process status a `process` event carries, or undefined for any other payload. */
function processStatus(value: unknown): string | undefined {
  if (payloadKind(value) !== "process") return undefined;
  if (typeof value !== "object" || value === null || !("status" in value)) return undefined;
  return typeof value.status === "string" ? value.status : undefined;
}

function call(
  connectionId: string,
  signal = new AbortController().signal,
): ServerPortHandlerContext {
  return {
    signal,
    connectionId,
    requestId: RequestId.parse(`call-${connectionId}`),
    portContext: undefined,
  };
}

/** A request to a chat by the method's name. */
function request(threadId: ThreadId, method: string, params: Record<string, unknown> = {}) {
  return { threadId, method, params };
}

/** Lets the runtime's promise chains run. */
async function ticks(count = 10): Promise<void> {
  for (let tick = 0; tick < count; tick += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/**
 * Waits until `ready()` holds, for up to `ms`: by time, not by a count of turns, which ran out before a host had started,
 * stopped or come back about one run in four (2026-11-12, main as well). The check after it says what was missing.
 */
async function until(ready: () => boolean, ms = 5_000): Promise<void> {
  for (const end = Date.now() + ms; !ready() && Date.now() < end; ) await Bun.sleep(1);
}

/** One provider's 5-hour window at `usedPercent`, resetting at `resetsAt` (epoch ms). */
function fiveHour(providerId: string, usedPercent: number, resetsAt: number): UsageLimitsResult {
  return {
    state: "ready",
    fetchedAt: new Date(0).toISOString(),
    providers: [
      {
        providerId,
        windows: [
          {
            label: "5 Hour",
            usedPercent,
            resetsAt: new Date(resetsAt).toISOString(),
            accounts: 1,
            durationMs: 5 * 3_600_000,
          },
        ],
      },
    ],
  };
}

/** The server's reads of omp's limits, as a test gives them. */
function ompsLimits() {
  let heard: (result: UsageLimitsResult) => void = () => undefined;
  const store = createUsageLimitStore({ command: [] });
  store.subscribe = (listener) => {
    heard = listener;
    return () => undefined;
  };
  return {
    usageLimits: new LimitsByHarness(store, new Map()),
    read: (result: UsageLimitsResult) => heard(result),
  };
}

/**
 * What a file of the runtime's holds now, before its first write `none`. Opened once: Bun 1.3's `Bun.file` goes by the
 * length it saw at `exists()`, and cut off the longer file that took its place meanwhile.
 */
async function keptIn<T>(file: string, none: T): Promise<T> {
  const text = await readFile(file, "utf8").catch(() => null);
  return text === null ? none : JSON.parse(text);
}

/** The payloads replayed on a chat's stream from the start. */
function replayed(runtimeContext: A0PortContext, threadId: ThreadId): unknown[] {
  const frames = runtimeContext.replay.replay(chatSessionEventStream(threadId), 0);
  if ("error" in frames) throw new Error("unexpected replay conflict");
  return frames.frames.map((frame) => frame.payload);
}

/** The A0 runtime over a process registry that stops unwatched chats after `idleCloseMs`. */
function runtimeWithIdleClose(created: FakeChatHost[], idleCloseMs: number) {
  const processRegistry = new OmpProcessRegistry({ idleCloseMs, createProcess: fakeHost(created) });
  const runtime = createA0Runtime({ ...context(created), processRegistry });
  const registration = runtime.registrations[0];
  if (registration === undefined) throw new Error("missing registration");
  const handlers = registration.handlers as HandlerSet;
  return { processRegistry, runtime, registration, handlers, open: getHandler(handlers, "open") };
}

/** The params of each request a host got for one method, in order. */
function paramsOf(process: FakeChatHost | undefined, method: string): Record<string, unknown>[] {
  return (process?.requests ?? [])
    .filter((item) => item.method === method)
    .map(({ params }) => {
      // The name the server gives a message that waited: another each time.
      const { sendId, ...rest } = params;
      return typeof sendId === "string" && sendId.startsWith("left-") ? rest : params;
    });
}

const toolOne = {
  name: "tab_one",
  label: "tab_one",
  description: "First tab tool",
  parameters: { type: "object" },
};
const toolTwo = {
  name: "tab_two",
  label: "tab_two",
  description: "Second tab tool",
  parameters: { type: "object" },
};

/** A host tool or URI scheme registration of one owner. */
function registration(
  method: "set_host_tools" | "set_host_uri_schemes",
  owner: string,
  params: Record<string, unknown>,
) {
  return { ...request(authorityThread, method, params), registrationOwner: owner };
}

test("an agent's chat gets no tools of the side panel that shows it, and its program is not asked where files go", async () => {
  const created: FakeChatHost[] = [];
  const root = await mkdtemp(join(tmpdir(), "agents-chat-"));
  const file = SessionFilePath.parse(join(root, "2026-12-26T03-00-00-000Z_chat.jsonl"));
  const identity = { threadId: authorityThread, sessionFile: file };
  const runtime = createA0Runtime({ ...context(created, identity), isAgentsChat: () => true });
  const handlers = runtime.registrations[0]?.handlers as HandlerSet;
  await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("panel"));
  const ask = getHandler(handlers, "request");
  const asked = () => created[0]?.requests.map(({ method }) => method) ?? [];
  expect(
    await ask(registration("set_host_tools", "page", { tools: [toolOne] }), call("panel")),
  ).toEqual({
    toolNames: [],
  });
  expect(
    await ask(registration("set_host_uri_schemes", "page", { schemes: [] }), call("panel")),
  ).toEqual({ schemes: [] });
  expect(await ask(request(authorityThread, "local_folder", {}), call("panel"))).toEqual({
    folder: join(root, "2026-12-26T03-00-00-000Z_chat", "local"),
  });
  expect(asked()).not.toContain("set_host_tools");
  expect(asked()).not.toContain("local_folder");
  await removeTree(root);
});

/** A process registry whose fake hosts are kept in `created`; `configure` sets each one before it starts. */
function registryKeeping(
  created: FakeChatHost[],
  configure: (process: FakeChatHost) => void = () => undefined,
): OmpProcessRegistry {
  return new OmpProcessRegistry({
    createProcess: (options: ChatStart) => {
      const process = new FakeChatHost(options, {
        threadId: authorityThread,
        sessionFile: authorityFile,
      });
      configure(process);
      created.push(process);
      return process;
    },
  });
}

/** Counts the viewer holds a process registry lets go of: each close releases one. */
function countReleases(processRegistry: OmpProcessRegistry): { count: number } {
  const releases = { count: 0 };
  const release = processRegistry.release.bind(processRegistry);
  processRegistry.release = (threadId) => {
    releases.count += 1;
    release(threadId);
  };
  return releases;
}

/** A timer whose timeouts run only when the test calls `fireAll()`; `pending()` counts the timeouts not yet run. */
function firingTimer() {
  const callbacks = new Map<number, () => void>();
  let nextHandle = 0;
  return {
    setTimeout: (handler: () => void): number => {
      nextHandle += 1;
      callbacks.set(nextHandle, handler);
      return nextHandle;
    },
    clearTimeout: (handle: unknown): void => {
      if (typeof handle === "number") callbacks.delete(handle);
    },
    fireAll: (): void => {
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback();
    },
    pending: (): number => callbacks.size,
  };
}

describe("the chat session runtime: opening a chat", () => {
  test("opens, answers a prompt, and publishes its result and the settle on the chat's stream, with replay", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    const opened = (await getHandler(handlers, "open")(
      { folderPath: folder, start: "new" },
      call("one"),
    )) as { threadId: ThreadId };
    expect(opened.threadId).toBe(authorityThread);
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    expect(process.args).toEqual([]);
    const result = await getHandler(handlers, "request")(
      request(opened.threadId, "prompt", { text: "hello" }),
      call("one"),
    );
    expect(result).toEqual({ resultFollows: true });
    const stream = (await getHandler(handlers, "subscribe")(
      { threadId: opened.threadId },
      call("one"),
    )) as { stream: StreamKey };
    const replay = runtimeContext.replay;
    const all = replay.replay(stream.stream, 0);
    const afterFirst = replay.replay(stream.stream, 1);
    if ("error" in all || "error" in afterFirst) throw new Error("unexpected replay conflict");
    expect(afterFirst.frames.length).toBeLessThan(all.frames.length);
    expect(afterFirst.frames[0]?.seq).toBeGreaterThan(1);
    expect(stream.stream).toContain(opened.threadId);
    expect(payloadKind(all.frames[0]?.payload)).toBe("process");
    const events = all.frames.flatMap((frame) =>
      payloadKind(frame.payload) === "event"
        ? [(frame.payload as { event: { type: string } }).event.type]
        : [],
    );
    expect(events).toEqual(["prompt_result", "session_settled"]);
  });

  test("a message sent again with its id after a lost answer reaches omp once; the repeat gets the first one's answer (host.send-once)", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    const opened = (await getHandler(handlers, "open")(
      { folderPath: folder, start: "new" },
      call("one"),
    )) as { threadId: ThreadId };
    const send = (connection: string, sendId: string) =>
      getHandler(handlers, "request")(
        { ...request(opened.threadId, "prompt", { text: "hello" }), sendId },
        call(connection),
      );
    // The first went over a link that died before its answer; the repeat comes over the new link.
    const first = await send("one", "send-aaaaaaaa");
    const repeat = await send("two", "send-aaaaaaaa");
    expect(repeat).toEqual(first);
    const prompts = () =>
      (created[0]?.requests ?? []).filter((one) => one.method === "prompt").length;
    expect(prompts()).toBe(1);
    // Another message, with its own id, goes.
    await send("two", "send-bbbbbbbb");
    expect(prompts()).toBe(2);
  });

  test("requests sent beside an open by the chat's id wait for it, so a page opens in one round trip (host.open-early)", async () => {
    const created: FakeChatHost[] = [];
    const base = context(created);
    let resolve: () => void = () => undefined;
    const resolving = new Promise<void>((done) => {
      resolve = done;
    });
    // The open is held where it finds the chat's file, before it holds the chat.
    const runtimeContext: A0PortContext = {
      ...base,
      resolveThread: async (threadId, signal) => {
        await resolving;
        return base.resolveThread(threadId, signal);
      },
    };
    const handlers = handlersFor(runtimeContext);
    const opening = getHandler(handlers, "open")(
      { threadId: authorityThread },
      call("one"),
    ) as Promise<{ threadId: ThreadId }>;
    const state = getHandler(handlers, "request")(
      request(authorityThread, "get_state"),
      call("one"),
    ) as Promise<unknown>;
    const options = getHandler(handlers, "setEventOptions")(
      { threadId: authorityThread, messageUpdates: "delta" },
      call("one"),
    ) as Promise<unknown>;
    const dialogs = getHandler(handlers, "openRequests")(
      { threadId: authorityThread },
      call("one"),
    ) as Promise<unknown>;
    const agents = getHandler(handlers, "setSubagentSubscription")(
      { threadId: authorityThread, level: "progress" },
      call("one"),
    ) as Promise<unknown>;
    await ticks();
    resolve();
    expect((await opening).threadId).toBe(authorityThread);
    expect(await state).toEqual(expect.objectContaining({}));
    expect(await options).toEqual(expect.objectContaining({}));
    expect(await dialogs).toEqual([]);
    expect(await agents).toEqual(expect.objectContaining({}));
    expect(created).toHaveLength(1);
  });

  test("a message sent a moment before its page opens the chat again, in a server that has it no more, waits for the start", async () => {
    const created: FakeChatHost[] = [];
    const base = context(created, undefined, { holdHello: true });
    // The message's look for another omp that has the chat lasts until the open has begun to start one.
    const looks = Promise.withResolvers<void>();
    let looked = false;
    const handlers = handlersFor({
      ...base,
      resolveThread: async (threadId, signal) => {
        if (!looked) {
          looked = true;
          await looks.promise;
        }
        return base.resolveThread(threadId, signal);
      },
    });
    const sent = Promise.resolve(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "typed offline" }),
        call("one"),
      ),
    );
    await until(() => looked);
    const opening = getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    // Neither fails before the other is looked at.
    const both = Promise.all([sent, opening]);
    both.catch(() => undefined);
    await until(() => created[0]?.status === "running");
    looks.resolve();
    await ticks(30);
    created[0]?.sendHello();
    await both;
    expect(paramsOf(created[0], "prompt")).toEqual([{ text: "typed offline" }]);
    expect(created[0]?.methods.indexOf("get_state")).toBeLessThan(
      created[0]?.methods.indexOf("prompt") ?? -1,
    );
  });

  test("a page that opens a chat whose program still stops for the page before it is answered, and so is what it asks beside", async () => {
    const created: FakeChatHost[] = [];
    const exit = Promise.withResolvers<void>();
    const base = context(created, undefined, { holdHello: true });
    const runtime = createA0Runtime(base);
    const chatPort = runtime.registrations[0];
    if (chatPort === undefined) throw new Error("missing registration");
    const handlers = chatPort.handlers as HandlerSet;
    const opens = (page: string, signal?: AbortSignal) =>
      Promise.resolve(
        getHandler(handlers, "open")({ threadId: authorityThread }, call(page, signal)),
      );
    // The first page goes while the chat's program starts, and takes the start with it.
    const left = new AbortController();
    const first = opens("first", left.signal).catch((error: unknown) => error);
    await until(() => created.length === 1);
    const started = created[0];
    if (started === undefined) throw new Error("no host was started");
    started.stopGate = exit.promise;
    left.abort();
    await chatPort.onConnectionClosed?.("first");
    started.sendHello();
    await until(() => base.processRegistry.isStopping(authorityThread));
    const second = opens("second");
    const dialogs = Promise.resolve(
      getHandler(handlers, "openRequests")({ threadId: authorityThread }, call("second")),
    ).catch((error: unknown) => error);
    await ticks();
    exit.resolve();
    expect(await first).toBeInstanceOf(AppFailure);
    await until(() => created.length === 2);
    created[1]?.sendHello();
    expect(await second).toMatchObject({ threadId: authorityThread });
    expect(await dialogs).toEqual([]);
  });

  test("an open of a chat the app already runs under another key is not refused, though its lease reads held", async () => {
    const created: FakeChatHost[] = [];
    const probed: string[] = [];
    let ownOmpRunning = false;
    const handlers = handlersFor({
      ...context(created),
      harnesses: ompStandIn({
        heldElsewhere: async ({ id }) => {
          probed.push(id);
          return ownOmpRunning ? "yes" : "no";
        },
      }),
    });
    const open = getHandler(handlers, "open");
    await open({ threadId: authorityThread }, call("first"));
    // The app's own host runs this chat now, so its lease reads held. A second key for the same file is not another omp.
    ownOmpRunning = true;
    const otherThread = ThreadId.parse("omp-session-other");
    const outcome = await Promise.resolve(open({ threadId: otherThread }, call("second"))).then(
      () => undefined,
      (error: unknown) => error,
    );
    const message = outcome instanceof AppFailure ? outcome.appError.message : undefined;
    // The second open started its own host: the refusal did not stop it, and the lease was never asked about it.
    expect(created).toHaveLength(2);
    expect(message).not.toBe(
      "This chat is open outside the app, for example in a terminal. Close it there, then open it here.",
    );
    expect(probed).toEqual([authorityThread]);
  });

  test("two devices that open a chat at once share it: each event is told once", async () => {
    const created: FakeChatHost[] = [];
    const looked = Promise.withResolvers<"no">();
    let looking = 0;
    const heldElsewhere = () => {
      looking += 1;
      return looked.promise;
    };
    const runtimeContext = { ...context(created), harnesses: ompStandIn({ heldElsewhere }) };
    const open = getHandler(handlersFor(runtimeContext), "open");
    const both = ["phone", "desktop"].map((device) =>
      open({ threadId: authorityThread }, call(device)),
    );
    // Both are past every other wait, so neither finds the chat already opened by the other.
    await until(() => looking === 2);
    looked.resolve("no");
    await Promise.all(both);
    created[0]?.emitEvent({ type: "agent_start" });
    await ticks();
    const told = replayed(runtimeContext, authorityThread).filter(
      (payload) => payloadKind(payload) === "event",
    );
    expect(told).toEqual([{ kind: "event", event: { type: "agent_start" } }]);
    expect(created).toHaveLength(1);
  });

  test("a running reply told again to a server that takes its chat over replaces the pieces that came just before", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    await getHandler(handlersFor(runtimeContext), "open")(
      { threadId: authorityThread },
      call("one"),
    );
    const host = created[0];
    const message = (text: string) => ({
      role: "assistant",
      content: text === "" ? [] : [{ type: "text", text }],
      timestamp: 1_000,
    });
    const piece = (delta: string) => ({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta },
    });
    const told = [
      piece("One"),
      { type: "agent_start" },
      { type: "message_start", messageId: "msg-1", message: message("One") },
      piece(" two."),
    ];
    for (const each of told) host?.emitEvent(each as never);
    await ticks();
    const events = replayed(runtimeContext, authorityThread).flatMap((payload) =>
      payloadKind(payload) === "event" ? [(payload as { readonly event: unknown }).event] : [],
    );
    expect(events).toEqual(told.slice(1));
    await runtimeContext.processRegistry.closeAll();
  });

  test("a page that joins a chat another page began to open and gave up hears what happens in it", async () => {
    for (const how of ["the page went", "another chat was picked, then this one again"]) {
      const created: FakeChatHost[] = [];
      const runtimeContext = context(created, undefined, { holdHello: true });
      const chatPort = createA0Runtime(runtimeContext).registrations[0];
      if (chatPort === undefined) throw new Error("missing registration");
      const open = (page: string, signal?: AbortSignal) =>
        Promise.resolve(
          getHandler(chatPort.handlers as HandlerSet, "open")(
            { threadId: authorityThread },
            call(page, signal),
          ),
        );
      const left = new AbortController();
      const first = open("first", left.signal).catch((error: unknown) => error);
      await until(() => created.length === 1);
      left.abort();
      if (how === "the page went") await chatPort.onConnectionClosed?.("first");
      const second = open(how === "the page went" ? "second" : "first");
      await ticks();
      created[0]?.sendHello();
      expect(await first).toBeInstanceOf(AppFailure);
      expect(await second).toMatchObject({ threadId: authorityThread });
      created[0]?.emitEvent({ type: "agent_start" });
      await ticks();
      const told = replayed(runtimeContext, authorityThread).filter(
        (payload) => payloadKind(payload) === "event",
      );
      expect(told).toEqual([{ kind: "event", event: { type: "agent_start" } }]);
      expect(created).toHaveLength(1);
    }
  });

  test("a chat whose program ended as two devices opened it is opened again with a new program", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created, undefined, { holdHello: true }));
    const open = (device: string) =>
      Promise.resolve(getHandler(handlers, "open")({ threadId: authorityThread }, call(device)));
    const both = ["phone", "desktop"].map((device) =>
      open(device).catch((error: unknown) => error),
    );
    await until(() => created.length === 1);
    await ticks();
    created[0]?.crash();
    for (const outcome of await Promise.all(both)) expect(outcome).toBeInstanceOf(AppFailure);
    const again = open("desktop");
    await until(() => created.length === 2);
    created[1]?.sendHello();
    expect(await again).toMatchObject({ threadId: authorityThread });
  });

  test("a chat is busy from agent_start until the host reports it settled, and a yielded run does not end it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    const busy = () => runtimeContext.processRegistry.busyOf(authorityThread);
    expect(busy()).toBe(false);

    process.emitEvent({ type: "agent_start" });
    expect(busy()).toBe(true);
    // The run yielded, but a queued message or background job can still wake the session: the chat stays busy.
    process.emitEvent({ type: "agent_end", messages: [] });
    expect(busy()).toBe(true);
    process.emitEvent({ type: "session_settled" });
    expect(busy()).toBe(false);

    process.emitEvent({ type: "agent_start" });
    process.emitEvent({
      type: "prompt_result",
      requestId: "1",
      agentInvoked: true,
      status: "completed",
      sessionSettled: true,
    });
    expect(busy()).toBe(false);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat is busy from the prompt while omp prepares its turn, so the list shows it, and not busy once omp refuses it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    const busy = () => runtimeContext.processRegistry.busyOf(authorityThread);
    const heard: boolean[] = [];
    const stop = runtimeContext.processRegistry.onBusyChange((id, isBusy) => {
      if (id === authorityThread) heard.push(isBusy);
    });

    // omp holds its answer while it prepares the turn: the chat is busy already, before omp's agent_start.
    const prepared = Promise.withResolvers<void>();
    process.holdPrompt = prepared.promise;
    const sent = getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "hi" }),
      call("one"),
    );
    await Bun.sleep(10);
    expect(busy()).toBe(true);
    expect(heard).toEqual([true]);
    process.emitEvent({ type: "agent_start" });
    prepared.resolve();
    expect(await sent).toEqual({ resultFollows: true });
    // The run started, then settled: the settle ends the mark, once.
    expect(busy()).toBe(false);
    expect(heard).toEqual([true, false]);

    // omp refuses the prompt: no run follows, and the mark goes again.
    process.holdPrompt = undefined;
    process.refuse.set("prompt", 1);
    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "again" }),
        call("one"),
      ),
    ).rejects.toThrow();
    expect(busy()).toBe(false);
    expect(heard).toEqual([true, false, true, false]);
    stop();
    await runtimeContext.processRegistry.closeAll();
  });

  test("a task waits for a chat in a turn, but a thread's notice with steer joins the turn at once", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const target = { kind: "chat", threadId: authorityThread } as const;

    host.extraState = { ...host.extraState, isStreaming: true };
    expect(await runtime.tasks.deliver(target, "a queued task")).toEqual({ outcome: "busy" });
    expect(await runtime.tasks.deliver(target, "the person's answer", { steer: true })).toEqual({
      outcome: "sent",
      threadId: authorityThread,
    });
    expect(paramsOf(host, "prompt")).toEqual([
      { text: "the person's answer", streamingBehavior: "steer" },
    ]);

    // No turn runs by the state read: the notice still goes as a steer, which omp starts a turn with when none runs
    // and queues when one started since the read (two notices told at once).
    host.extraState = { ...host.extraState, isStreaming: false };
    await runtime.tasks.deliver(target, "later", { steer: true, sendId: "task:1" });
    expect(paramsOf(host, "prompt").at(-1)).toEqual({
      text: "later",
      streamingBehavior: "steer",
      sendId: "task:1",
    });
    // Compacting: nothing joins, steer or not.
    host.extraState = { ...host.extraState, isCompacting: true };
    expect(await runtime.tasks.deliver(target, "x", { steer: true })).toEqual({ outcome: "busy" });
    await runtimeContext.processRegistry.closeAll();
  });

  test("a task that meets a reply that just began, or an omp that ends as it takes it, waits and does not fail", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const target = { kind: "chat", threadId: authorityThread } as const;

    host.refuse.set("prompt", 1);
    host.refusal = "agent_busy";
    expect(await runtime.tasks.deliver(target, "a queued task")).toEqual({ outcome: "busy" });

    host.holdPrompt = new Promise(() => undefined);
    const ending = runtime.tasks.deliver(target, "a queued task");
    await until(() => paramsOf(host, "prompt").length === 2);
    host.crash();
    expect(await ending).toMatchObject({ outcome: "shut" });
    await runtimeContext.processRegistry.closeAll();
  });

  /** An open chat with a notice waiting for it until it is told. */
  async function chatToTell(onCreate?: (process: FakeChatHost) => void) {
    const created: FakeChatHost[] = [];
    const waits = new Map([["n1", "The office is closed."]]);
    const runtimeContext: A0PortContext = {
      ...context(created, undefined, onCreate === undefined ? {} : { onCreate }),
      toTell: {
        waiting: () => [...waits].map(([id, text]) => ({ id, source: "broadcast", text })),
        told: (_chat, id) => void waits.delete(id),
      },
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const asks = (method: string, params: Record<string, unknown>) =>
      getHandler(handlers, "request")(request(authorityThread, method, params), call("one"));
    return {
      created,
      host,
      waits,
      runtime,
      asks,
      says: (text: string) => asks("prompt", { text }),
      end: () => runtimeContext.processRegistry.closeAll(),
    };
  }

  test("what a chat is to be told stands before the message its next turn begins with, once, and never before a slash command", async () => {
    const { host, says, asks, runtime, waits, end } = await chatToTell();
    await says("/retry");
    expect(host.methods).not.toContain("leave_notice");
    await says("Go on.");
    expect(host.methods.slice(-2)).toEqual(["leave_notice", "prompt"]);
    const notice = { id: "n1", source: "broadcast", text: "The office is closed." };
    expect(paramsOf(host, "leave_notice")).toEqual([notice]);
    await says("And on.");
    expect(paramsOf(host, "leave_notice")).toHaveLength(1);
    // A queued task's message begins a turn too.
    waits.set("n2", "It is open again.");
    const target = { kind: "chat", threadId: authorityThread } as const;
    await runtime.tasks.deliver(target, "a queued task");
    expect(host.methods.slice(-2)).toEqual(["leave_notice", "prompt"]);
    // No page puts one there: it would read as the app's.
    await expect(asks("leave_notice", { ...notice, id: "n3" })).rejects.toThrow("Only the app");
    expect(paramsOf(host, "leave_notice")).toHaveLength(2);
    await end();
  });

  test("a persistent agent's program is told to summarise itself in a quiet hour, and the server hears when it did", async () => {
    const created: FakeChatHost[] = [];
    let above: number | null = null;
    const asleep: boolean[] = [];
    const runtimeContext: A0PortContext = {
      ...context(created),
      persistent: {
        quietSummary: () => ({ above }),
        setAsleep: (_chat, is) => void asleep.push(is),
        moved: () => undefined,
        agentCall: async () => ({ content: [] }),
      },
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    const open = () =>
      getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await open();
    const [host] = created;
    if (host === undefined) throw new Error("missing fake host");
    // A normal chat is told nothing: its program does nothing by itself.
    await ticks();
    expect(paramsOf(host, "summarise_when_quiet")).toEqual([]);
    above = 150_000;
    runtime.persistentChanged(authorityThread);
    runtime.persistentChanged(authorityThread);
    await ticks();
    expect(paramsOf(host, "summarise_when_quiet")).toEqual([{ above }]);
    // One the person asks for, or one that came to nothing, leaves the chat as awake as it was.
    const summary = { result: { summary: "All of it." }, aborted: false, willRetry: false };
    const summarised = (reason: string, end: Record<string, unknown>) => {
      host.emitEvent({ type: "auto_compaction_start", reason, action: "remote" });
      host.emitEvent({ type: "auto_compaction_end", action: "remote", ...end });
    };
    summarised("threshold", summary);
    summarised("idle", { result: undefined, aborted: false, willRetry: false });
    summarised("idle", { ...summary, aborted: true });
    expect(asleep).toEqual([]);
    summarised("idle", summary);
    expect(asleep).toEqual([true]);
    host.emitEvent({ type: "agent_start" });
    expect(asleep).toEqual([true, false]);
    // No page sets it: which chats are persistent agents does.
    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "summarise_when_quiet", { above: 1 }),
        call("one"),
      ),
    ).rejects.toThrow("Only the app");
    above = null;
    runtime.persistentChanged(authorityThread);
    await ticks();
    expect(paramsOf(host, "summarise_when_quiet")).toEqual([{ above: 150_000 }, { above: null }]);
    // A program that starts anew is told again.
    above = 150_000;
    host.crash();
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "Go on." }),
      call("one"),
    );
    await until(() => paramsOf(created[1], "summarise_when_quiet").length > 0);
    expect(paramsOf(created[1], "summarise_when_quiet")).toEqual([{ above }]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat at work is told in its turn, and a message sent meanwhile does not wait for that", async () => {
    const { host, says, runtime, waits, end } = await chatToTell();
    const read = Promise.withResolvers<void>();
    host.holdNotice = read.promise;
    // A turn that omp began by itself.
    host.emitEvent({ type: "agent_start" });
    await until(() => host.methods.includes("leave_notice"));
    host.extraState = { ...host.extraState, isStreaming: true };
    await says("Look at the tests too.");
    expect(paramsOf(host, "prompt")).toEqual([{ text: "Look at the tests too." }]);
    // It is told once, and has it only once it has read it.
    host.emitEvent({ type: "agent_start" });
    runtime.tellAtWork();
    await ticks();
    expect(paramsOf(host, "leave_notice")).toHaveLength(1);
    expect([...waits.keys()]).toEqual(["n1"]);
    read.resolve();
    await until(() => waits.size === 0);
    waits.set("n2", "It is open again.");
    runtime.tellAtWork();
    await until(() => waits.size === 0);
    expect(paramsOf(host, "leave_notice").map(({ id }) => id)).toEqual(["n1", "n2"]);
    // At rest it waits for the next turn.
    host.emitEvent({ type: "session_settled" });
    waits.set("n3", "And closed.");
    runtime.tellAtWork();
    await ticks();
    expect([...waits.keys()]).toEqual(["n3"]);
    await end();
  });

  test("messages and a Stop reach the chat in the order they were sent, also while it is told something first", async () => {
    const { host, says, asks, end } = await chatToTell();
    const read = Promise.withResolvers<void>();
    host.holdNotice = read.promise;
    const first = says("Look at the tests.");
    await until(() => host.methods.includes("leave_notice"));
    const later = [says("And the notes."), asks("abort", {}), says("Only the notes.")];
    await ticks();
    read.resolve();
    await Promise.all([first, ...later]);
    const got = host.requests.filter(({ method }) => method === "prompt" || method === "abort");
    expect(got.map(({ method, params }) => params.text ?? method)).toEqual([
      "Look at the tests.",
      "And the notes.",
      "abort",
      "Only the notes.",
    ]);
    await end();
  });

  test("a chat whose omp ended before it read what it was told is told again with its next turn", async () => {
    const { created, host, says, waits, end } = await chatToTell();
    host.holdNotice = new Promise(() => undefined);
    host.emitEvent({ type: "agent_start" });
    await until(() => host.methods.includes("leave_notice"));
    host.crash();
    await says("Are you there?");
    expect(created).toHaveLength(2);
    expect(paramsOf(created[1], "leave_notice").map(({ id }) => id)).toEqual(["n1"]);
    expect(waits.size).toBe(0);
    await end();
  });

  test("a chat program from before is told by a message into the turn that runs, and is never woken for it", async () => {
    const { host, says, runtime, waits, end } = await chatToTell((process) => {
      process.answers = CHAT_HOST_METHODS.filter((method) => method !== "leave_notice");
    });
    runtime.tellAtWork();
    await says("Go on.");
    expect(paramsOf(host, "prompt")).toEqual([{ text: "Go on." }]);
    host.emitEvent({ type: "agent_start" });
    await until(() => waits.size === 0);
    expect(paramsOf(host, "prompt").at(-1)).toEqual({
      text: '<app-notice source="broadcast">\nThe office is closed.\n</app-notice>',
      streamingBehavior: "steer",
    });
    expect(host.methods).not.toContain("leave_notice");
    await end();
  });

  test("a message and a request for a chat whose host is still starting wait for it, and are not lost", async () => {
    const created: FakeChatHost[] = [];
    const starting = Promise.withResolvers<void>();
    const spawned = Promise.withResolvers<FakeChatHost>();
    const runtimeContext = context(created, undefined, {
      startGate: starting.promise,
      onCreate: (process) => spawned.resolve(process),
    });
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    const opened = getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const host = await spawned.promise;
    await ticks();
    const target = { kind: "chat", threadId: authorityThread } as const;
    const told = runtime.tasks.deliver(target, "the person's answer", { steer: true });
    const state = getHandler(handlers, "request")(
      request(authorityThread, "get_state"),
      call("two"),
    ) as Promise<unknown>;
    await ticks();
    expect(host.requests).toEqual([]);

    starting.resolve();
    expect(await told).toEqual({ outcome: "sent", threadId: authorityThread });
    expect(await state).toEqual(expect.objectContaining({}));
    await opened;
    expect(paramsOf(host, "prompt")).toEqual([
      { text: "the person's answer", streamingBehavior: "steer" },
    ]);
    expect(created).toHaveLength(1);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a message whose chat's host ends before it was sent waits for the next look", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    host.exitOnWrite = true;
    const target = { kind: "chat", threadId: authorityThread } as const;
    expect(await runtime.tasks.deliver(target, "later", { steer: true })).toEqual({
      outcome: "busy",
    });
    expect(paramsOf(host, "prompt")).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat's pause, as its host reports it, is kept by the registry for the chat list", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    const paused = () => runtimeContext.processRegistry.pausedIn(folder);
    expect(paused()).toEqual([]);

    process.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    expect(paused()).toEqual([{ id: authorityThread, pausedAt: 1_000 }]);
    process.emitEvent({ type: "pause_changed", pausedAt: null });
    expect(paused()).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });

  describe("a `!` run in the chat's host", () => {
    /** Opens a chat, so the shell events it publishes can be read from its replay. */
    async function openChat() {
      const created: FakeChatHost[] = [];
      const runtimeContext = context(created);
      const handlers = handlersFor(runtimeContext);
      const opened = (await getHandler(handlers, "open")(
        { folderPath: folder, start: "new" },
        call("one"),
      )) as { threadId: ThreadId };
      const process = created[0];
      if (process === undefined) throw new Error("missing fake host");
      const shellEvents = (): unknown[] =>
        replayed(runtimeContext, opened.threadId).filter(
          (payload) => payloadKind(payload) === "shell",
        );
      const run = (command: string) =>
        getHandler(handlers, "request")(request(opened.threadId, "bash", { command }), call("one"));
      return { runtimeContext, threadId: opened.threadId, process, shellEvents, run };
    }

    test("is announced as running, then ended with the host's answer, to the chat's viewers, and the chat is not busy", async () => {
      const { runtimeContext, threadId, process, shellEvents, run } = await openChat();
      let finishCommand: () => void = () => undefined;
      process.holdBash = new Promise<void>((resolve) => {
        finishCommand = resolve;
      });
      const command = "sleep 12; echo b1-late";
      const running = run(command);
      await ticks();
      expect(shellEvents()).toEqual([
        expect.objectContaining({
          kind: "shell",
          method: "bash",
          status: "running",
          input: command,
        }),
      ]);
      // A `!` run is not a turn: the chat stays not busy, so the turn's stop and queue choices do not change.
      expect(runtimeContext.processRegistry.busyOf(threadId)).toBe(false);

      finishCommand();
      await expect(running).resolves.toMatchObject({ output: "hi\n", exitCode: 0 });
      expect(shellEvents()).toEqual([
        expect.objectContaining({ status: "running", input: command }),
        expect.objectContaining({
          status: "ended",
          input: command,
          result: { output: "hi\n", exitCode: 0, cancelled: false, truncated: false },
        }),
      ]);
      await runtimeContext.processRegistry.closeAll();
    });

    test("a run that fails ends without a result, so no viewer shows output the host never gave", async () => {
      const { runtimeContext, process, shellEvents, run } = await openChat();
      process.failBash = true;
      await expect(run("sleep 1")).rejects.toMatchObject({ appError: { code: "omp_error" } });
      const events = shellEvents();
      expect(events).toEqual([
        expect.objectContaining({ status: "running", input: "sleep 1" }),
        expect.objectContaining({ status: "ended", input: "sleep 1" }),
      ]);
      expect(events[1]).not.toHaveProperty("result");
      await runtimeContext.processRegistry.closeAll();
    });
  });

  describe("New chat when omp restored the last conversation (autoResume)", () => {
    const open = (handlers: HandlerSet, start: "new" | "latest") =>
      getHandler(handlers, "open")({ folderPath: folder, start }, call("one"));
    const methodsOf = (process: FakeChatHost | undefined): string[] => {
      if (process === undefined) throw new Error("missing fake host");
      return process.methods;
    };
    const restored = { messageCount: 4 };
    const restoredEvent = { type: "session_settled" };

    test("asks the host for a fresh session and keeps the restored conversation off the stream", async () => {
      const created: FakeChatHost[] = [];
      const runtimeContext = context(created, undefined, {
        extraState: restored,
        startupEvents: [restoredEvent],
      });
      const handlers = handlersFor(runtimeContext);
      const opened = (await open(handlers, "new")) as { threadId: ThreadId };

      const methods = methodsOf(created[0]);
      const askedAt = methods.indexOf("new_session");
      expect(methods.filter((method) => method === "new_session")).toHaveLength(1);
      expect(methods.indexOf("get_state")).toBeLessThan(askedAt);
      expect(methods.slice(askedAt + 1)).toContain("get_state");
      expect(JSON.stringify(replayed(runtimeContext, opened.threadId))).not.toContain(
        "session_settled",
      );
      await runtimeContext.processRegistry.closeAll();
    });

    test("does not ask for a fresh session when the host opened an empty one", async () => {
      const created: FakeChatHost[] = [];
      const runtimeContext = context(created, undefined, {
        extraState: { messageCount: 0 },
        startupEvents: [restoredEvent],
      });
      const handlers = handlersFor(runtimeContext);
      const opened = (await open(handlers, "new")) as { threadId: ThreadId };

      expect(methodsOf(created[0])).not.toContain("new_session");
      expect(JSON.stringify(replayed(runtimeContext, opened.threadId))).toContain(
        "session_settled",
      );
      await runtimeContext.processRegistry.closeAll();
    });

    test("leaves the conversation alone when the person asked for the latest one", async () => {
      const created: FakeChatHost[] = [];
      const runtimeContext = context(created, undefined, { extraState: restored });
      const handlers = handlersFor(runtimeContext);
      await open(handlers, "latest");

      expect(methodsOf(created[0])).not.toContain("new_session");
      await runtimeContext.processRegistry.closeAll();
    });

    test("fails the open as cancelled when the host refuses the fresh session", async () => {
      const created: FakeChatHost[] = [];
      const runtimeContext = context(created, undefined, {
        extraState: restored,
        cancelNewSession: true,
      });
      const handlers = handlersFor(runtimeContext);

      await expect(open(handlers, "new")).rejects.toMatchObject({
        appError: { code: "cancelled", retryable: false },
      });
      await runtimeContext.processRegistry.closeAll();
    });
  });

  test("uses --continue for latest and --resume for an existing chat", async () => {
    const latestCreated: FakeChatHost[] = [];
    const latestHandlers = handlersFor(context(latestCreated));
    await getHandler(latestHandlers, "open")(
      { folderPath: folder, start: "latest" },
      call("latest"),
    );
    expect(latestCreated[0]?.args).toEqual(["--continue"]);

    const resumeCreated: FakeChatHost[] = [];
    const checkedFiles: SessionFilePath[] = [];
    const resumeHandlers = handlersFor({
      ...context(resumeCreated),
      sessionFileExists: async (sessionFile) => {
        checkedFiles.push(sessionFile);
        return true;
      },
    });
    await getHandler(resumeHandlers, "open")({ threadId: authorityThread }, call("resume"));
    expect(checkedFiles).toEqual([authorityFile]);
    expect(resumeCreated[0]?.args).toEqual(["--resume", authorityFile]);
  });

  test("opening a chat with a model the person picked passes it to omp as --model", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")(
      { threadId: authorityThread, model: { provider: "fake", modelId: "fake-model" } },
      call("picked"),
    );
    expect(created[0]?.args).toEqual(["--resume", authorityFile, "--model", "fake/fake-model"]);
  });

  test("a host that stops at start because a saved model is gone fails the open as model_unavailable, in plain words", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      processRegistry: registryKeeping(created, (process) => {
        process.startFailure = new AppFailure({
          code: "omp_exited",
          message: "omp exited (exit code 1): at async Rg (/$bunfs/root/omp-linux-x64:636241:19)",
          retryable: true,
        });
        process.stderr = [
          `636980 |       throw new Error(\`Could not restore model \${Ct[0]}\`);`,
          "                     ^",
          "error: Could not restore model fake/gone-model",
          "      at a8u (/$bunfs/root/omp-linux-x64:636980:13)",
          "",
        ].join("\n");
      }),
    });
    const failure = await Promise.resolve(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("saved")),
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    if (!(failure instanceof AppFailure)) throw new Error("expected an AppFailure");
    expect(failure.appError).toEqual({
      code: "model_unavailable",
      message:
        "This chat used fake/gone-model, which is no longer available. Select another model to open the chat.",
      retryable: false,
    });
  });

  test("a chat whose host exits as it opens opens again with a fresh host, not the exited one", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      processRegistry: registryKeeping(created, (process) => {
        // The first host starts, then exits on its first request, as one that dies while the chat opens does. The
        // retry must start a new host; it must not reuse the one that exited.
        if (created.length === 0) {
          process.exitOnWrite = true;
          process.stderr = "error: Could not restore model fake/gone-model\n";
        }
      }),
    });
    await expect(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("saved")),
    ).rejects.toMatchObject({ appError: { code: "model_unavailable" } });

    await getHandler(handlers, "open")(
      { threadId: authorityThread, model: { provider: "fake", modelId: "fake-model" } },
      call("saved"),
    );

    expect(created).toHaveLength(2);
    expect(created[1]?.args).toEqual(["--resume", authorityFile, "--model", "fake/fake-model"]);
  });

  test("a chat opened with a model the person picked starts its host with that model again after a crash", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")(
      { threadId: authorityThread, model: { provider: "fake", modelId: "fake-model" } },
      call("picked"),
    );
    const crashed = created[0];
    if (crashed === undefined) throw new Error("missing fake host");
    crashed.crash();
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "after the crash" }),
      call("picked"),
    );
    const revived = created[1];
    if (revived === undefined) throw new Error("the host was not started again");
    expect(revived.args).toEqual(["--resume", authorityFile, "--model", "fake/fake-model"]);
  });

  test("a second connection that asks for the newest chat is refused in plain words, and the first viewer keeps its host", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));

    await expect(
      getHandler(handlers, "open")({ folderPath: folder, start: "latest" }, call("two")),
    ).rejects.toMatchObject({
      appError: { code: "conflict", message: expect.stringContaining("another tab or window") },
    });
    expect(runtimeContext.processRegistry.get(authorityThread)).toBe(created[0]);
  });

  test("a refused open of the newest chat starts no second host, so nothing is written to the chat", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext: A0PortContext = {
      ...context(created),
      latestThread: async () => ({ threadId: authorityThread, sessionFile: authorityFile }),
    };
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));

    await expect(
      getHandler(handlers, "open")({ folderPath: folder, start: "latest" }, call("two")),
    ).rejects.toMatchObject({
      appError: { code: "conflict", message: expect.stringContaining("another tab or window") },
    });
    expect(created).toHaveLength(1);
    expect(runtimeContext.processRegistry.get(authorityThread)).toBe(created[0]);
  });

  test("a latest open whose newest chat nobody holds still starts its host with --continue", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      latestThread: async () => ({ threadId: authorityThread, sessionFile: authorityFile }),
    });

    await getHandler(handlers, "open")({ folderPath: folder, start: "latest" }, call("one"));
    expect(created).toHaveLength(1);
    expect(created[0]?.args).toEqual(["--continue"]);
  });

  describe("a chat of another harness", () => {
    const opened = async (
      args: Record<string, unknown>,
      overrides: Partial<A0PortContext> = {},
    ): Promise<{ created: FakeChatHost[]; answer: unknown }> => {
      const created: FakeChatHost[] = [];
      const handlers = handlersFor({
        ...context(created),
        harnesses: new Harnesses(harnessStandIn("omp"), [harnessStandIn("echo")]),
        ...overrides,
      });
      const answer = await getHandler(handlers, "open")({ folderPath: folder, ...args }, call("a"));
      await ticks(20);
      return { created, answer };
    };

    test("is started on that one, and named to an app that asks alone", async () => {
      const asked = await opened({ start: "new", harness: "echo", harnesses: true });
      expect(asked.created.map(({ harness }) => harness)).toEqual(["echo"]);
      expect(asked.answer).toMatchObject({ threadId: authorityThread, harness: "echo" });
      // An app from before would refuse an answer with a field it does not know.
      expect((await opened({ start: "new", harness: "echo" })).answer).not.toHaveProperty(
        "harness",
      );
    });

    test("omp's own is named by leaving it out", async () => {
      for (const args of [{}, { harness: "omp" }]) {
        const { created, answer } = await opened({ start: "new", ...args, harnesses: true });
        expect(created.map(({ harness }) => harness)).toEqual([undefined]);
        expect(answer).not.toHaveProperty("harness");
      }
    });

    test("takes no new chat of omp's kept ready, and has none made", async () => {
      const ready = { newChatsReady: true, spareTimer: firingTimer() };
      const { created } = await opened({ start: "new", harness: "echo" }, ready);
      // omp's, which the launch folder has ready from the start on, stays for the next new chat of omp's.
      expect(created.map(({ harness, status }) => [harness, status])).toEqual([
        [undefined, "running"],
        ["echo", "running"],
      ]);
    });

    test("the newest one is that harness's, and its program is told which file it is", async () => {
      const looked: (string | undefined)[] = [];
      const { created } = await opened(
        { start: "latest", harness: "echo" },
        {
          latestThread: async (_folder, harness) => {
            looked.push(harness);
            return { threadId: authorityThread, sessionFile: authorityFile };
          },
        },
      );
      expect(looked).toEqual(["echo"]);
      expect(created[0]).toMatchObject({ harness: "echo", threadId: authorityThread });
      expect(created[0]?.args).toEqual(["--resume", authorityFile]);
      // With none there it is a new one.
      const fresh = await opened({ start: "latest", harness: "echo" });
      expect(fresh.created[0]?.args).toEqual([]);
    });

    test("one whose program ends as it starts is told in its last words, not as what omp would lack", async () => {
      const failing = (stderr: string): Promise<unknown> => {
        const processRegistry = registryKeeping([], (process) => {
          process.startFailure = new AppFailure({
            code: "omp_exited",
            message: "exited",
            retryable: true,
          });
          process.stderr = stderr;
        });
        return opened({ start: "new", harness: "echo" }, { processRegistry }).catch(
          (error: AppFailure) => error.appError,
        );
      };
      const stopped = {
        code: "omp_exited",
        message: "The chat's program stopped while it was starting",
        retryable: true,
      };
      expect(await failing("loading\nError: No API key for echo\n")).toEqual({
        ...stopped,
        message: `${stopped.message}. Error: No API key for echo.`,
      });
      expect(await failing("")).toEqual({ ...stopped, message: `${stopped.message}. Try again.` });
    });

    test("one this server does not have is refused in words", async () => {
      await expect(opened({ start: "new", harness: "other" })).rejects.toMatchObject({
        appError: { code: "invalid_args", message: expect.stringContaining('no "other"') },
      });
    });
  });

  test("refuses a host that opened another chat than the one asked for, and stops it", async () => {
    const created: FakeChatHost[] = [];
    const mismatch = { threadId: ThreadId.parse("omp-other-session"), sessionFile: authorityFile };
    const handlers = handlersFor(context(created, mismatch));

    await expect(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("mismatch")),
    ).rejects.toMatchObject({ appError: { code: "conflict" } });
    expect(created[0]?.status).toBe("stopped");
  });

  test("reports an unknown chat id as not_found before starting a host", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({ ...context(created), resolveThread: async () => undefined });

    await expect(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("unknown")),
    ).rejects.toMatchObject({ appError: { code: "not_found", notFoundReason: "chat_gone" } });
    expect(created).toHaveLength(0);
  });

  test("starts no host when the chat's session file is missing", async () => {
    const created: FakeChatHost[] = [];
    const missingFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/deleted.jsonl"));
    const missingContext: A0PortContext = {
      ...context(created),
      resolveThread: async (threadId) => ({ ...bootstrap, threadId, sessionFile: missingFile }),
      sessionFileExists: async (sessionFile) => sessionFile !== missingFile,
    };
    const handlers = handlersFor(missingContext);

    await expect(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("missing-file")),
    ).rejects.toMatchObject({
      appError: {
        code: "not_found",
        message: `The chat's file ${missingFile} does not exist`,
        notFoundReason: "chat_gone",
      },
    });
    expect(created).toHaveLength(0);
    expect(missingContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("starts no host for a chat that another page deleted while it was being opened", async () => {
    const created: FakeChatHost[] = [];
    const looksAtLease = Promise.withResolvers<"no">();
    let isGone = false;
    const deletedMeanwhile: A0PortContext = {
      ...context(created),
      harnesses: ompStandIn({ heldElsewhere: () => looksAtLease.promise }),
      sessionFileGone: (sessionFile) => sessionFile === authorityFile && isGone,
    };
    const handlers = handlersFor(deletedMeanwhile);

    const opened = getHandler(handlers, "open")({ threadId: authorityThread }, call("late"));
    await Bun.sleep(1);
    isGone = true;
    looksAtLease.resolve("no");

    await expect(opened).rejects.toMatchObject({
      appError: { code: "not_found", notFoundReason: "chat_gone" },
    });
    expect(created).toHaveLength(0);
    expect(deletedMeanwhile.processRegistry.has(authorityThread)).toBe(false);
  });

  test("a host that stops while it opens a chat that exists fails as not_found without the reason that says the chat is gone", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      processRegistry: registryKeeping(created, (process) => {
        process.startFailure = new AppFailure({
          code: "omp_exited",
          message: "omp exited (exit code 1)",
          retryable: true,
        });
      }),
    });
    const failure = await Promise.resolve(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("exits")),
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    if (!(failure instanceof AppFailure)) throw new Error("expected an AppFailure");
    expect(failure.appError.code).toBe("not_found");
    expect(failure.appError.notFoundReason).toBeUndefined();
  });

  test("two opens of one saved chat at the same moment start its host once", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));

    await Promise.all([
      getHandler(handlers, "open")({ threadId: authorityThread }, call("one")),
      getHandler(handlers, "open")({ threadId: authorityThread }, call("two")),
    ]);

    expect(created).toHaveLength(1);
    expect(created[0]?.args).toEqual(["--resume", authorityFile]);
  });

  test("two opens at the same moment of a chat whose file is gone both fail and start no host", async () => {
    const created: FakeChatHost[] = [];
    const missingFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/deleted-twice.jsonl"));
    const missingContext: A0PortContext = {
      ...context(created),
      resolveThread: async (threadId) => ({ ...bootstrap, threadId, sessionFile: missingFile }),
      sessionFileExists: async () => false,
    };
    const handlers = handlersFor(missingContext);

    const settled = await Promise.allSettled([
      getHandler(handlers, "open")({ threadId: authorityThread }, call("one")),
      getHandler(handlers, "open")({ threadId: authorityThread }, call("two")),
    ]);

    expect(settled.map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect(created).toHaveLength(0);
    expect(missingContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("an open cancelled while its session file is being checked starts no host", async () => {
    const created: FakeChatHost[] = [];
    const check = Promise.withResolvers<boolean>();
    const slowContext: A0PortContext = {
      ...context(created),
      sessionFileExists: () => check.promise,
    };
    const handlers = handlersFor(slowContext);
    const controller = new AbortController();
    const opened = getHandler(handlers, "open")(
      { threadId: authorityThread },
      call("tab", controller.signal),
    );

    controller.abort("connection_closed");
    check.resolve(true);

    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    expect(created).toHaveLength(0);
    expect(slowContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("an open cancelled after its host started stops that host, when no other view watches it", async () => {
    const created: FakeChatHost[] = [];
    const spawned = Promise.withResolvers<FakeChatHost>();
    const runtimeContext = context(created, undefined, {
      holdHello: true,
      onCreate: (process) => spawned.resolve(process),
    });
    const handlers = handlersFor(runtimeContext);
    const controller = new AbortController();
    const opened = getHandler(handlers, "open")(
      { threadId: authorityThread },
      call("tab", controller.signal),
    );
    // The host is spawned and has not said hello yet: a pick supersedes this open while it starts.
    const host = await spawned.promise;
    controller.abort("superseded");
    host.sendHello();

    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    expect(host.status).toBe("stopped");
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("an open cancelled as its host starts leaves one whose turn has begun running, for the next open", async () => {
    const created: FakeChatHost[] = [];
    const spawned = Promise.withResolvers<FakeChatHost>();
    const runtimeContext = context(created, undefined, {
      holdHello: true,
      onCreate: (process) => spawned.resolve(process),
    });
    const handlers = handlersFor(runtimeContext);
    const controller = new AbortController();
    const opened = getHandler(handlers, "open")(
      { threadId: authorityThread },
      call("tab", controller.signal),
    );
    const host = await spawned.promise;
    controller.abort("superseded");
    host.sendHello();
    host.emitEvent({ type: "agent_start" });
    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    expect(host.status).not.toBe("stopped");
    // It hears what it can do, which the program says once.
    const next = await getHandler(handlers, "open")({ threadId: authorityThread }, call("next"));
    expect(next).toMatchObject({ threadId: authorityThread, methods: host.answers });
    expect(created).toHaveLength(1);
  });

  test("an open cancelled after its host started leaves the host running for another view that opened the chat meanwhile", async () => {
    const created: FakeChatHost[] = [];
    const spawned = Promise.withResolvers<FakeChatHost>();
    const runtimeContext = context(created, undefined, {
      holdHello: true,
      onCreate: (process) => spawned.resolve(process),
    });
    const handlers = handlersFor(runtimeContext);
    const controller = new AbortController();
    const opened = getHandler(handlers, "open")(
      { threadId: authorityThread },
      call("tab", controller.signal),
    );
    const host = await spawned.promise;
    // Another tab opens the same chat while the host starts: it is a second view of that host.
    const other = getHandler(handlers, "open")({ threadId: authorityThread }, call("other"));
    await ticks();
    controller.abort("superseded");
    host.sendHello();

    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    // It hears what the chat can do, as the one that began the start would have.
    expect(await other).toMatchObject({ threadId: authorityThread, methods: host.answers });
    expect(host.status).not.toBe("stopped");
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(true);
  });

  test("moves with a branch: the new id opens the same host", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    const switchedThread = ThreadId.parse("omp-session-branched");
    const switchedFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/branched.jsonl"));
    process.nextIdentity = { threadId: switchedThread, sessionFile: switchedFile };

    await getHandler(handlers, "request")(
      request(authorityThread, "branch", { entryId: "entry-1" }),
      call("one"),
    );
    const reopened = (await getHandler(handlers, "open")(
      { threadId: switchedThread },
      call("two"),
    )) as { threadId: ThreadId; sessionFile: string };

    expect(reopened.threadId).toBe(switchedThread);
    expect(reopened.sessionFile).toBe(switchedFile);
    expect(created).toEqual([process]);
    process.emitEvent({ type: "agent_start" });
    expect(runtimeContext.replay.latestSeq(chatSessionEventStream(switchedThread))).toBeGreaterThan(
      0,
    );
  });

  test("a changed message goes on in the same chat for who listens, a fork and a new chat do not", async () => {
    const moves: boolean[] = [];
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      said: { sent: () => undefined, moved: (_from, _to, same) => void moves.push(same) },
    });
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    let at = authorityThread;
    for (const [method, params] of [
      ["branch", { entryId: "entry-1" }],
      ["new_session", {}],
    ] as const) {
      const [process] = created;
      if (process === undefined) throw new Error("missing fake host");
      const threadId = ThreadId.parse(`omp-session-${method}`);
      const sessionFile = SessionFilePath.parse(hostPath(`/workspace/a0-7/.omp/${method}.jsonl`));
      process.nextIdentity = { threadId, sessionFile };
      await getHandler(handlers, "request")(request(at, method, params), call("one"));
      at = threadId;
    }
    expect(moves).toEqual([true, false]);
  });

  test("after a branch the old id opens a fresh host on its original file, and the moved host keeps running", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const moved = created[0];
    if (moved === undefined) throw new Error("missing fake host");
    const switchedThread = ThreadId.parse("omp-session-branched");
    const switchedFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/branched.jsonl"));
    moved.nextIdentity = { threadId: switchedThread, sessionFile: switchedFile };
    await getHandler(handlers, "request")(
      request(authorityThread, "branch", { entryId: "entry-1" }),
      call("one"),
    );

    // Opening the old id resumes the original session file, whose chat is still on disk beside the branch.
    const original = (await getHandler(handlers, "open")(
      { threadId: authorityThread },
      call("two"),
    )) as { threadId: ThreadId; sessionFile: string };
    expect(original).toMatchObject({ threadId: authorityThread, sessionFile: authorityFile });
    expect(created).toHaveLength(2);
    expect(created[1]?.identity).toEqual({ threadId: authorityThread, sessionFile: authorityFile });

    // The branch keeps its own host, which nothing stopped; it still answers under its new id.
    expect(moved.status).toBe("running");
    const branch = (await getHandler(handlers, "open")(
      { threadId: switchedThread },
      call("two"),
    )) as { threadId: ThreadId; sessionFile: string };
    expect(branch).toMatchObject({ threadId: switchedThread, sessionFile: switchedFile });
    expect(created).toHaveLength(2);
    expect(
      await getHandler(handlers, "request")(request(switchedThread, "get_state"), call("two")),
    ).toMatchObject({ sessionId: switchedThread });
  });

  test("a moved chat tells the viewers still on the old id, and its events go on in the new stream", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const moved = created[0];
    if (moved === undefined) throw new Error("missing fake host");
    const switchedThread = ThreadId.parse("omp-session-branched");
    const switchedFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/branched.jsonl"));
    moved.nextIdentity = { threadId: switchedThread, sessionFile: switchedFile };
    const { replay } = runtimeContext;
    const oldStream = chatSessionEventStream(authorityThread);
    const newStream = chatSessionEventStream(switchedThread);
    const heard: unknown[] = [];
    const unsubscribe = replay.subscribe(oldStream, (frame) => {
      heard.push(frame.payload);
    });
    const beforeMove = replay.latestSeq(oldStream);

    await getHandler(handlers, "request")(
      request(authorityThread, "branch", { entryId: "entry-1" }),
      call("one"),
    );
    expect(heard).toEqual([{ kind: "moved", threadId: switchedThread, sessionFile: switchedFile }]);
    expect(replay.latestSeq(oldStream)).toBe(0);
    expect(replay.latestSeq(newStream)).toBe(beforeMove + 1);

    // The moved host's next event continues the new stream's numbering, not the old one's.
    moved.emitEvent({ type: "agent_start" });
    expect(replay.latestSeq(newStream)).toBe(beforeMove + 2);
    expect(heard).toHaveLength(1);

    // Opening the old id starts a new run on the old stream, which never replays the move.
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("two"));
    expect(JSON.stringify(replay.replay(oldStream, 0))).not.toContain(switchedThread);
    expect(moved.status).toBe("running");
    unsubscribe();
  });
});

describe("the chat session runtime: a chat omp moved to another file (omp 18.18)", () => {
  const scratch = join(globalThis.process.cwd(), ".data", `moved-chat-${crypto.randomUUID()}`);
  afterAll(async () => {
    await removeTree(scratch);
  });

  test("omp's notice of the move moves the chat here too: a view on the old id follows it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const heard: unknown[] = [];
    const unsubscribe = runtimeContext.replay.subscribe(
      chatSessionEventStream(authorityThread),
      (frame) => {
        heard.push(frame.payload);
      },
    );
    // A failure to save, of the same source, moves nothing.
    host.emitEvent({
      type: "notice",
      level: "error",
      message: "Could not save the session",
      source: "session-persistence",
    });
    await ticks();
    expect(heard.filter((payload) => payloadKind(payload) === "moved")).toEqual([]);
    const copyThread = ThreadId.parse("omp-session-moved");
    const copyFile = SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/moved.jsonl"));
    host.identity = { threadId: copyThread, sessionFile: copyFile };
    host.emitEvent({
      type: "notice",
      level: "warning",
      message: "Session moved to a new file",
      source: "session-persistence",
    });
    await ticks();
    expect(heard.filter((payload) => payloadKind(payload) === "moved")).toEqual([
      { kind: "moved", threadId: copyThread, sessionFile: copyFile },
    ]);
    // The old id still reaches the chat.
    expect(
      await getHandler(handlers, "request")(request(authorityThread, "get_state"), call("one")),
    ).toMatchObject({ sessionId: copyThread });
    unsubscribe();
  });

  test("opening the chat opens the copy omp moved it to, and a second open joins it", async () => {
    const files = join(scratch, "sessions");
    await mkdir(files, { recursive: true });
    const header = (id: string, at: string, continues?: string): string =>
      JSON.stringify({
        type: "session",
        version: 3,
        id,
        timestamp: at,
        cwd: folder,
        ...(continues === undefined ? {} : { parentSession: continues, continuationOf: continues }),
      });
    const message = (at: string): string =>
      JSON.stringify({ type: "message", id: at, timestamp: at, message: { role: "user" } });
    const oldFile = join(files, "2026-11-01T00-00-00-000Z_old-chat.jsonl");
    const copyFile = join(files, "2026-11-01T00-05-00-000Z_moved-chat.jsonl");
    await writeFile(
      oldFile,
      `${header("old-chat", "2026-11-01T00:00:00.000Z")}\n${message("2026-11-01T00:01:00.000Z")}\n`,
    );
    await writeFile(
      copyFile,
      `${header("moved-chat", "2026-11-01T00:05:00.000Z", "old-chat")}\n${message("2026-11-01T00:06:00.000Z")}\n`,
    );
    const created: FakeChatHost[] = [];
    const copy = {
      threadId: ThreadId.parse("moved-chat"),
      sessionFile: SessionFilePath.parse(hostPath(copyFile)),
    };
    const runtimeContext: A0PortContext = {
      ...context(created, copy),
      resolveThread: async (threadId) => ({
        ...bootstrap,
        threadId,
        sessionFile: SessionFilePath.parse(hostPath(oldFile)),
      }),
    };
    const handlers = handlersFor(runtimeContext);
    const opened = await getHandler(handlers, "open")(
      { threadId: ThreadId.parse("old-chat") },
      call("one"),
    );
    expect(opened).toMatchObject(copy);
    expect(created[0]?.args).toEqual(["--resume", copyFile]);
    const again = await getHandler(handlers, "open")(
      { threadId: ThreadId.parse("old-chat") },
      call("two"),
    );
    expect(again).toMatchObject(copy);
    expect(created).toHaveLength(1);
  });
});

describe("the chat session runtime: viewers and closes", () => {
  test("two viewers arbitrate the most detailed subagent subscription, and it is worked out again after a close", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("two"));
    await getHandler(handlers, "setSubagentSubscription")(
      { threadId: authorityThread, level: "progress" },
      call("one"),
    );
    await getHandler(handlers, "setSubagentSubscription")(
      { threadId: authorityThread, level: "events" },
      call("two"),
    );
    await getHandler(handlers, "close")({ threadId: authorityThread }, call("two"));

    expect(paramsOf(created[0], "set_subagent_subscription").map((params) => params.level)).toEqual(
      ["progress", "events", "progress"],
    );
  });

  test("closing a chat whose host is still starting resolves, and releases its viewer once", async () => {
    const created: FakeChatHost[] = [];
    const processRegistry = registryKeeping(created, (process) => {
      process.holdHello = true;
    });
    const releases = countReleases(processRegistry);
    const handlers = handlersFor({ ...context(created), processRegistry });
    const opening = Promise.resolve(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("one")),
    ).catch(() => undefined);
    await until(() => created[0]?.status === "running");

    await expect(
      getHandler(handlers, "close")({ threadId: authorityThread }, call("one")),
    ).resolves.toBeNull();
    expect(releases.count).toBe(1);

    created[0]?.sendHello();
    await opening;
  });

  test("closing a chat whose host crashed resolves, and releases its viewer once", async () => {
    const created: FakeChatHost[] = [];
    const processRegistry = registryKeeping(created);
    const releases = countReleases(processRegistry);
    const handlers = handlersFor({ ...context(created), processRegistry });
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    created[0]?.crash();

    await expect(
      getHandler(handlers, "close")({ threadId: authorityThread }, call("one")),
    ).resolves.toBeNull();
    expect(releases.count).toBe(1);
  });

  test("closing a tuned chat whose host crashed resolves, and releases its viewer once", async () => {
    const created: FakeChatHost[] = [];
    const processRegistry = registryKeeping(created);
    const releases = countReleases(processRegistry);
    const handlers = handlersFor({ ...context(created), processRegistry });
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    await getHandler(handlers, "setSubagentSubscription")(
      { threadId: authorityThread, level: "progress" },
      call("one"),
    );
    created[0]?.crash();

    await expect(
      getHandler(handlers, "close")({ threadId: authorityThread }, call("one")),
    ).resolves.toBeNull();
    expect(releases.count).toBe(1);
  });

  test("closing the last view of a ready chat sends its host no subscription or message-update change", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const sentBefore = created[0]?.requests.length ?? 0;

    await getHandler(handlers, "close")({ threadId: authorityThread }, call("one"));

    const changes = (created[0]?.requests ?? [])
      .slice(sentBefore)
      .filter(
        (item) =>
          item.method === "set_subagent_subscription" || item.method === "set_event_options",
      );
    expect(changes).toEqual([]);
  });

  test("merges host registrations by connection, and gives them to the restarted host", async () => {
    const created: FakeChatHost[] = [];
    const {
      processRegistry,
      registration: chatPort,
      open,
      handlers,
    } = runtimeWithIdleClose(created, 1_000);
    await open({ folderPath: folder, start: "new" }, call("one"));
    await open({ threadId: authorityThread }, call("two"));
    const send = getHandler(handlers, "request");
    const schemeOne = { scheme: "tabone", writable: false };
    const schemeTwo = { scheme: "tabtwo", writable: false };

    await expect(
      send(registration("set_host_tools", "owner-one", { tools: [toolOne] }), call("one")),
    ).resolves.toEqual({ toolNames: ["tab_one"] });
    await expect(
      send(registration("set_host_tools", "owner-two", { tools: [toolTwo] }), call("two")),
    ).resolves.toEqual({ toolNames: ["tab_two"] });
    await send(
      registration("set_host_uri_schemes", "owner-one", { schemes: [schemeOne] }),
      call("one"),
    );
    await send(
      registration("set_host_uri_schemes", "owner-two", { schemes: [schemeTwo] }),
      call("two"),
    );

    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    let process = created.at(-1);
    expect(process).not.toBe(created[0]);
    expect(paramsOf(process, "set_host_tools").at(-1)?.tools).toEqual([toolOne, toolTwo]);
    expect(paramsOf(process, "set_host_uri_schemes").at(-1)?.schemes).toEqual([
      schemeOne,
      schemeTwo,
    ]);

    await getHandler(handlers, "close")({ threadId: authorityThread }, call("one"));
    process = created.at(-1);
    expect(paramsOf(process, "set_host_tools").at(-1)?.tools).toEqual([toolTwo]);
    expect(paramsOf(process, "set_host_uri_schemes").at(-1)?.schemes).toEqual([schemeTwo]);

    await chatPort.onConnectionClosed?.("two");
    expect(paramsOf(process, "set_host_tools").at(-1)?.tools).toEqual([]);
    expect(paramsOf(process, "set_host_uri_schemes").at(-1)?.schemes).toEqual([]);
    await processRegistry.closeAll();
  });

  test("releaseViews lets go of one connection's views and its host tools, and keeps the other connection's", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, runtime, open, handlers } = runtimeWithIdleClose(created, 1_000);
    const send = getHandler(handlers, "request");
    await open({ threadId: authorityThread }, call("one"));
    await open({ threadId: authorityThread }, call("two"));
    await open({ threadId: authorityThread }, call("one"));
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(2);
    expect(runtime.views.viewsOf(authorityThread, "two")).toBe(1);
    expect(runtime.views.viewsOf(ThreadId.parse("never-opened"), "one")).toBe(0);
    expect(processRegistry.watcherCount(authorityThread)).toBe(3);
    // An app that goes on behind others shows the chat to nobody: its views are left out for the push.
    expect(runtime.views.watcherCount(authorityThread, (id) => id === "one")).toBe(1);

    await send(registration("set_host_tools", "owner-one", { tools: [toolOne] }), call("one"));
    await send(registration("set_host_tools", "owner-two", { tools: [toolTwo] }), call("two"));

    await runtime.views.releaseViews(authorityThread, "one");
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(0);
    expect(runtime.views.viewsOf(authorityThread, "two")).toBe(1);
    expect(processRegistry.watcherCount(authorityThread)).toBe(1);
    expect(created[0]?.status).toBe("running");
    expect(paramsOf(created[0], "set_host_tools").at(-1)?.tools).toEqual([toolTwo]);

    // A connection with no view of the chat has nothing to let go: nothing changes.
    await runtime.views.releaseViews(authorityThread, "one");
    expect(processRegistry.watcherCount(authorityThread)).toBe(1);
    await processRegistry.closeAll();
  });

  test("refuses host registrations from a connection that never opened the chat", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, open, handlers } = runtimeWithIdleClose(created, 1_000);
    await open({ folderPath: folder, start: "new" }, call("one"));
    const send = getHandler(handlers, "request");
    const stranger = { ...toolOne, name: "tab_stranger", label: "tab_stranger" };
    await expect(
      send(registration("set_host_tools", "owner-two", { tools: [stranger] }), call("two")),
    ).rejects.toMatchObject({ appError: { code: "not_found" } });
    await expect(
      send(
        registration("set_host_uri_schemes", "owner-two", {
          schemes: [{ scheme: "tabtwo", writable: false }],
        }),
        call("two"),
      ),
    ).rejects.toMatchObject({ appError: { code: "not_found" } });
    expect(paramsOf(created[0], "set_host_tools")).toEqual([]);
    expect(paramsOf(created[0], "set_host_uri_schemes")).toEqual([]);
    await processRegistry.closeAll();
  });

  test("the ask-dialog opt-in lasts for one host: a restart tells the new host again, and a chat that never opted in is not told", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, open, handlers } = runtimeWithIdleClose(created, 1_000);
    await open({ folderPath: folder, start: "new" }, call("one"));
    const send = getHandler(handlers, "request");
    const restart = getHandler(handlers, "restart");
    const optIns = (process: FakeChatHost | undefined) =>
      paramsOf(process, "set_ask_dialog").map((params) => params.enabled);

    // A chat nobody opted in: its restarted host is told nothing about rich ask questions.
    await restart({ threadId: authorityThread }, call("one"));
    expect(optIns(created.at(-1))).toEqual([]);

    await expect(
      send(request(authorityThread, "set_ask_dialog", { enabled: true }), call("one")),
    ).resolves.toEqual({});
    await restart({ threadId: authorityThread }, call("one"));
    expect(optIns(created.at(-1))).toEqual([true]);
    await restart({ threadId: authorityThread }, call("one"));
    expect(optIns(created.at(-1))).toEqual([true]);

    await send(request(authorityThread, "set_ask_dialog", { enabled: false }), call("one"));
    await restart({ threadId: authorityThread }, call("one"));
    expect(optIns(created.at(-1))).toEqual([]);
    await processRegistry.closeAll();
  });

  test("a closed connection releases every chat it opened, and the host stops once nobody watches it", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, registration: chatPort, open } = runtimeWithIdleClose(created, 25);
    await open({ folderPath: folder, start: "new" }, call("one"));
    // The same tab opened the chat again (a reload that never said goodbye) and another tab watches it.
    await open({ threadId: authorityThread }, call("one"));
    await open({ threadId: authorityThread }, call("two"));

    await chatPort.onConnectionClosed?.("one");
    await Bun.sleep(80);
    expect(processRegistry.has(authorityThread)).toBe(true);
    expect(created[0]?.status).not.toBe("stopped");

    await chatPort.onConnectionClosed?.("two");
    await Bun.sleep(80);
    expect(processRegistry.has(authorityThread)).toBe(false);
    expect(created[0]?.status).toBe("stopped");

    // A connection that never opened anything, or closes twice, changes nothing.
    await chatPort.onConnectionClosed?.("two");
    await chatPort.onConnectionClosed?.("never-opened");
  });

  test("a closed connection lets go of all its chats at once, also when the host of one does not answer", async () => {
    const created: FakeChatHost[] = [];
    const other = ThreadId.parse("omp-session-a0-7-b");
    const fileOf = (threadId: ThreadId) =>
      SessionFilePath.parse(hostPath(`/workspace/a0-7/.omp/${threadId}.jsonl`));
    const processRegistry = new OmpProcessRegistry({
      createProcess: fakeHost(created, undefined, {
        onCreate: (process) => {
          const threadId = created.length === 1 ? authorityThread : other;
          process.identity = { threadId, sessionFile: fileOf(threadId) };
        },
      }),
    });
    const [chatPort] = createA0Runtime({
      ...context(created),
      processRegistry,
      resolveThread: async (threadId) => ({
        ...bootstrap,
        threadId,
        sessionFile: fileOf(threadId),
        args: ["--resume", fileOf(threadId)],
      }),
    }).registrations;
    if (chatPort === undefined) throw new Error("missing registration");
    const handlers = chatPort.handlers as HandlerSet;
    const open = getHandler(handlers, "open");
    await open({ threadId: authorityThread }, call("one"));
    await open({ threadId: other }, call("one"));
    await getHandler(handlers, "request")(
      registration("set_host_tools", "owner-one", { tools: [toolOne] }),
      call("one"),
    );
    const silent = created[0];
    if (silent === undefined) throw new Error("no host was started");
    const answer = Promise.withResolvers<void>();
    silent.holdHostTools = answer.promise;

    const closed = chatPort.onConnectionClosed?.("one");
    await until(() => paramsOf(silent, "set_host_tools").length === 2);
    expect(processRegistry.watcherCount(authorityThread)).toBe(0);
    expect(processRegistry.watcherCount(other)).toBe(0);
    answer.resolve();
    await closed;
    await processRegistry.closeAll();
  });

  test("an unwatched chat keeps its host while omp is still working, is stopped once settled, and opens again on a fresh host", async () => {
    const created: FakeChatHost[] = [];
    const {
      processRegistry,
      registration: chatPort,
      open,
      handlers,
    } = runtimeWithIdleClose(created, 20);
    await open({ folderPath: folder, start: "new" }, call("one"));
    const first = created[0];
    if (first === undefined) throw new Error("no host was started");
    first.extraState = { isSettled: false };

    await chatPort.onConnectionClosed?.("one");
    await Bun.sleep(120);
    // Six idle periods passed and the host kept saying it was not settled: the turn was never cut off.
    expect(processRegistry.has(authorityThread)).toBe(true);
    expect(first.status).not.toBe("stopped");

    first.extraState = { isSettled: true };
    await Bun.sleep(80);
    expect(first.status).toBe("stopped");
    expect(processRegistry.has(authorityThread)).toBe(false);

    // The chat opens again on a new host, and requests reach that one, not the stopped one.
    const requestsToFirst = first.requests.length;
    await open({ threadId: authorityThread }, call("two"));
    expect(created).toHaveLength(2);
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "hello again" }),
      call("two"),
    );
    expect(created[1]?.methods).toContain("prompt");
    expect(first.requests).toHaveLength(requestsToFirst);
  });
});

describe("the chat session runtime: stops, deletes and chats another omp holds", () => {
  /** The runtime over a plain context, with its chat port's handlers; the chat is opened by connection `one`. */
  async function openedRuntime(
    created: FakeChatHost[],
    runtimeContext: A0PortContext = context(created),
    connectionId = "one",
  ) {
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet | undefined;
    if (handlers === undefined) throw new Error("missing the chat registration");
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call(connectionId));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    return { runtime, handlers, process };
  }

  /** Waits until the registry counts the chat's host as stopping. */
  async function untilStopping(runtimeContext: A0PortContext, threadId = authorityThread) {
    await until(() => runtimeContext.processRegistry.isStopping(threadId));
    expect(runtimeContext.processRegistry.isStopping(threadId)).toBe(true);
  }

  test("opening a chat again while its old host is still exiting waits for it, so two hosts never share a session file", async () => {
    const created: FakeChatHost[] = [];
    const { registration: chatPort, handlers, open } = runtimeWithIdleClose(created, 20);
    await open({ folderPath: folder, start: "new" }, call("one"));
    const first = created[0];
    if (first === undefined) throw new Error("no host was started");
    const exit = Promise.withResolvers<void>();
    first.stopGate = exit.promise;

    await chatPort.onConnectionClosed?.("one");
    await Bun.sleep(80);
    const reopened = open({ threadId: authorityThread }, call("two"));
    // What the page asks beside its open waits as well: it was refused as asked of a chat the server does not have.
    const dialogs = Promise.resolve(
      getHandler(handlers, "openRequests")({ threadId: authorityThread }, call("two")),
    ).catch((error: unknown) => error);
    await Bun.sleep(60);
    expect(created).toHaveLength(1);

    exit.resolve();
    await reopened;
    expect(created).toHaveLength(2);
    expect(first.status).toBe("stopped");
    expect(await dialogs).toEqual([]);
  });

  test("opening a chat whose host is still stopping resumes the chat's file, not its first start (issue 2212)", async () => {
    const created: FakeChatHost[] = [];
    const { registration: chatPort, open } = runtimeWithIdleClose(created, 20);
    await open({ folderPath: folder, start: "new" }, call("one"));
    const first = created[0];
    if (first === undefined) throw new Error("no host was started");
    const exit = Promise.withResolvers<void>();
    const stopCalled = Promise.withResolvers<void>();
    first.stopGate = exit.promise;
    const stopHost = first.stop.bind(first);
    first.stop = () => {
      stopCalled.resolve();
      return stopHost();
    };

    await chatPort.onConnectionClosed?.("one");
    await stopCalled.promise;
    const picked = open({ threadId: authorityThread }, call("two"));
    expect(created).toHaveLength(1);

    exit.resolve();
    await picked;
    expect(created).toHaveLength(2);
    expect(created[1]?.args).toEqual(["--resume", authorityFile]);
  });

  test("release, then reopen at once: the reopen waits for the old host to exit, is not refused, and one host runs at a time (issue 2212)", async () => {
    const created: FakeChatHost[] = [];
    let oldHostRunning = false;
    const processRegistry = new OmpProcessRegistry({
      idleCloseMs: 20,
      createProcess: fakeHost(created),
    });
    const chatPort = createA0Runtime({
      ...context(created),
      processRegistry,
      // The chat's lease reads held while its host runs, and a host that is stopping still runs.
      harnesses: ompStandIn({ heldElsewhere: async () => (oldHostRunning ? "yes" : "no") }),
    }).registrations[0];
    if (chatPort === undefined) throw new Error("missing registration");
    const open = getHandler(chatPort.handlers as HandlerSet, "open");
    await open({ folderPath: folder, start: "new" }, call("one"));
    const first = created[0];
    if (first === undefined) throw new Error("no host was started");
    oldHostRunning = true;
    const exit = Promise.withResolvers<void>();
    const stopCalled = Promise.withResolvers<void>();
    first.stopGate = exit.promise;
    const stopHost = first.stop.bind(first);
    first.stop = async () => {
      stopCalled.resolve();
      await stopHost();
      oldHostRunning = false;
    };

    await chatPort.onConnectionClosed?.("one");
    await stopCalled.promise;
    // The reopen comes at once, while the old host is still stopping: it waits for that host to exit, then starts one.
    const reopened = open({ threadId: authorityThread }, call("two"));
    expect(created).toHaveLength(1);

    exit.resolve();
    await reopened;
    expect(created).toHaveLength(2);
    expect(created[1]?.args).toEqual(["--resume", authorityFile]);
  });

  test("opening a chat whose old host does not stop in time is refused, and the open does not wait for ever", async () => {
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const processRegistry = new OmpProcessRegistry({
      timer,
      idleCloseMs: 20,
      createProcess: fakeHost(created, undefined, {
        // The old host never finishes stopping.
        onCreate: (process) => {
          process.stopGate = new Promise<void>(() => undefined);
        },
      }),
    });
    const handlers = handlersFor({ ...context(created), processRegistry });
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await getHandler(handlers, "close")({ threadId: authorityThread }, call("one"));
    // The idle close asks the host whether it has settled, then starts the stop, which does not finish.
    timer.fireAll();
    for (let turn = 0; turn < 50; turn += 1) await Bun.sleep(0);

    const rejected = Promise.resolve(
      getHandler(handlers, "open")({ threadId: authorityThread }, call("two")),
    ).then(
      () => undefined,
      (failure: unknown) => failure,
    );
    // The open waits for the stop only up to its limit, and is then refused.
    await until(() => timer.pending() > 0);
    timer.fireAll();
    expect(await rejected).toMatchObject({
      appError: {
        code: "conflict",
        message: "The chat's program did not stop, so this chat was not opened. Try again soon.",
      },
    });
    expect(created).toHaveLength(1);
  });

  test("a stop that fails while this tab still watches its chat keeps the chat open for that tab", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, process } = await openedRuntime(created, runtimeContext);
    process.stop = () => Promise.reject(new Error("omp could not be signalled"));

    // A delete from this tab stops the chat's host, counting this tab's own view as its own. The stop fails.
    await expect(
      runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1),
    ).rejects.toMatchObject({
      appError: {
        code: "conflict",
        message: "The chat's program did not stop, so this chat was not deleted. Try again soon.",
      },
    });
    // The chat is still open for this tab: its entry and its view are kept, so its next message reaches the host.
    expect(runtime.commandSessionFor(authorityThread)).toBeDefined();
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(1);
    expect(runtimeContext.processRegistry.watcherCount(authorityThread)).toBe(1);
  });

  test("a stop takes the chat's views with its host, and while the host is stopping the views still count for another tab", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, process } = await openedRuntime(created, runtimeContext);
    const gate = Promise.withResolvers<void>();
    process.stopGate = gate.promise;

    const stopping = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    // The host is stopping: its entry has left the registry, but its views still count, so another tab is refused.
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(1);
    expect(runtime.views.watcherCount(authorityThread)).toBe(1);

    gate.resolve();
    await stopping;
    // The host has exited: the views on its chat went with it.
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(0);
    expect(runtime.views.watcherCount(authorityThread)).toBe(0);
    expect(runtime.commandSessionFor(authorityThread)).toBeUndefined();
  });

  test("a stop reaches no viewer and no replay: the stream's latest sequence does not move while the host exits", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    await openedRuntime(created, runtimeContext);
    const stream = chatSessionEventStream(authorityThread);
    const before = runtimeContext.replay.latestSeq(stream);

    await runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);

    expect(created[0]?.status).toBe("stopped");
    expect(runtimeContext.replay.latestSeq(stream)).toBe(before);
  });

  test("a request to a chat whose host is stopping is refused as no open thread, and nothing reaches the host", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { handlers, process } = await openedRuntime(created, runtimeContext);
    const gate = Promise.withResolvers<void>();
    process.stopGate = gate.promise;
    const stopping = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    const sent = process.requests.length;

    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "too late" }),
        call("one"),
      ),
    ).rejects.toMatchObject({
      appError: { code: "not_found", message: `The chat ${authorityThread} is not open` },
    });
    expect(process.requests).toHaveLength(sent);

    gate.resolve();
    await stopping;
  });

  test("a delete whose stop runs past the limit is refused, and the chat is opened again for the tab that asked once its host has stopped", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = contextStopLimitAtOnce(created);
    const { handlers, process } = await openedRuntime(created, runtimeContext, "tab");
    const gate = Promise.withResolvers<void>();
    process.stopGate = gate.promise;

    // The tab's delete waits on the stop past its limit: the delete is refused, and the host's stop goes on.
    await expect(
      runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1),
    ).rejects.toMatchObject({ appError: { code: "conflict" } });
    gate.resolve();

    // The host exits; a new host opens the chat again for the tab, and it answers the tab's next message.
    await until(() => created.length >= 2);
    expect(created).toHaveLength(2);
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "after the refusal" }),
      call("tab"),
    );
    expect(paramsOf(created[1], "prompt")).toEqual([{ text: "after the refusal" }]);
  });

  test("a refused delete's chat is not opened again while another omp holds it: no host starts", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = contextStopLimitAtOnce(created, {
      // Only once its host here is gone: the first open's quick look finds nobody.
      harnesses: ompStandIn({
        heldElsewhere: async (_chat, how) => (how?.thorough === true ? "yes" : "no"),
      }),
    });
    const { process } = await openedRuntime(created, runtimeContext, "tab");
    const gate = Promise.withResolvers<void>();
    process.stopGate = gate.promise;
    await expect(
      runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1),
    ).rejects.toMatchObject({ appError: { code: "conflict" } });
    gate.resolve();
    for (let turn = 0; turn < 100; turn += 1) await Bun.sleep(0);
    expect(created).toHaveLength(1);
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("a delete whose stop ends within the limit opens nothing again", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { process } = await openedRuntime(created, runtimeContext, "tab");
    const gate = Promise.withResolvers<void>();
    process.stopGate = gate.promise;
    const deleting = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    gate.resolve();
    await deleting;
    for (let turn = 0; turn < 100; turn += 1) await Bun.sleep(0);
    expect(created).toHaveLength(1);
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("a request to a chat another omp holds, with no host here, is refused with the sentence and starts no host", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      harnesses: ompStandIn({ heldElsewhere: async () => "yes" }),
    });
    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "hello" }),
        call("tab"),
      ),
    ).rejects.toMatchObject({
      appError: {
        code: "conflict",
        message:
          "This chat is open outside the app, for example in a terminal, so your message was not sent. Close it there, then reload this page.",
        retryable: true,
      },
    });
    expect(created).toHaveLength(0);
  });

  test("a request to a chat nobody holds, with no host here, is still refused as no open thread, and starts no host", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "hello" }),
        call("tab"),
      ),
    ).rejects.toMatchObject({
      appError: { code: "not_found", message: `The chat ${authorityThread} is not open` },
    });
    expect(created).toHaveLength(0);
  });

  test("a tab that closes its chat while the host stops is not kept as a watcher when that stop fails", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, handlers, process } = await openedRuntime(created, runtimeContext);
    const gate = Promise.withResolvers<void>();
    process.stop = () =>
      gate.promise.then(() => Promise.reject(new Error("omp could not be signalled")));

    // A delete from this tab starts the stop. While the host stops, this tab moves on and closes the chat.
    const deleting = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    await expect(
      getHandler(handlers, "close")({ threadId: authorityThread }, call("one")),
    ).resolves.toBeNull();
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(0);

    // The stop then fails. The chat is not registered again with a watcher that has closed it.
    gate.resolve();
    await expect(deleting).rejects.toMatchObject({
      appError: {
        code: "conflict",
        message: "The chat's program did not stop, so this chat was not deleted. Try again soon.",
      },
    });
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
    expect(runtimeContext.processRegistry.watcherCount(authorityThread)).toBe(0);
  });

  test("what a panel's command prints goes to the panel alone, and what a typed one prints to the chat", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, process } = await openedRuntime(created, runtimeContext);
    const heard: unknown[] = [];
    const stop = runtimeContext.replay.subscribe(
      chatSessionEventStream(authorityThread),
      (frame) => void heard.push(frame.payload),
    );
    const session = runtime.commandSessionFor(authorityThread);
    if (session === undefined) throw new Error("missing the command session");
    const printed: string[] = [];
    session.onEvent((event) => {
      if (event.type === "command_output") printed.push(event.text);
    });
    const held = Promise.withResolvers<void>();
    process.holdPrompt = held.promise;
    const listing = session.prompt("/mcp list");
    await until(() => process.requests.some((sent) => sent.method === "prompt"));
    process.emitEvent({ type: "command_output", text: "No MCP servers configured." });
    held.resolve();
    await listing;
    process.emitEvent({ type: "command_output", text: "typed" });
    await until(() => printed.length === 2);
    stop();
    expect(printed).toEqual(["No MCP servers configured.", "typed"]);
    expect(JSON.stringify(heard)).not.toContain("No MCP servers");
    expect(JSON.stringify(heard)).toContain("typed");
  });

  test("a closed notice is brought to no page that opens the chat, and nothing but a notice can be closed", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { handlers, process } = await openedRuntime(created, runtimeContext);
    const brought = () => {
      const opened = runtimeContext.replay.replay(chatSessionEventStream(authorityThread), 0);
      if ("error" in opened) throw new Error(opened.error.message);
      return opened.frames;
    };
    process.emitEvent({ type: "command_output", text: "Retrying the last failed turn." });
    process.emitEvent({ type: "agent_start" });
    await until(() => JSON.stringify(brought()).includes("agent_start"));
    expect(JSON.stringify(brought())).toContain("Retrying");

    const seqs = brought().map(({ seq }) => seq);
    await getHandler(handlers, "closeNotice")({ threadId: authorityThread, seqs }, call("one"));
    expect(JSON.stringify(brought())).not.toContain("Retrying");
    expect(JSON.stringify(brought())).toContain("agent_start");
  });

  test("a chat whose host is stopping has no session for the command path, and a rename waits for the host to exit", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, handlers, process } = await openedRuntime(created, runtimeContext);
    const gate = Promise.withResolvers<void>();
    process.stop = () =>
      gate.promise.then(() => Promise.reject(new Error("omp could not be signalled")));

    const deleting = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    expect(runtime.commandSessionFor(authorityThread)).toBeUndefined();

    // A rename sent while the host stops waits for the stop to end, and asks nothing of the stopping host.
    const renamed = Promise.resolve(
      getHandler(handlers, "rename")(
        { threadId: authorityThread, name: "during the stop" },
        call("one"),
      ),
    ).then(
      () => undefined,
      (failure: unknown) => failure,
    );
    for (let turn = 0; turn < 20; turn += 1) await Bun.sleep(0);
    expect(process.methods).not.toContain("set_session_name");

    gate.resolve();
    await expect(deleting).rejects.toMatchObject({ appError: { code: "conflict" } });
    expect(await renamed).toMatchObject({ appError: { code: "conflict" } });
  });

  /**
   * Tab one holds a host tool, and lets its view go while the host stops: the host's exit ends the stop before the host
   * answers the registration that takes the tool back. Tab two opens the chat meanwhile. Returns tab two's watcher
   * count when it opens, and after the host's late answer; a release that comes after the stop must not reach tab two's
   * watcher.
   */
  async function lateHostAnswerAfterStop(
    letGo: (runtime: ReturnType<typeof createA0Runtime>, handlers: HandlerSet) => unknown,
  ): Promise<{ readonly opened: number; readonly answered: number }> {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, handlers, process } = await openedRuntime(created, runtimeContext);
    await getHandler(handlers, "request")(
      registration("set_host_tools", "owner-one", { tools: [toolOne] }),
      call("one"),
    );
    const stopGate = Promise.withResolvers<void>();
    const hostAnswer = Promise.withResolvers<void>();
    process.stopGate = stopGate.promise;
    process.keepPendingOnStop = true;
    process.holdHostTools = hostAnswer.promise;

    // Tab one's delete stops the host, counting its own view as its own. The stop waits at its gate.
    const stopping = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    // Tab one lets go while the stop runs. Its registration is not answered yet.
    const letting = Promise.resolve(letGo(runtime, handlers));
    for (let turn = 0; turn < 20; turn += 1) await Bun.sleep(0);
    // The host exits, and tab two opens the chat.
    stopGate.resolve();
    await stopping;
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("two"));
    const opened = runtimeContext.processRegistry.watcherCount(authorityThread);
    // The host answers tab one's registration only now, after the stop has ended.
    hostAnswer.resolve();
    await letting;
    return { opened, answered: runtimeContext.processRegistry.watcherCount(authorityThread) };
  }

  test("a close during a stop lets its view go before the host answers its registration, so the next tab keeps its watcher", async () => {
    const result = await lateHostAnswerAfterStop((_runtime, handlers) =>
      getHandler(handlers, "close")({ threadId: authorityThread }, call("one")),
    );
    expect(result).toEqual({ opened: 1, answered: 1 });
  });

  test("a connection that closes during a stop lets its views go before the host answers, so the next tab keeps its watcher", async () => {
    const result = await lateHostAnswerAfterStop(async (runtime) => {
      await runtime.registrations[0]?.onConnectionClosed?.("one");
    });
    expect(result).toEqual({ opened: 1, answered: 1 });
  });

  test("releaseViews during a stop lets its views go before the host answers, so the next tab keeps its watcher", async () => {
    const result = await lateHostAnswerAfterStop((runtime) =>
      runtime.views.releaseViews(authorityThread, "one"),
    );
    expect(result).toEqual({ opened: 1, answered: 1 });
  });

  test("a rename sent with a moved chat's old id waits for that chat's stopping host, and reaches neither host", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { handlers, process } = await openedRuntime(created, runtimeContext);
    const switchedThread = ThreadId.parse("omp-session-switched-rename");
    process.nextIdentity = {
      threadId: switchedThread,
      sessionFile: SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/switched-rename.jsonl")),
    };
    await getHandler(handlers, "request")(
      request(authorityThread, "branch", { entryId: "entry-1" }),
      call("one"),
    );
    // The moved chat is keyed by its new id, and the old id leads to it.
    const gate = Promise.withResolvers<void>();
    process.stop = () =>
      gate.promise.then(() => Promise.reject(new Error("omp could not be signalled")));
    const deleting = runtimeContext.processRegistry.stopIfUnwatched(switchedThread, "deleted", 1);
    await untilStopping(runtimeContext, switchedThread);

    // A rename sent with the old id, while that chat's host stops.
    const renamed = Promise.resolve(
      getHandler(handlers, "rename")(
        { threadId: authorityThread, name: "during the stop" },
        call("one"),
      ),
    ).then(
      () => undefined,
      (failure: unknown) => failure,
    );
    for (let turn = 0; turn < 20; turn += 1) await Bun.sleep(0);
    expect(process.methods).not.toContain("set_session_name");

    gate.resolve();
    await expect(deleting).rejects.toMatchObject({ appError: { code: "conflict" } });
    expect(await renamed).toMatchObject({ appError: { code: "conflict" } });
    // Neither host was asked to set the name, and no host was started for the file the old id names.
    expect(process.methods).not.toContain("set_session_name");
    expect(created).toHaveLength(1);
  });

  test("closing a chat with no open entry resolves to null, and lets go of nothing", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, handlers } = await openedRuntime(created, runtimeContext);
    await expect(
      getHandler(handlers, "close")({ threadId: ThreadId.parse("chat-never-opened") }, call("one")),
    ).resolves.toBeNull();
    expect(runtimeContext.processRegistry.watcherCount(authorityThread)).toBe(1);
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(1);
    expect(created).toHaveLength(1);
  });

  test("restoreViews gives a connection back its view on the host another tab started, once each, and starts no host for a chat nothing serves", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { runtime, handlers, process } = await openedRuntime(created, runtimeContext);
    const gate = Promise.withResolvers<void>();
    process.stopGate = gate.promise;

    // Tab one's delete stops the host, counting its own view as its own. The stop waits at its gate.
    const deleting = runtimeContext.processRegistry.stopIfUnwatched(authorityThread, "deleted", 1);
    await untilStopping(runtimeContext);
    // Tab two opens the chat while the host stops: the host it starts after the stop serves the chat.
    const second = getHandler(handlers, "open")({ threadId: authorityThread }, call("two"));
    gate.resolve();
    await deleting;
    await second;
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(0);
    expect(runtime.views.watcherCount(authorityThread)).toBe(1);

    // The refused delete gives tab one its view back on that host, once: a second call adds nothing.
    runtime.views.restoreViews(authorityThread, "one", 1);
    runtime.views.restoreViews(authorityThread, "one", 1);
    expect(runtime.views.viewsOf(authorityThread, "one")).toBe(1);
    expect(runtime.views.watcherCount(authorityThread)).toBe(2);
    expect(created).toHaveLength(2);

    // A chat no running host serves gets nothing, and no host is started for it.
    runtime.views.restoreViews(ThreadId.parse("chat-nothing-serves"), "one", 1);
    expect(created).toHaveLength(2);
  });
});

describe("the chat session runtime: the host's requests and UI state", () => {
  /** Opens a new chat and returns its handlers, its host and a read of its replayed frames. */
  async function openChat(more: Partial<A0PortContext> = {}) {
    const created: FakeChatHost[] = [];
    const runtimeContext = { ...context(created), ...more };
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    const frames = () => {
      const replay = runtimeContext.replay.replay(chatSessionEventStream(authorityThread), 0);
      if ("error" in replay) throw new Error("unexpected replay conflict");
      return replay.frames;
    };
    return { created, runtimeContext, handlers, process, frames };
  }

  /** The sequence of the replayed `host_request` that carries a request; the test fails when none does. */
  function seqOfHostRequest(
    frames: readonly { readonly seq: number; readonly payload: unknown }[],
    id: string,
  ): number {
    const frame = frames.find(
      (item) =>
        payloadKind(item.payload) === "host_request" &&
        (item.payload as { request: { id: string } }).request.id === id,
    );
    if (frame === undefined) throw new Error(`no replayed frame carries ${id}`);
    return frame.seq;
  }

  const confirm = { title: "Go on?", message: "" };

  test("the browser's answers reach the host, and the host's crash is published as a process event", async () => {
    const { handlers, process, frames } = await openChat();
    await getHandler(handlers, "request")(
      registration("set_host_tools", "owner-one", { tools: [toolOne] }),
      call("one"),
    );
    process.emitRequest("ui-1", "ui.confirm", confirm);
    process.emitRequest("host-1", "tool.call", {
      toolCallId: "tool-1",
      toolName: "tab_one",
      arguments: {},
    });
    await ticks();
    const answer = getHandler(handlers, "answer");
    answer({ threadId: authorityThread, id: "ui-1", answer: { confirmed: true } }, call("one"));
    answer({ threadId: authorityThread, id: "host-1", answer: { content: [] } }, call("one"));
    await ticks();
    expect(process.responses).toEqual([
      { kind: "response", id: "ui-1", ok: true, result: { confirmed: true } },
      { kind: "response", id: "host-1", ok: true, result: { content: [] } },
    ]);

    process.crash();
    expect(
      frames()
        .map((frame) => processStatus(frame.payload))
        .filter(Boolean),
    ).toContain("exited");
  });

  test("a text and its question posted to a thread in one go are answered in that order, and one that fails holds up none", async () => {
    const order: string[] = [];
    const { process } = await openChat({
      threads: {
        agentCall: async (_chat, call) => {
          const { tool, slow = 0 } = call as { tool: string; slow?: number };
          order.push(`${tool} begins`);
          for (let turn = 0; turn < slow; turn += 1) await Promise.resolve();
          order.push(`${tool} ends`);
          if (tool === "thread_link") throw new Error("no such thread");
          return { content: [{ type: "text", text: tool }] };
        },
      },
    });
    process.emitRequest("host-1", "app.threads", { tool: "thread_update", slow: 5 });
    process.emitRequest("host-2", "app.threads", { tool: "thread_link" });
    process.emitRequest("host-3", "app.threads", { tool: "thread_ask" });
    await ticks();
    expect(order).toEqual([
      "thread_update begins",
      "thread_update ends",
      "thread_link begins",
      "thread_link ends",
      "thread_ask begins",
      "thread_ask ends",
    ]);
    expect(process.responses.map(({ id, ok }) => [id, ok])).toEqual([
      ["host-1", true],
      ["host-2", false],
      ["host-3", true],
    ]);
  });

  /** The code of the failure an answer is refused with, or `answered`. */
  function refusal(answer: () => unknown): string {
    try {
      answer();
      return "answered";
    } catch (error) {
      return (error as AppFailure).appError?.code ?? String(error);
    }
  }

  test("the app's own chat for a sign-in keeps no one waiting for you, and ends as its page closes it", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, runtime, open, handlers } = runtimeWithIdleClose(created, 60_000);
    await open({ folderPath: folder, start: "new", apart: true }, call("one"));
    const [process] = created;
    process?.emitRequest("ui-1", "ui.confirm", confirm);
    process?.emitRequest("ui-2", "ui.input", { title: "Which one?" });
    await ticks();
    expect(runtime.isApart(authorityThread)).toBe(true);
    expect(runtime.waiting.waitingFor(authorityThread)).toBe(false);
    expect(runtime.waiting.asks()).toEqual([]);
    await getHandler(handlers, "close")({ threadId: authorityThread }, call("one"));
    await ticks(20);
    expect(processRegistry.has(authorityThread)).toBe(false);
    expect(process?.status).toBe("stopped");
  });

  test("a call of a page's tool or URI scheme is answered only by the page that gave it, and keeps no one waiting for you", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, runtime, open, handlers } = runtimeWithIdleClose(created, 1_000);
    const send = getHandler(handlers, "request");
    const answer = getHandler(handlers, "answer");
    await open({ folderPath: folder, start: "new" }, call("one"));
    await open({ threadId: authorityThread }, call("two"));
    await send(registration("set_host_tools", "owner-one", { tools: [toolOne] }), call("one"));
    await send(
      registration("set_host_uri_schemes", "owner-one", {
        schemes: [{ scheme: "tabone", writable: false }],
      }),
      call("one"),
    );
    const process = created[0];
    process?.emitRequest("tool-1", "tool.call", {
      toolCallId: "call-1",
      toolName: "tab_one",
      arguments: {},
    });
    process?.emitRequest("uri-1", "uri.read", { url: "tabone://page" });
    await ticks();
    // The page's tool works for the page, so the chat does not wait for you.
    expect(runtime.waiting.waitingFor(authorityThread)).toBe(false);

    const toolAnswer = { threadId: authorityThread, id: "tool-1", answer: { content: [] } };
    expect(refusal(() => answer(toolAnswer, call("two")))).toBe("permission");
    expect(
      refusal(() =>
        answer({ threadId: authorityThread, id: "uri-1", answer: { content: "" } }, call("two")),
      ),
    ).toBe("permission");
    expect(refusal(() => answer(toolAnswer, call("one")))).toBe("answered");
    await ticks();
    expect(process?.responses).toEqual([
      { kind: "response", id: "tool-1", ok: true, result: { content: [] } },
    ]);

    // A dialog is yours to answer, from any page that shows the chat.
    process?.emitRequest("ui-1", "ui.confirm", confirm);
    await ticks();
    expect(runtime.waiting.waitingFor(authorityThread)).toBe(true);
    await processRegistry.closeAll();
  });

  test("a page that closes fails the waiting calls of its tools at once, and the other page's call still waits", async () => {
    const created: FakeChatHost[] = [];
    const {
      processRegistry,
      registration: chatPort,
      open,
      handlers,
    } = runtimeWithIdleClose(created, 1_000);
    const send = getHandler(handlers, "request");
    await open({ folderPath: folder, start: "new" }, call("one"));
    await open({ threadId: authorityThread }, call("two"));
    await send(registration("set_host_tools", "owner-one", { tools: [toolOne] }), call("one"));
    await send(registration("set_host_tools", "owner-two", { tools: [toolTwo] }), call("two"));
    const process = created[0];
    process?.emitRequest("tool-1", "tool.call", {
      toolCallId: "call-1",
      toolName: "tab_one",
      arguments: {},
    });
    process?.emitRequest("tool-2", "tool.call", {
      toolCallId: "call-2",
      toolName: "tab_two",
      arguments: {},
    });
    await ticks();

    await chatPort.onConnectionClosed?.("one");
    await ticks();
    expect(process?.responses).toEqual([
      {
        kind: "response",
        id: "tool-1",
        ok: false,
        error: { code: "failed", message: "The page that provided this tool was closed." },
      },
    ]);
    const stillOpen = getHandler(handlers, "openRequests")(
      { threadId: authorityThread },
      call("two"),
    );
    expect(
      (stillOpen as Array<{ request: { id: string } }>).map((item) => item.request.id),
    ).toEqual(["tool-2"]);
    await processRegistry.closeAll();
  });

  test("a call of a tool or URI scheme no open page gives fails at once, and omp is told the ones the pages give now", async () => {
    const created: FakeChatHost[] = [];
    const { processRegistry, open, handlers } = runtimeWithIdleClose(created, 1_000);
    const send = getHandler(handlers, "request");
    await open({ folderPath: folder, start: "new" }, call("one"));
    // Page one gives tab_two. omp still has tab_one and the tabone scheme of a page that is gone: one of the server before
    // a restart, which could not take them back as it stopped.
    await send(registration("set_host_tools", "owner-one", { tools: [toolTwo] }), call("one"));
    const process = created[0];
    process?.emitRequest("tool-1", "tool.call", {
      toolCallId: "call-1",
      toolName: "tab_one",
      arguments: {},
    });
    process?.emitRequest("uri-1", "uri.read", { url: "tabone://page" });
    process?.emitRequest("tool-2", "tool.call", {
      toolCallId: "call-2",
      toolName: "tab_two",
      arguments: {},
    });
    await ticks();

    const closed = {
      code: "failed",
      message: "The page that provided this tool was closed.",
    };
    expect(process?.responses).toEqual([
      { kind: "response", id: "tool-1", ok: false, error: closed },
      { kind: "response", id: "uri-1", ok: false, error: closed },
    ]);
    // Only the call page one can answer waits.
    const waiting = getHandler(handlers, "openRequests")(
      { threadId: authorityThread },
      call("one"),
    );
    expect((waiting as Array<{ request: { id: string } }>).map((item) => item.request.id)).toEqual([
      "tool-2",
    ]);
    // omp is told again what the pages give: page one's tool, and no scheme.
    expect(paramsOf(process, "set_host_tools").map((params) => params.tools)).toEqual([
      [toolTwo],
      [toolTwo],
    ]);
    expect(paramsOf(process, "set_host_uri_schemes").map((params) => params.schemes)).toEqual([[]]);
    await processRegistry.closeAll();
  });

  test("keeps the requests the host waits on until each is answered or given up, each with the sequence that asked it", async () => {
    const { handlers, process, frames } = await openChat();
    const openRequests = () =>
      getHandler(handlers, "openRequests")({ threadId: authorityThread }, call("one")) as Array<{
        seq: number;
        request: { id: string };
      }>;
    process.emitRequest("ui-1", "ui.confirm", confirm);
    // A notice needs no answer: it is an event, never an open request.
    process.emitEvent({ type: "ui_notify", message: "heads up" });
    process.emitRequest("ui-2", "ui.input", { title: "Name?" });
    await ticks();
    const open = openRequests();
    expect(open.map((item) => item.request.id)).toEqual(["ui-1", "ui-2"]);
    expect(open.map((item) => item.seq)).toEqual([
      seqOfHostRequest(frames(), "ui-1"),
      seqOfHostRequest(frames(), "ui-2"),
    ]);

    getHandler(handlers, "answer")(
      { threadId: authorityThread, id: "ui-1", answer: { confirmed: true } },
      call("one"),
    );
    expect(openRequests().map((item) => item.request.id)).toEqual(["ui-2"]);
    // omp gave the input up (its timeout, or an abort): the host says so, and nothing waits any more.
    process.emitEvent({ type: "ui_cancel", requestId: "ui-2" });
    expect(openRequests()).toEqual([]);
  });

  test("an answer is published on the chat's stream, so every page that shows the chat closes the request (#2809)", async () => {
    const { handlers, process, frames } = await openChat();
    process.emitRequest("ui-1", "ui.confirm", confirm);
    process.emitRequest("ui-2", "ui.input", { title: "Name?" });
    await ticks();
    getHandler(handlers, "answer")(
      { threadId: authorityThread, id: "ui-1", answer: { confirmed: true } },
      call("one"),
    );
    const answered = frames().filter(
      (frame) =>
        payloadKind(frame.payload) === "event" &&
        (frame.payload as { event: { type: string } }).event.type === "ui_answered",
    );
    expect(answered.map((frame) => frame.payload)).toEqual([
      { kind: "event", event: { type: "ui_answered", requestId: "ui-1" } },
    ]);
    // It comes after the request it answers, in the stream's order.
    expect(answered[0]?.seq ?? 0).toBeGreaterThan(seqOfHostRequest(frames(), "ui-1"));
  });

  test("a request the host was waiting on is not open once the host has exited", async () => {
    const { handlers, process } = await openChat();
    process.emitRequest("ui-1", "ui.confirm", confirm);
    await ticks();
    const openRequests = getHandler(handlers, "openRequests");
    expect(openRequests({ threadId: authorityThread }, call("one"))).toHaveLength(1);
    process.crash();
    expect(openRequests({ threadId: authorityThread }, call("one"))).toEqual([]);
  });

  test("keeps the status, widget and title the host last set until each is replaced or cleared, and a restart drops them", async () => {
    const { handlers, process, frames } = await openChat();
    const uiState = () =>
      getHandler(handlers, "uiState")({ threadId: authorityThread }, call("one")) as Array<{
        seq: number;
        event: Record<string, unknown>;
      }>;
    const seqOf = (event: Record<string, unknown>): number => {
      const frame = frames().find(
        (item) =>
          payloadKind(item.payload) === "event" &&
          JSON.stringify((item.payload as { event: unknown }).event) === JSON.stringify(event),
      );
      if (frame === undefined)
        throw new Error(`no replayed frame carries ${JSON.stringify(event)}`);
      return frame.seq;
    };
    const running = { type: "ui_status", statusKey: "build", statusText: "Running" };
    const widget = { type: "ui_widget", widgetKey: "build", widgetLines: ["Building"] };
    const done = { type: "ui_status", statusKey: "build", statusText: "Done" };
    const lint = { type: "ui_status", statusKey: "lint", statusText: "Clean" };
    const title = { type: "ui_title", title: "Build status" };
    for (const event of [running, widget, done, lint, title]) process.emitEvent(event);

    // Each key holds its latest event, with the sequence that set it, oldest first.
    expect(uiState().map((item) => item.event)).toEqual([widget, done, lint, title]);
    expect(uiState().map((item) => item.seq)).toEqual([
      seqOf(widget),
      seqOf(done),
      seqOf(lint),
      seqOf(title),
    ]);
    // A status or a widget sent with no text or lines clears what it names.
    process.emitEvent({ type: "ui_status", statusKey: "build" });
    process.emitEvent({ type: "ui_widget", widgetKey: "build" });
    expect(uiState().map((item) => item.event)).toEqual([lint, title]);
    // A later title replaces the earlier one: the title key holds only the latest.
    const later = { type: "ui_title", title: "Build done" };
    process.emitEvent(later);
    expect(uiState().map((item) => item.event)).toEqual([lint, later]);

    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    expect(uiState()).toEqual([]);
  });

  test("a restart gives up the requests of the host it replaces, since the new host cannot answer them", async () => {
    const { created, handlers, process } = await openChat();
    process.emitRequest("ui-9", "ui.confirm", confirm);
    await ticks();
    const openRequests = getHandler(handlers, "openRequests");
    expect(openRequests({ threadId: authorityThread }, call("one"))).toHaveLength(1);
    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    expect(created).toHaveLength(2);
    expect(openRequests({ threadId: authorityThread }, call("one"))).toEqual([]);
  });
});

describe("the chat session runtime: a host that crashed", () => {
  test("a request sent after the host crashed starts a host again on the same chat and tells it what the old one had been told", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await getHandler(handlers, "setSubagentSubscription")(
      { threadId: authorityThread, level: "progress" },
      call("one"),
    );
    const crashed = created[0];
    if (crashed === undefined) throw new Error("missing fake host");
    crashed.crash();

    const result = await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "after the crash" }),
      call("one"),
    );

    expect(result).toEqual({ resultFollows: true });
    expect(created).toHaveLength(2);
    const revived = created[1];
    if (revived === undefined) throw new Error("the host was not started again");
    expect(revived.args).toEqual(["--resume", authorityFile]);
    expect(paramsOf(revived, "prompt")).toEqual([{ text: "after the crash" }]);
    expect(paramsOf(revived, "set_subagent_subscription").map((params) => params.level)).toEqual([
      "progress",
    ]);
    // The chat stays one chat for the browsers watching it: its stream carries the new host.
    const statuses = replayed(runtimeContext, authorityThread)
      .map((payload) => processStatus(payload))
      .filter((status) => status !== undefined);
    expect(statuses).toContain("exited");
    expect(statuses.at(-1)).toBe("ready");
  });

  test("two requests sent at once after a crash start a host only once", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();

    await Promise.all([
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "first" }),
        call("one"),
      ),
      getHandler(handlers, "request")(request(authorityThread, "get_state"), call("one")),
    ]);

    expect(created).toHaveLength(2);
  });

  test("a rename sent after the host crashed starts a host again and renames the chat", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();

    await getHandler(handlers, "rename")(
      { threadId: authorityThread, name: "Renamed after the crash" },
      call("one"),
    );

    expect(created).toHaveLength(2);
    expect(paramsOf(created[1], "set_session_name")).toEqual([{ name: "Renamed after the crash" }]);
  });

  test("a subagent subscription sent after the host crashed starts a host again and applies it", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();

    await getHandler(handlers, "setSubagentSubscription")(
      { threadId: authorityThread, level: "progress" },
      call("one"),
    );

    expect(created).toHaveLength(2);
    expect(paramsOf(created[1], "set_subagent_subscription")).toEqual([{ level: "progress" }]);
  });

  test("message updates asked for after the host crashed start a host again", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();

    await getHandler(handlers, "setEventOptions")(
      { threadId: authorityThread, messageUpdates: "full" },
      call("one"),
    );

    expect(created).toHaveLength(2);
    expect(paramsOf(created[1], "set_event_options")).toEqual([{ messageUpdates: "full" }]);
  });

  test("a viewer that asked for deltas gets a whole message update cut to its increment, others get it whole", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const registration = createA0Runtime(runtimeContext).registrations[0];
    if (registration?.shapeEvent === undefined) throw new Error("missing shapeEvent");
    const handlers = registration.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("phone"));
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("desktop"));
    await getHandler(handlers, "setEventOptions")(
      { threadId: authorityThread, messageUpdates: "delta" },
      call("phone"),
    );
    // The Qt desktop app asks for whole messages, so the chat's host sends them whole to everyone.
    await getHandler(handlers, "setEventOptions")(
      { threadId: authorityThread, messageUpdates: "full" },
      call("desktop"),
    );
    const soFar = { role: "assistant", content: [{ type: "text", text: "Hello world" }] };
    created[0]?.emitEvent({
      type: "message_update",
      messageId: "msg-1",
      message: soFar,
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: " world",
        partial: soFar,
      },
    });
    await until(() => replayed(runtimeContext, authorityThread).length > 0);
    const whole = replayed(runtimeContext, authorityThread).at(-1);
    const stream = chatSessionEventStream(authorityThread);

    const none = new Set<string>();
    const phone = registration.shapeEvent("phone", stream, whole, none);
    expect(phone).toEqual({
      kind: "event",
      event: {
        type: "message_update",
        messageId: "msg-1",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: " world" },
      },
    });
    // One cut form for every delta viewer, not one per connection.
    expect(registration.shapeEvent("phone", stream, whole, none)).toBe(phone);
    expect(registration.shapeEvent("desktop", stream, whole, none)).toBe(whole);
    expect(registration.shapeEvent("no-preference", stream, whole, none)).toBe(whole);
    // Asked for in the hello, before any preference: the replay of a chat's open is cut already.
    const wants = new Set(["message-deltas", "light-results"]);
    expect(registration.shapeEvent("no-preference", stream, whole, wants)).toBe(phone);

    // A finished tool result, for a client that takes it light: its row without its output, one form for all of them.
    const result = {
      kind: "event",
      event: {
        type: "message_end",
        messageId: "msg-2",
        message: {
          role: "toolResult",
          toolCallId: "call-1",
          toolName: "bash",
          content: [{ type: "text", text: "x".repeat(50_000) }],
          isError: true,
          timestamp: 5,
        },
      },
    };
    const light = registration.shapeEvent("page", stream, result, wants);
    expect(JSON.stringify(light).length).toBeLessThan(400);
    expect(light).toMatchObject({
      event: {
        messageId: "msg-2",
        message: {
          role: "toolResult",
          toolCallId: "call-1",
          isError: true,
          timestamp: 5,
          outputCut: true,
        },
      },
    });
    expect(registration.shapeEvent("other", stream, result, wants)).toBe(light);
    expect(registration.shapeEvent("older-app", stream, result, none)).toBe(result);
  });

  test("a chat whose host stopped before the chat was saved is not started again, and says why", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({ ...context(created), sessionFileExists: async () => false });
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();

    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "hello again" }),
        call("one"),
      ),
    ).rejects.toMatchObject({
      appError: {
        code: "omp_exited",
        message: expect.stringContaining("before this chat was saved"),
      },
    });
    expect(created).toHaveLength(1);
  });

  test("a failed start leaves the chat able to try again on the next request", async () => {
    const created: FakeChatHost[] = [];
    const processRegistry = registryKeeping(created, (process) => {
      // The host started for the first request after the crash cannot start; the next one can.
      if (created.length === 1) {
        process.startFailure = new AppFailure({
          code: "omp_exited",
          message: "omp could not start",
          retryable: true,
        });
      }
    });
    const handlers = handlersFor({ ...context(created), processRegistry });
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();

    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "try" }),
        call("one"),
      ),
    ).rejects.toMatchObject({ appError: { message: "omp could not start" } });
    await expect(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "try again" }),
        call("one"),
      ),
    ).resolves.toEqual({ resultFollows: true });
    expect(created).toHaveLength(3);
  });

  test("a request the browser cancelled while its chat started again is refused as cancelled, and never reaches the new host", async () => {
    const created: FakeChatHost[] = [];
    const processRegistry = registryKeeping(created, (process) => {
      // The host started after the crash holds its hello: the chat is still starting when the browser gives up.
      if (created.length === 1) process.holdHello = true;
    });
    const handlers = handlersFor({ ...context(created), processRegistry });
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    created[0]?.crash();
    const controller = new AbortController();
    const sent = Promise.resolve(
      getHandler(handlers, "request")(
        request(authorityThread, "prompt", { text: "never sent" }),
        call("one", controller.signal),
      ),
    );
    await until(() => created.length >= 2);
    const revived = created[1];
    if (revived === undefined) throw new Error("the host was not started again");

    controller.abort("cancelled");
    revived.sendHello();

    await expect(sent).rejects.toMatchObject({ appError: { code: "cancelled" } });
    expect(revived.methods).not.toContain("prompt");
  });

  test("an open whose connection closed while it waited adds no viewer and starts no host", async () => {
    const created: FakeChatHost[] = [];
    const processRegistry = registryKeeping(created);
    // The chat's host is still stopping, so the open waits for it to be gone.
    const stop = Promise.withResolvers<void>();
    processRegistry.whenGone = () => stop.promise;
    const chatPort = createA0Runtime({ ...context(created), processRegistry }).registrations[0];
    if (chatPort === undefined) throw new Error("missing A0 registration");
    const controller = new AbortController();
    const opened = getHandler(chatPort.handlers as HandlerSet, "open")(
      { threadId: authorityThread },
      call("tab", controller.signal),
    );

    // The tab closes while the open waits: the dispatcher aborts the call, then releases the connection.
    controller.abort("connection_closed");
    await chatPort.onConnectionClosed?.("tab");
    stop.resolve();

    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    expect(created).toHaveLength(0);
    expect(processRegistry.has(authorityThread)).toBe(false);
  });
});

describe("the chat session runtime: renames, whether or not the chat is open", () => {
  test("an open chat is renamed by its own host, which stays up", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    await expect(
      getHandler(handlers, "rename")(
        { threadId: authorityThread, name: "Renamed open" },
        call("one"),
      ),
    ).resolves.toBeNull();
    expect(created).toHaveLength(1);
    expect(paramsOf(created[0], "set_session_name")).toEqual([{ name: "Renamed open" }]);
    expect(created[0]?.status).toBe("running");
  });

  test("a chat nobody has open is renamed by a short-lived host that stops once the title is saved", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await expect(
      getHandler(handlers, "rename")(
        { threadId: authorityThread, name: "Closed rename" },
        call("one"),
      ),
    ).resolves.toBeNull();
    const host = created[0];
    expect(created).toHaveLength(1);
    expect(host?.args).toEqual(["--resume", authorityFile]);
    expect(paramsOf(host, "set_session_name")).toEqual([{ name: "Closed rename" }]);
    expect(host?.status).toBe("stopped");
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("a chat another viewer has open keeps its host when one viewer renames it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("two"));
    await getHandler(handlers, "rename")(
      { threadId: authorityThread, name: "Shared" },
      call("one"),
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.status).toBe("running");
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(true);
  });

  test("refuses to rename a chat another omp is writing: the check runs once the host is up, and nothing is written", async () => {
    const created: FakeChatHost[] = [];
    const seen: { hosts: number; asked: string[] } = { hosts: 0, asked: [] };
    const runtimeContext: A0PortContext = {
      ...context(created),
      harnesses: ompStandIn({
        heldElsewhere: async ({ id, file }, { thorough = false, ownPid } = {}) => {
          // The open's own look, before its host is up, finds nobody.
          if (!thorough) return "no";
          seen.hosts = created.length;
          seen.asked.push(`${id} ${file} host ${ownPid}`);
          return "yes";
        },
      }),
    };
    const handlers = handlersFor(runtimeContext);
    await expect(
      getHandler(handlers, "rename")({ threadId: authorityThread, name: "Busy" }, call("one")),
    ).rejects.toMatchObject({
      appError: {
        code: "conflict",
        message: expect.stringMatching(/It is in use outside the app/),
      },
    });
    // The fake host reports pid 777: the check must be told it, so the host is not taken for another omp.
    expect(seen).toEqual({ hosts: 1, asked: [`${authorityThread} ${authorityFile} host 777`] });
    const host = created[0];
    expect(paramsOf(host, "set_session_name")).toEqual([]);
    expect(host?.status).toBe("stopped");
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
  });

  test("refuses to rename a chat while the app can't tell whether another omp is writing it, and writes nothing", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({
      ...context(created),
      harnesses: ompStandIn({ heldElsewhere: async () => "unknown" }),
    });
    await expect(
      getHandler(handlers, "rename")({ threadId: authorityThread, name: "Unknown" }, call("one")),
    ).rejects.toMatchObject({ appError: { code: "unavailable" } });
    expect(paramsOf(created[0], "set_session_name")).toEqual([]);
    expect(created[0]?.status).toBe("stopped");
  });

  test("a chat that does not exist cannot be renamed", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor({ ...context(created), resolveThread: async () => undefined });
    await expect(
      getHandler(handlers, "rename")({ threadId: authorityThread, name: "Gone" }, call("one")),
    ).rejects.toMatchObject({ appError: { code: "not_found" } });
    expect(created).toHaveLength(0);
  });

  test("a rename omp saved to a copy of the chat is reported, and the copy's host is stopped", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext: A0PortContext = {
      ...context(created),
      processRegistry: registryKeeping(created, (process) => {
        // omp writes to a copy when another live process holds the chat's file.
        process.nextIdentity = {
          threadId: ThreadId.parse("omp-copy-a0-7"),
          sessionFile: SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/copy-a0-7.jsonl")),
        };
      }),
    };
    const handlers = handlersFor(runtimeContext);
    await expect(
      getHandler(handlers, "rename")({ threadId: authorityThread, name: "Copied" }, call("one")),
    ).rejects.toMatchObject({ appError: { code: "conflict" } });
    expect(paramsOf(created[0], "set_session_name")).toEqual([{ name: "Copied" }]);
    expect(created[0]?.status).toBe("stopped");
    expect(runtimeContext.processRegistry.has(authorityThread)).toBe(false);
  });
});

describe("the chat session runtime: a chat an earlier server left running, on another omp (D2)", () => {
  const spare: FakeIdentity = {
    threadId: ThreadId.parse("omp-session-left-running"),
    sessionFile: SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/left-running.jsonl")),
  };

  /** This server starts and finds the chat's host running, on an omp of its own: restarted once it settles. */
  function adoptLeftRunning(
    saved: () => boolean,
    release: Pick<ChatHostHello, "harness" | "version" | "ompVersion"> = { ompVersion: "18.12.5" },
    holdState?: Promise<void>,
  ) {
    const created: FakeChatHost[] = [];
    const runtimeContext: A0PortContext = {
      ...context(created, spare),
      sessionFileExists: async () => saved(),
    };
    const left = new FakeChatHost({ threadId: spare.threadId, folder }, spare);
    left.holdState = holdState;
    const runtime = createA0Runtime(runtimeContext);
    runtime.adopt(
      left,
      {
        kind: "hello",
        protocol: 1,
        ...release,
        methods: [...CHAT_HOST_METHODS],
        session: { id: spare.threadId, file: spare.sessionFile, cwd: folder },
      },
      { restartWhenSettled: true },
    );
    return { created, left, registry: runtimeContext.processRegistry, runtime };
  }

  test("one that writes a summary somebody asked for is restarted once that is there", async () => {
    const state = Promise.withResolvers<void>();
    const { created, left } = adoptLeftRunning(() => true, undefined, state.promise);
    left.extraState = { isSettled: false };
    state.resolve();
    await ticks(30);
    expect(created).toHaveLength(0);
    left.extraState = { isSettled: true };
    left.emitEvent({
      type: "auto_compaction_end",
      action: "context-full",
      aborted: false,
      willRetry: false,
    });
    await ticks(30);
    expect(left.status).toBe("stopped");
    expect(created).toHaveLength(1);
  });

  test("one omp never saved (a spare kept ready for a new chat) is stopped once settled, not restarted", async () => {
    const { created, left, registry } = adoptLeftRunning(() => false);
    await ticks(30);
    expect(left.status).toBe("stopped");
    expect(created).toHaveLength(0);
    expect(registry.has(spare.threadId)).toBe(false);
  });

  test("a server that ends while it still takes a chat over, or opens one, leaves its omp running for the next one", async () => {
    /** The server's end writes first what waits in its chats. */
    const writesFirst = (registry: OmpProcessRegistry) => {
      const closeAll = registry.closeAll.bind(registry);
      registry.closeAll = async () => {
        await ticks(30);
        await closeAll();
      };
    };
    const { created, left, registry, runtime } = adoptLeftRunning(
      () => true,
      undefined,
      new Promise(() => undefined),
    );
    writesFirst(registry);
    // It lets go of an omp without ending it.
    Object.assign(left, { release: async () => undefined });
    await until(() => left.methods.includes("get_state"));
    await runtime.dispose();
    await ticks(30);
    expect(left.status).toBe("running");
    expect(created).toHaveLength(0);

    const runtimeContext = context(created, spare, { holdHello: true });
    writesFirst(runtimeContext.processRegistry);
    const opening = createA0Runtime(runtimeContext);
    const handlers = opening.registrations[0]?.handlers as HandlerSet;
    const opened = Promise.resolve(
      getHandler(handlers, "open")({ threadId: spare.threadId }, call("one")),
    ).catch(() => "ended");
    await until(() => created[0]?.status === "running");
    Object.assign(created[0] ?? {}, { release: async () => undefined });
    await opening.dispose();
    expect(await opened).toBe("ended");
    await ticks(30);
    expect(created[0]?.status).toBe("running");
  });

  test("one of another harness is restarted on that one's program", async () => {
    const { created } = adoptLeftRunning(() => true, { harness: "echo", version: "1.0.0" });
    await ticks(30);
    expect(created.map(({ harness }) => harness)).toEqual(["echo"]);
  });

  test("a page that opens one of another harness before its program said hello has its first question answered", async () => {
    const runtimeContext: A0PortContext = {
      ...context([], spare),
      harnesses: new Harnesses(harnessStandIn("omp"), [harnessStandIn("echo")]),
    };
    const runtime = createA0Runtime(runtimeContext);
    const left = new FakeChatHost({ threadId: spare.threadId, folder, harness: "echo" }, spare);
    left.holdHello = true;
    runtime.adopt(
      left,
      {
        kind: "hello",
        protocol: 1,
        harness: "echo",
        version: "1.0.0",
        methods: [...CHAT_HOST_METHODS],
        session: { id: spare.threadId, file: spare.sessionFile, cwd: folder },
      },
      { restartWhenSettled: false },
    );
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ threadId: spare.threadId }, call("page"));
    const state = Promise.resolve(
      getHandler(handlers, "request")(request(spare.threadId, "get_state"), call("page")),
    ).catch((error: unknown) => (error as Error).message);
    await ticks();
    left.sendHello();
    expect(await state).toEqual(expect.objectContaining({ sessionId: spare.threadId }));
    await runtimeContext.processRegistry.closeAll();
  });

  test("a saved one is restarted on this server's omp once settled", async () => {
    const { created, left, registry } = adoptLeftRunning(() => true);
    await ticks(30);
    expect(created).toHaveLength(1);
    expect(created[0]?.args).toEqual(["--resume", spare.sessionFile]);
    expect(left.status).toBe("stopped");
    expect(registry.has(spare.threadId)).toBe(true);
  });

  test("its restart is not cut off by the idle close: the new omp, unwatched and settled at its hello, is not stopped before the restart is done", async () => {
    // 2026-11-19, the omp update's switch: after the app's restart every adopted chat is unwatched, so the idle close asked
    // the oldest whether they had settled while they restarted; the new omp said yes right at its hello and was stopped,
    // and the restart failed ("omp stopped before it answered"), so the switch went back.
    const created: FakeChatHost[] = [];
    const warned: string[] = [];
    const logger: Logger = {
      path: "",
      info: () => undefined,
      warn: (event) => warned.push(event),
      error: () => undefined,
      addSecret: () => undefined,
      flush: () => Promise.resolve(),
    };
    const runtimeContext: A0PortContext = {
      ...context(created, spare),
      processRegistry: new OmpProcessRegistry({
        idleCloseMs: 1,
        createProcess: fakeHost(created, spare, { holdHello: true }),
      }),
      logger,
    };
    const left = new FakeChatHost({ threadId: spare.threadId, folder }, spare);
    createA0Runtime(runtimeContext).adopt(
      left,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.12.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: spare.threadId, file: spare.sessionFile, cwd: folder },
      },
      { restartWhenSettled: true },
    );
    await until(() => created.length === 1);
    const restarted = created[0];
    if (restarted === undefined) throw new Error("the chat was not restarted");
    // The idle wait runs out while the new omp starts; then it says hello, settled.
    await Bun.sleep(20);
    restarted.sendHello();
    await until(() => paramsOf(restarted, "get_state").length > 0 || warned.length > 0);
    await ticks(30);
    expect(warned).not.toContain("chat_session.restart_failed");
    await runtimeContext.processRegistry.closeAll();
  });

  test("one a page holds before its first reply keeps running, and is restarted once that reply is saved and settled", async () => {
    let saved = false;
    const { created, left, registry } = adoptLeftRunning(() => saved);
    // A page holds the new chat before this server has checked it.
    registry.acquire({ threadId: spare.threadId, folder });
    await ticks(30);
    expect(left.status).not.toBe("stopped");
    expect(created).toHaveLength(0);

    // Its first reply: omp saves the chat, and the host says it has settled.
    saved = true;
    left.emitEvent({ type: "session_settled" });
    await ticks(30);
    expect(created).toHaveLength(1);
    expect(created[0]?.args).toEqual(["--resume", spare.sessionFile]);
    expect(left.status).toBe("stopped");
  });
});

test("a chat whose program has grown gets a new one once it rests, resumed from its file, under those who view it", async () => {
  const created: FakeChatHost[] = [];
  const timer = firingTimer();
  let own = 1_400;
  const runtimeContext: A0PortContext = {
    ...context(created),
    chatMemory: {
      now: () => Date.now() + 24 * 3_600_000,
      timer,
      memoryOf: (pid) => (pid === 777 ? { own, highest: own, limit: 8_192 } : undefined),
    },
  };
  const handlers = handlersFor(runtimeContext);
  await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
  timer.fireAll();
  await ticks(30);
  expect(created).toHaveLength(1);

  // It has grown, but a job of its still runs: not before that has ended too.
  own = 1_900;
  const [first] = created;
  if (first === undefined) throw new Error("missing fake host");
  first.extraState = { isSettled: false };
  timer.fireAll();
  await ticks(30);
  expect(created).toHaveLength(1);
  first.extraState = {};
  first.emitEvent({ type: "session_settled" });
  await until(() => created.length === 2);
  await ticks(30);
  expect(created[1]?.args).toEqual(["--resume", authorityFile]);
  expect(first.status).toBe("stopped");
  expect(runtimeContext.processRegistry.watcherCount(authorityThread)).toBe(1);
});

test("a message sent as a grown chat says it rests is answered by the program it went to, replaced after that", async () => {
  const created: FakeChatHost[] = [];
  const timer = firingTimer();
  let own = 1_400;
  const handlers = handlersFor({
    ...context(created),
    chatMemory: {
      now: () => Date.now() + 24 * 3_600_000,
      timer,
      memoryOf: () => ({ own, highest: own, limit: 8_192 }),
    },
  });
  await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
  timer.fireAll();
  await ticks(30);
  const [first] = created;
  if (first === undefined) throw new Error("missing fake host");
  own = 1_900;
  const said = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  first.holdState = said.promise;
  first.holdPrompt = answered.promise;
  timer.fireAll();
  await ticks(30);
  const sent = getHandler(handlers, "request")(
    { threadId: authorityThread, method: "prompt", params: { text: "hello" } },
    call("one"),
  );
  await ticks(30);
  expect(first.methods).toContain("prompt");
  said.resolve();
  await ticks(30);
  expect(created).toHaveLength(1);
  answered.resolve();
  await sent;
  first.emitEvent({ type: "session_settled" });
  await until(() => created.length === 2);
});

describe("the chat session runtime: a new chat kept ready (#2760)", () => {
  /** A server started in the folder with new chats kept ready, the refresh's timer driven by the test. */
  async function readyInFolder() {
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const base = context(created);
    const handlers = handlersFor({
      ...base,
      serverInfo: { ...base.serverInfo, launchFolder: folder },
      newChatsReady: true,
      spareTimer: timer,
    });
    await ticks(20);
    return { created, timer, handlers };
  }

  test("the server's own folder has one from its start, before a page shows it, and the first new chat there is it (#2768)", async () => {
    const created: FakeChatHost[] = [];
    const base = context(created);
    const launchFolder = base.serverInfo.launchFolder;
    const handlers = handlersFor({ ...base, newChatsReady: true, spareTimer: firingTimer() });
    await ticks(20);
    expect(created.map((host) => [host.folder, host.status])).toEqual([[launchFolder, "running"]]);
    // A page showing the folder starts no other.
    await getHandler(handlers, "prepareNew")({ folderPath: launchFolder }, call("one"));
    await ticks(20);
    expect(created).toHaveLength(1);

    const opened = (await getHandler(handlers, "open")(
      { folderPath: launchFolder, start: "new" },
      call("one"),
    )) as { threadId: ThreadId };
    await ticks(20);
    await getHandler(handlers, "request")(
      { threadId: opened.threadId, method: "prompt", params: { text: "hello" } },
      call("one"),
    );
    // The chat runs on the host started with the server; the one started since is the next ready chat.
    expect(created).toHaveLength(2);
    expect(created[0]?.requests.some((request) => request.method === "prompt")).toBe(true);
    expect(created[1]?.requests.some((request) => request.method === "prompt")).toBe(false);
  });

  test("is replaced by a fresh one before it ages out, and the next new chat opens on the fresh one (#2768)", async () => {
    const { created, timer, handlers } = await readyInFolder();
    expect(created).toHaveLength(1);
    expect(timer.pending()).toBe(1);

    timer.fireAll();
    await ticks(30);
    expect(created).toHaveLength(2);
    expect(created[0]?.status).toBe("stopped");
    expect(created[1]?.status).toBe("running");
    expect(timer.pending()).toBe(1);

    // The open takes the fresh one, so no omp starts for it; only the next ready chat does.
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await ticks(20);
    expect(created).toHaveLength(3);
    expect(created[1]?.status).toBe("running");
    expect(created[2]?.status).toBe("running");
  });

  test("one taken before its refresh is due is not replaced: its refresh is dropped", async () => {
    const { created, timer, handlers } = await readyInFolder();
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await ticks(20);
    // The taken one's refresh is cleared; the next ready chat's is the one due.
    expect(created).toHaveLength(2);
    expect(timer.pending()).toBe(1);
    timer.fireAll();
    await ticks(30);
    expect(created).toHaveLength(3);
    expect(created[0]?.status).toBe("running");
    expect(created[1]?.status).toBe("stopped");
    expect(created[2]?.status).toBe("running");
  });

  test("one from before omp's settings, models or sign-ins changed is not given out: the chat starts with the new ones", async () => {
    const inOmp = (at: number) => ({ harnesses: ompStandIn({ setUpAt: async () => at }) });
    const inTheApp = (at: number) => ({ startsChangedAt: () => at });
    const afterAChange = async (
      ago: number,
      changed: (at: number) => Partial<A0PortContext> = inOmp,
    ) => {
      const created: FakeChatHost[] = [];
      const base = context(created);
      const changedAt = Date.now() - ago;
      const handlers = handlersFor({
        ...base,
        serverInfo: { ...base.serverInfo, launchFolder: folder },
        newChatsReady: true,
        spareTimer: firingTimer(),
        ...changed(changedAt),
      });
      await ticks(20);
      await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
      await ticks(20);
      return created.map((host) => host.status);
    };
    expect(await afterAChange(1_000)).toEqual(["running", "running"]);
    // Changed since it started: it goes, one starts for the chat, and one for the next.
    expect(await afterAChange(-1_000)).toEqual(["stopped", "running", "running"]);
    expect(await afterAChange(1_000, inTheApp)).toEqual(["running", "running"]);
    expect(await afterAChange(-1_000, inTheApp)).toEqual(["stopped", "running", "running"]);
  });

  test("let go at its refresh, it pushes no unwatched chat past the cap: that chat keeps its omp", async () => {
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const base = context(created);
    const handlers = handlersFor({
      ...base,
      // One unwatched chat at most: the chat below fills it, so only the ready chat let go could push it out.
      processRegistry: new OmpProcessRegistry({ maxIdle: 1, createProcess: fakeHost(created) }),
      serverInfo: { ...base.serverInfo, launchFolder: folder },
      newChatsReady: true,
      spareTimer: timer,
    });
    await ticks(20);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await ticks(20);
    await getHandler(handlers, "close")({ threadId: authorityThread }, call("one"));
    await ticks(20);
    // The chat runs on the first host, nobody viewing it; the second is the next ready chat, its refresh due.
    expect(created.map((host) => host.status)).toEqual(["running", "running"]);
    expect(timer.pending()).toBe(1);

    timer.fireAll();
    await ticks(30);
    expect(created.map((host) => host.status)).toEqual(["running", "stopped", "running"]);
  });
});

describe("the chat session runtime: a chat's first message for other pages (#2825)", () => {
  test("is the first prompt sent through this server, trimmed and cut short; a later one keeps it, a new session clears it", async () => {
    const created: FakeChatHost[] = [];
    const handlers = handlersFor(context(created));
    const opened = (await getHandler(handlers, "open")(
      { folderPath: folder, start: "new" },
      call("one"),
    )) as { threadId: ThreadId };
    await ticks(20);
    const firstOf = () =>
      getHandler(handlers, "firstPrompts")({ threadIds: [opened.threadId] }, call("two"));
    const send = (method: string, params: Record<string, unknown>) =>
      getHandler(handlers, "request")({ threadId: opened.threadId, method, params }, call("one"));
    expect(await firstOf()).toEqual([]);

    await send("prompt", { text: `  ${"x".repeat(250)}  ` });
    await send("prompt", { text: "a later message" });
    expect(await firstOf()).toEqual([{ threadId: opened.threadId, text: "x".repeat(200) }]);
    // A chat this server holds no message for is left out.
    expect(
      await getHandler(handlers, "firstPrompts")(
        { threadIds: [ThreadId.parse("omp-session-unknown")] },
        call("two"),
      ),
    ).toEqual([]);

    await send("new_session", {});
    expect(await firstOf()).toEqual([]);
  });
});

describe("the chat session runtime: a chat whose omp ended by itself", () => {
  /** A chat one connection has open, on a timer the test fires. */
  async function opened(configure: (process: FakeChatHost) => void = () => undefined) {
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const runtimeContext = {
      ...context(created),
      processRegistry: registryKeeping(created, configure),
      usageResumeClock: { now: Date.now, timer },
    };
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const [first] = created;
    if (first === undefined) throw new Error("missing fake host");
    /** The chat's events, as a page opened now is told them again. */
    const events = () =>
      replayed(runtimeContext, authorityThread).flatMap((payload) => {
        const { kind, event } = payload as { kind: string; event?: { type: string } };
        return kind === "event" && event !== undefined ? [event as Record<string, unknown>] : [];
      });
    return { created, handlers, timer, first, events };
  }

  test("a page opened after omp was started anew hears the half reply it ended in, though the next one has its number", async () => {
    const { created, timer, first, events } = await opened();
    const words = (text: string) => ({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant", content: [{ type: "text", text }] },
      assistantMessageEvent: { type: "text_end", contentIndex: 0, content: text },
    });
    first.emitEvent({ type: "agent_start" });
    first.emitEvent(words("half a reply"));
    // The two are told apart by when they were started, which is never the same millisecond but here.
    await Bun.sleep(2);
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 1);
    created[1]?.emitEvent({ type: "agent_start" });
    created[1]?.emitEvent({
      type: "message_end",
      messageId: "msg-1",
      message: { role: "assistant", content: [{ type: "text", text: "the next reply" }] },
    });
    await until(() => JSON.stringify(events()).includes("the next reply"));
    expect(JSON.stringify(events())).toContain("half a reply");
  });

  test("the pages are told that a paused chat goes on, let go on while it had no omp", async () => {
    const { handlers, first, events } = await opened();
    await getHandler(handlers, "request")(
      { threadId: authorityThread, method: "pause", params: {} },
      call("one"),
    );
    first.crash();
    await getHandler(handlers, "request")(
      { threadId: authorityThread, method: "resume", params: {} },
      call("one"),
    );
    expect(
      events()
        .filter(({ type }) => type === "pause_changed")
        .at(-1),
    ).toEqual({
      type: "pause_changed",
      pausedAt: null,
    });
  });

  test("the pages are told that a message waits no more, once a new omp begins its turn with it", async () => {
    const { created, timer, first, events } = await opened();
    first.emitEvent({
      type: "queue_update",
      steering: [],
      followUp: ["the tests", "then stop"],
      liveSteered: 0,
    });
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 2);
    await ticks();
    expect(
      events()
        .filter(({ type }) => type === "queue_update")
        .map(({ followUp }) => followUp),
    ).toEqual([["the tests", "then stop"], ["then stop"], []]);
  });

  test("what a new omp is still to be given stands in the pages' queue, whatever that omp says of its own", async () => {
    const { created, timer, first, events } = await opened((process) => {
      const result = process.resultOf.bind(process);
      const has: string[] = [];
      process.resultOf = (asked) => {
        if (asked.method === "prompt" && created.length > 1) {
          has.push(String((asked.params as { text: string }).text));
          process.emitEvent({
            type: "queue_update",
            steering: [...has],
            followUp: [],
            liveSteered: 0,
          });
        }
        return result(asked);
      };
    });
    const picture = { type: "image", data: "cGljdHVyZQ==", mimeType: "image/png" };
    first.emitEvent({
      type: "queue_update",
      steering: ["one", "two", "three"],
      followUp: [],
      liveSteered: 0,
      images: { steering: [[], [], [picture]], followUp: [] },
    });
    const before = events().length;
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 3);
    await ticks();
    const told = events()
      .slice(before)
      .filter(({ type }) => type === "queue_update");
    expect(told.map(({ steering }) => steering)).toEqual([
      ["one", "two", "three"],
      ["one", "two", "three"],
      ["one", "two", "three"],
    ]);
    expect(told[0]?.images).toEqual({ steering: [[], [], [picture]], followUp: [] });
  });

  /** A message that waited goes to the chat's next omp, which ends it before its turn: it waits here until omp rests. */
  async function endedBeforeItsTurn(answers: Readonly<Record<string, unknown>>) {
    let quiet = true;
    const { created, handlers, timer, first, events } = await opened((process) => {
      const result = process.resultOf.bind(process);
      process.resultOf = (asked) => answers[String(asked.method)] ?? result(asked);
      const emit = process.emitEvent.bind(process);
      process.emitEvent = (event) => {
        if (!quiet || !["prompt_result", "session_settled"].includes(String(event.type)))
          emit(event);
      };
    });
    const waiting = () =>
      events()
        .filter(({ type }) => type === "queue_update")
        .at(-1)?.followUp;
    first.emitEvent({
      type: "queue_update",
      steering: [],
      followUp: ["the tests"],
      liveSteered: 0,
    });
    first.crash();
    timer.fireAll();
    const prompts = () => created[1]?.requests.filter(({ method }) => method === "prompt") ?? [];
    await until(() => prompts().length === 1);
    await ticks();
    expect(waiting()).toEqual([]);

    /** What the omp says of its own accord is heard only so. */
    const says = (event: Parameters<FakeChatHost["emitEvent"]>[0]): void => {
      quiet = false;
      created[1]?.emitEvent(event);
      quiet = true;
    };
    const noTurn = () =>
      says({
        type: "prompt_result",
        requestId: prompts().at(-1)?.id,
        agentInvoked: true,
        status: "aborted",
        sessionSettled: false,
      });
    noTurn();
    expect(waiting()).toEqual(["the tests"]);
    const asks = (method: string, params: Record<string, unknown>) =>
      getHandler(handlers, "request")(request(authorityThread, method, params), call("one"));
    return { waiting, prompts, says, noTurn, asks };
  }

  test("a message that waited and was ended before its turn, by a summary say, waits on and is given again once omp rests", async () => {
    const { waiting, prompts, says, noTurn, asks } = await endedBeforeItsTurn({
      abort_and_restore_queue: { steering: [], followUp: [] },
    });
    says({ type: "auto_compaction_start", reason: "manual", action: "context-full" });
    says({ type: "session_settled" });
    await until(() => prompts().length === 2);
    await ticks();
    expect(waiting()).toEqual([]);

    // The app's own stop, as of a job, gives nothing back: it waits on.
    noTurn();
    await asks("abort", {});
    expect(waiting()).toEqual(["the tests"]);
    // A Stop gives it back, and it begins no turn after it.
    expect(await asks("abort_and_restore_queue", {})).toEqual({
      steering: [{ text: "the tests" }],
      followUp: [],
    });
    expect(waiting()).toEqual([]);
    says({ type: "session_settled" });
    await ticks();
    expect(prompts().length).toBe(2);
  });

  test("a message that waits here until omp rests is taken back by Edit, and not said then", async () => {
    const { waiting, prompts, says, asks } = await endedBeforeItsTurn({
      remove_queued_message: { removed: false },
    });
    const edit = { message: "the tests", queue: "followUp" };
    expect(await asks("remove_queued_message", edit)).toEqual({ removed: true, text: "the tests" });
    expect(waiting()).toEqual([]);
    expect(await asks("remove_queued_message", edit)).toEqual({ removed: false });
    says({ type: "session_settled" });
    await ticks();
    expect(prompts().length).toBe(1);
  });

  test("a Stop gives back a message or a command that waited, though the new omp had taken it and begun no turn", async () => {
    for (const waited of ["and the tests", "/review the tests"]) {
      let begins = false;
      const { created, handlers, timer, first } = await opened((process) => {
        const result = process.resultOf.bind(process);
        process.resultOf = (asked) => {
          if (asked.method !== "abort_and_restore_queue") return result(asked);
          if (begins) process.emitEvent({ type: "agent_start" });
          return { steering: [], followUp: [] };
        };
        // omp says nothing of the turn it prepares.
        const emit = process.emitEvent.bind(process);
        process.emitEvent = (event) => {
          if (!["prompt_result", "session_settled"].includes(String(event.type))) emit(event);
        };
      });
      const stop = () =>
        getHandler(handlers, "request")(
          request(authorityThread, "abort_and_restore_queue", {}),
          call("one"),
        );
      first.emitEvent({ type: "agent_start" });
      first.emitEvent({
        type: "queue_update",
        steering: [waited],
        followUp: [],
        liveSteered: 0,
      });
      // Asked as omp is gone: the next one is not told to go on with the reply.
      first.crash();
      await ticks();
      expect(await stop()).toEqual({ steering: [{ text: waited }], followUp: [] });
      expect(paramsOf(created[1], "prompt").map(({ text }) => text)).toEqual([waited]);

      // Begun by the time omp has the Stop, it stands in the chat.
      begins = true;
      created[1]?.emitEvent({
        type: "queue_update",
        steering: ["more"],
        followUp: [],
        liveSteered: 0,
      });
      created[1]?.crash();
      timer.fireAll();
      await until(() => paramsOf(created[2], "prompt").length === 1);
      expect(await stop()).toEqual({ steering: [], followUp: [] });
    }
  });

  test("starts again, goes on with the reply it was cut off in, and gets what waited in its queue, in order", async () => {
    const { created, handlers, timer, first } = await opened();
    first.emitEvent({ type: "agent_start" });
    const image = { type: "image", data: "AA==", mimeType: "image/png" };
    first.emitEvent({
      type: "queue_update",
      steering: ["and the tests"],
      followUp: ["then this picture", "then stop"],
      liveSteered: 0,
      images: { steering: [[]], followUp: [[image], []] },
    });
    first.crash();
    await ticks();
    expect(created).toHaveLength(1);

    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 4);
    const [word, ...queued] = paramsOf(created[1], "prompt");
    expect(word?.streamingBehavior).toBe("steer");
    expect(splitAppNotice(String(word?.text))).toMatchObject({
      source: "restart",
      text: expect.stringContaining("omp exited"),
    });
    expect(queued).toEqual([
      { text: "and the tests", streamingBehavior: "steer" },
      { text: "then this picture", images: [image], streamingBehavior: "followUp" },
      { text: "then stop", streamingBehavior: "followUp" },
    ]);

    // It ends again soon after: started once more, but not told to go on once more.
    created[1]?.emitEvent({ type: "agent_start" });
    created[1]?.crash();
    timer.fireAll();
    await until(() => created.length === 3);
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "what happened?" }),
      call("one"),
    );
    expect(paramsOf(created[2], "prompt")).toEqual([{ text: "what happened?" }]);
  });

  test("ending soon after each start, it is started again later each time; after a good while it is as before", async () => {
    const created: FakeChatHost[] = [];
    const fires = firingTimer();
    const waits: number[] = [];
    const timer = {
      setTimeout: (run: () => void, ms: number) => {
        waits.push(ms);
        return fires.setTimeout(run);
      },
      clearTimeout: fires.clearTimeout,
    };
    const handlers = handlersFor({
      ...context(created),
      processRegistry: registryKeeping(created),
      usageResumeClock: { now: Date.now, timer },
    });
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const now = spyOn(Date, "now");
    try {
      const ends = async (nth: number) => {
        waits.length = 0;
        created[nth]?.crash();
        await until(() => waits.length === 1);
        fires.fireAll();
        await until(() => created.length === nth + 2);
        await ticks(20);
        return waits[0];
      };
      const waited: (number | undefined)[] = [];
      for (const nth of [0, 1, 2, 3]) waited.push(await ends(nth));
      expect(waited).toEqual([2_000, 60_000, 300_000, 300_000]);
      const real = Date.now();
      now.mockImplementation(() => real + 60 * 60_000);
      expect(await ends(4)).toBe(2_000);
    } finally {
      now.mockRestore();
    }
  });

  test("a goal it worked on as it ended goes on in the new process; one that rested does not", async () => {
    const { created, timer, first } = await opened();
    const goal = (enabled: boolean) => ({ type: "goal_updated", goal: null, state: { enabled } });
    first.emitEvent(goal(true));
    first.emitEvent({ type: "agent_start" });
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 1);
    expect(paramsOf(created[1], "goal")).toEqual([{ op: "resume" }]);

    // The next one has it on and is at rest: its end cuts nothing off.
    created[1]?.emitEvent(goal(true));
    created[1]?.emitEvent({ type: "agent_start" });
    created[1]?.emitEvent({ type: "session_settled" });
    created[1]?.crash();
    timer.fireAll();
    await until(() => created.length === 3);
    await ticks();
    expect(paramsOf(created[2], "goal")).toEqual([]);
  });

  test("paused in the middle of a reply as it ended, it is told so once it is to go on, and not once it was stopped", async () => {
    for (const stop of [false, true]) {
      const { created, handlers, timer, first } = await opened();
      const ask = (method: string) =>
        getHandler(handlers, "request")(request(authorityThread, method, {}), call("one"));
      first.emitEvent({ type: "agent_start" });
      await ask("pause");
      first.crash();
      timer.fireAll();
      await until(() => paramsOf(created[1], "pause").length === 1);
      await ticks();
      expect(paramsOf(created[1], "prompt")).toEqual([]);
      if (stop) await ask("abort");
      await ask("resume");
      await ticks();
      expect(
        paramsOf(created[1], "prompt").map(({ text }) => splitAppNotice(String(text))),
      ).toEqual(stop ? [] : [expect.objectContaining({ source: "restart" })]);
    }
  });

  test("ending again before the turn of that word began, it is told once more", async () => {
    const { created, handlers, timer, first } = await opened();
    const ask = (method: string) =>
      getHandler(handlers, "request")(request(authorityThread, method, {}), call("one"));
    first.emitEvent({ type: "agent_start" });
    await ask("pause");
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "pause").length === 1);
    await ticks();
    const second = created[1];
    if (second === undefined) throw new Error("missing fake host");
    // omp takes the word, and says nothing of its turn yet.
    const emit = second.emitEvent.bind(second);
    second.emitEvent = (event) => {
      if ((event as { readonly type?: string }).type === "pause_changed") emit(event);
    };
    await ask("resume");
    await until(() => paramsOf(second, "prompt").length === 1);
    await ticks();
    second.crash();
    timer.fireAll();
    await until(() => paramsOf(created[2], "prompt").length === 1);
    expect(paramsOf(created[2], "prompt")).toEqual(paramsOf(second, "prompt"));
  });

  test("ending in a reply that was stopped, it is not told to go on", async () => {
    const { created, handlers, timer, first } = await opened();
    first.emitEvent({ type: "agent_start" });
    await getHandler(handlers, "request")(request(authorityThread, "abort", {}), call("one"));
    first.crash();
    timer.fireAll();
    await until(() => created.length === 2);
    await ticks();
    expect(paramsOf(created[1], "prompt")).toEqual([]);
  });

  test("restarted by hand in the middle of a reply, then ending at rest, it is not told to go on", async () => {
    const { created, handlers, timer, first } = await opened();
    first.emitEvent({ type: "agent_start" });
    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    expect(created).toHaveLength(2);

    created[1]?.crash();
    timer.fireAll();
    await until(() => created.length === 3);
    await ticks();
    expect(paramsOf(created[2], "prompt")).toEqual([]);
  });

  test("ending while it prepares a message's turn, it gets the message again; not one it answered or never took", async () => {
    const { created, handlers, timer, first } = await opened();
    const send = (text: string) =>
      getHandler(handlers, "request")(request(authorityThread, "prompt", { text }), call("one"));
    await send("answered");
    // omp took it, and says nothing of its turn yet.
    first.emitEvent = () => undefined;
    await send("in the works");
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 1);
    expect(paramsOf(created[1], "prompt")).toEqual([
      { text: "in the works", streamingBehavior: "steer" },
    ]);

    await ticks();
    const second = created[1];
    if (second === undefined) throw new Error("missing fake host");
    second.holdPrompt = new Promise(() => undefined);
    const untaken = send("the page sends this again itself");
    await until(() => paramsOf(second, "prompt").length === 2);
    second.crash();
    await expect(untaken).rejects.toThrow();
    timer.fireAll();
    await until(() => created.length === 3);
    await ticks();
    expect(paramsOf(created[2], "prompt")).toEqual([]);
  });

  test("a Stop pressed just before the chat's omp is restarted gives back no message that the new omp has begun", async () => {
    // How far the Stop has come as the restart begins, in steps.
    for (let step = 0; step < 10; step += 1) {
      const { created, handlers, timer, first } = await opened((process) => {
        const result = process.resultOf.bind(process);
        process.resultOf = (asked) => {
          if (asked.method !== "abort_and_restore_queue") return result(asked);
          process.emitEvent({ type: "agent_start" });
          return { steering: [], followUp: [] };
        };
        // omp says nothing of the turn it prepares.
        const emit = process.emitEvent.bind(process);
        process.emitEvent = (event) => {
          if (!["prompt_result", "session_settled"].includes(String(event.type))) emit(event);
        };
      });
      first.emitEvent({ type: "queue_update", steering: ["one"], followUp: [], liveSteered: 0 });
      first.crash();
      timer.fireAll();
      await until(() => paramsOf(created[1], "prompt").length === 1);
      await ticks();
      const stopped = getHandler(handlers, "request")(
        request(authorityThread, "abort_and_restore_queue", {}),
        call("one"),
      );
      for (let left = step; left > 0; left -= 1) await Promise.resolve();
      await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
      // Begun, it stands in the chat.
      expect({ step, back: await stopped }).toEqual({ step, back: { steering: [], followUp: [] } });
    }
  });

  test("ending or restarted before it began any of the messages it took, the next one gets them all, in their order", async () => {
    for (const byHand of [false, true]) {
      const queue = { type: "queue_update", steering: [], followUp: [], liveSteered: 0 };
      const { created, handlers, timer, first } = await opened((process) => {
        // Its own queue, empty as it starts, takes nothing away.
        process.startupEvents = [queue];
      });
      const send = (text: string) =>
        getHandler(handlers, "request")(request(authorityThread, "prompt", { text }), call("one"));
      const emit = first.emitEvent.bind(first);
      first.emitEvent = () => undefined;
      await send("one");
      await send("two");
      emit({ ...queue, followUp: ["three"] });
      if (byHand) await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
      else {
        first.crash();
        timer.fireAll();
      }
      await until(() => paramsOf(created[1], "prompt").length === 3);
      expect(paramsOf(created[1], "prompt").map(({ text }) => text)).toEqual([
        "one",
        "two",
        "three",
      ]);
    }
  });

  test("what the next one refused is given to it again once it comes to rest", async () => {
    let starts = 0;
    const { created, timer, first } = await opened((process) => {
      starts += 1;
      // As while nobody is signed in.
      if (starts === 2) process.refuse.set("prompt", 1);
    });
    first.emitEvent({ type: "queue_update", steering: ["one"], followUp: [], liveSteered: 0 });
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 1);
    await ticks();
    created[1]?.emitEvent({ type: "session_settled" });
    await until(() => paramsOf(created[1], "prompt").length === 2);
    await ticks();
    created[1]?.emitEvent({ type: "session_settled" });
    await ticks();
    expect(paramsOf(created[1], "prompt").map(({ text }) => text)).toEqual(["one", "one"]);
  });

  test("a message that waits behind the others in a paused chat is given to the next one once", async () => {
    const { created, handlers, timer, first } = await opened();
    const emit = first.emitEvent.bind(first);
    first.emitEvent = () => undefined;
    const said = { text: "later", streamingBehavior: "followUp" };
    await getHandler(handlers, "request")(request(authorityThread, "prompt", said), call("one"));
    emit({ type: "queue_update", steering: [], followUp: ["later"], liveSteered: 0 });
    first.crash();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length > 0);
    await ticks();
    expect(paramsOf(created[1], "prompt")).toEqual([said]);
  });

  test("ending again while it is given what waited, it is started once more and gets the rest, and none twice", async () => {
    let starts = 0;
    const { created, timer, first } = await opened((process) => {
      starts += 1;
      if (starts !== 2) return;
      const write = process.writeLine.bind(process);
      process.writeLine = (line) => {
        process.exitOnWrite = paramsOf(process, "prompt").length === 1;
        return write(line);
      };
    });
    const image = { type: "image", data: "AA==", mimeType: "image/png" };
    first.emitEvent({
      type: "queue_update",
      steering: ["one", "two"],
      followUp: ["three"],
      liveSteered: 0,
      images: { steering: [[], [image]], followUp: [[]] },
    });
    first.crash();
    timer.fireAll();
    await until(() => created[1]?.status === "exited");
    await ticks();
    timer.fireAll();
    await until(() => paramsOf(created[2], "prompt").length === 2);
    expect(paramsOf(created[1], "prompt").map(({ text }) => text)).toEqual(["one"]);
    expect(paramsOf(created[2], "prompt")).toEqual([
      { text: "two", images: [image], streamingBehavior: "steer" },
      { text: "three", streamingBehavior: "followUp" },
    ]);
  });

  test("gets the waiting messages before a new one that is what starts it again, and none twice", async () => {
    const { created, handlers, timer, first } = await opened();
    first.emitEvent({ type: "queue_update", steering: [], followUp: ["first"], liveSteered: 0 });
    first.crash();
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "second" }),
      call("one"),
    );
    timer.fireAll();
    await ticks();
    expect(created).toHaveLength(2);
    expect(paramsOf(created[1], "prompt")).toEqual([
      { text: "first", streamingBehavior: "followUp" },
      { text: "second" },
    ]);
  });

  test("stays as it is when it did nothing and nobody has it open; one that does not start is tried three times", async () => {
    const idle = await opened();
    await getHandler(idle.handlers, "close")({ threadId: authorityThread }, call("one"));
    idle.first.crash();
    idle.timer.fireAll();
    await ticks();
    expect(idle.created).toHaveLength(1);

    let starts = 0;
    const failing = await opened((process) => {
      starts += 1;
      if (starts > 1)
        process.startFailure = new AppFailure({
          code: "omp_exited",
          message: "Could not start omp. No memory.",
          retryable: true,
        });
    });
    failing.first.crash();
    for (let round = 0; round < 6; round += 1) {
      failing.timer.fireAll();
      await ticks(30);
    }
    expect(failing.created).toHaveLength(4);
  });
});

describe("the chat session runtime: messages waiting in a chat outlive its omp and the server", () => {
  const scratch = join(globalThis.process.cwd(), ".data", `waiting-${crypto.randomUUID()}`);
  afterAll(async () => {
    await removeTree(scratch);
  });
  const image = { type: "image", data: "AA==", mimeType: "image/png" };
  const queue = (steering: readonly string[], followUp: readonly string[] = []) => ({
    type: "queue_update",
    steering,
    followUp,
    liveSteered: 0,
  });

  function server(waitingMessagesDir: string, more: Partial<A0PortContext> = {}) {
    const created: FakeChatHost[] = [];
    const runtimeContext = { ...context(created), waitingMessagesDir, ...more };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    return {
      created,
      runtime,
      open: () => getHandler(handlers, "open")({ threadId: authorityThread }, call("one")),
      send: (text: string, sendId?: string) =>
        getHandler(handlers, "request")(
          { ...request(authorityThread, "prompt", { text }), sendId },
          call("one"),
        ),
      stop: () => runtimeContext.processRegistry.stop(authorityThread, 1),
      abort: () =>
        getHandler(handlers, "request")(request(authorityThread, "abort", {}), call("one")),
    };
  }
  /** What the file of the chat holds; null: there is none. */
  const fileIn = (dir: string) =>
    keptIn<Record<string, unknown> | null>(join(dir, `${authorityThread}.json`), null);
  async function untilKept(dir: string, right: (now: unknown) => boolean): Promise<void> {
    for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(1))
      if (right(await fileIn(dir))) return;
    throw new Error(`still kept: ${JSON.stringify(await fileIn(dir))}`);
  }

  test("a message sent again once the server and its omp were started again is not said again", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const takenSendsFile = join(scratch, `${crypto.randomUUID()}.json`);
    const before = server(dir, { takenSendsFile });
    await before.open();
    const first = await before.send("hello", "send-aaaaaaaa");
    await before.runtime.dispose();
    const after = server(dir, { takenSendsFile });
    // The page asks beside its open, before this server has read what the one before took.
    const [repeat] = await Promise.all([after.send("hello", "send-aaaaaaaa"), after.open()]);
    expect(repeat).toEqual(first);
    await after.send("and more", "send-bbbbbbbb");
    const said = (after.created[0]?.requests ?? []).filter(({ method }) => method === "prompt");
    expect(said.map(({ params }) => (params as { text: string }).text)).toEqual(["and more"]);
    await after.runtime.dispose();
  });

  test("a message that stands in the chat since before this server is not said again when its page repeats it", async () => {
    const said = [{ text: "go on", at: Date.now() - 60_000 }];
    const { created, runtime, open, send } = server(join(scratch, crypto.randomUUID()), {
      saidSince: async (_, since) => said.filter(({ at }) => at >= since).map(({ text }) => text),
    });
    await open();
    const sendIdOf = (at: number) => `send-${at.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    // The page's clock is a little ahead.
    expect(await send("go on", sendIdOf(Date.now() - 59_000))).toEqual({ resultFollows: false });
    expect(paramsOf(created[0], "prompt")).toEqual([]);
    created[0]?.emitEvent({ type: "agent_start" });
    expect(await send("go on", sendIdOf(Date.now() - 60_500))).toEqual({ resultFollows: true });
    expect(paramsOf(created[0], "prompt")).toEqual([]);
    // The same words once more, sent while the server was away, and others from then.
    await send("go on", sendIdOf(Date.now() - 5_000));
    await send("and the tests", sendIdOf(Date.now() - 60_500));
    // And once more since it is back.
    await send("go on", sendIdOf(Date.now() + 1));
    expect(paramsOf(created[0], "prompt").map(({ text }) => text)).toEqual([
      "go on",
      "and the tests",
      "go on",
    ]);
    await runtime.dispose();
  });

  test("a notice of the app's that stands in the chat since before this server is not told again", async () => {
    const said = [{ text: "the build is done", at: Date.now() - 60_000 }];
    const { created, runtime, open } = server(join(scratch, crypto.randomUUID()), {
      saidSince: async (_, since) => said.filter(({ at }) => at >= since).map(({ text }) => text),
    });
    await open();
    const tell = (text: string, since: number) =>
      runtime.tasks.deliver({ kind: "chat", threadId: authorityThread }, text, {
        steer: true,
        sendId: `task:${text} ${since}`,
        since,
      });
    const told = () => paramsOf(created[0], "prompt").map(({ text }) => text);
    const sent = { outcome: "sent" as const, threadId: authorityThread };
    expect(await tell("the build is done", Date.now() - 61_000)).toEqual(sent);
    expect(told()).toEqual([]);
    // Another one of that time, and the same words of later.
    expect(await tell("the tests are done", Date.now() - 61_000)).toEqual(sent);
    expect(await tell("the build is done", Date.now() + 1)).toEqual(sent);
    expect(told()).toEqual(["the tests are done", "the build is done"]);
    await runtime.dispose();
  });

  test("a message whose turn begins before omp answers that it took it does not wait any more", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const { created, runtime, open, send } = server(dir);
    await open();
    const [host] = created;
    if (host === undefined) throw new Error("missing fake host");
    const emits = host.emitEvent.bind(host);
    // The reply goes on.
    host.emitEvent = (event) => {
      if (event.type !== "prompt_result" && event.type !== "session_settled") emits(event);
    };
    const answers = Promise.withResolvers<void>();
    host.holdPrompt = answers.promise;
    const sent = send("hello");
    await until(() => host.methods.includes("prompt"));
    const message = { role: "user", content: "hello", timestamp: 1 };
    host.emitEvent({ type: "agent_start" });
    host.emitEvent({ type: "message_start", message, messageId: "msg-1" });
    host.emitEvent({ type: "message_end", message, messageId: "msg-1" });
    answers.resolve();
    await sent;
    await runtime.dispose();
    // Its reply was under way, which the next server takes up; the message stands in the chat.
    expect(await fileIn(dir)).toMatchObject({ steering: [], followUp: [] });
  });

  test("a message sent again into the turn that has said it already does not wait for the next omp", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const said = [Date.now() - 60_000, Date.now() - 1_000];
    const { created, runtime, open, send } = server(dir, {
      saidSince: async (_, since) =>
        ["it is built", "hello"].filter((_, nth) => (said[nth] ?? 0) >= since),
    });
    await open();
    const [host] = created;
    if (host === undefined) throw new Error("missing fake host");
    const emits = host.emitEvent.bind(host);
    // The turn goes on.
    host.emitEvent = (event) => {
      if (event.type !== "prompt_result" && event.type !== "session_settled") emits(event);
    };
    host.emitEvent({ type: "agent_start" });
    // Sent just before this server began, by a device whose clock is ahead.
    await send("hello", `send-${(Date.now() + 5_000).toString(36)}-aaaaaaaa`);
    // Of the app's: told again as a new one, under the id it had.
    await runtime.tasks.deliver({ kind: "chat", threadId: authorityThread }, "it is built", {
      steer: true,
      sendId: "answers:1",
      since: Date.now() + 1,
    });
    await send("not said yet", `send-${Date.now().toString(36)}-bbbbbbbb`);
    expect(paramsOf(host, "prompt")).toHaveLength(3);
    await ticks();
    await runtime.dispose();
    expect(await fileIn(dir)).toMatchObject({ steering: ["not said yet"], followUp: [] });
  });

  test("what waits in the chat since before this server is not given to it again by who never heard that it was taken", async () => {
    const kept = await ended(false, queue(["the build is done", "and the tests"]));
    const { created, runtime, send } = server(kept, {
      cutOffBy: async () => null,
      saidSince: async () => [],
    });
    const more = () => paramsOf(created[0], "prompt").map(({ text }) => text);
    void runtime.goOnWithWaiting();
    await until(() => created.length > 0);
    const [host] = created;
    if (host === undefined) throw new Error("missing fake host");
    const emits = host.emitEvent.bind(host);
    host.emitEvent = (event) => {
      if (event.type !== "prompt_result" && event.type !== "session_settled") emits(event);
    };
    await until(() => more().length === 2);
    // They wait behind a turn.
    host.emitEvent({ type: "agent_start" });
    host.emitEvent(queue(["the build is done", "and the tests"]));
    const sendIdOf = (at: number) => `send-${at.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    const before = Date.now() - 60_000;
    expect(await send("and the tests", sendIdOf(before))).toEqual({ resultFollows: true });
    const notice = { steer: true, sendId: "task:1", since: before };
    const chat = { kind: "chat" as const, threadId: authorityThread };
    expect(await runtime.tasks.deliver(chat, "the build is done", notice)).toMatchObject({
      outcome: "sent",
    });
    expect(more()).toEqual(["the build is done", "and the tests"]);
    // The same words, said once more since.
    await send("and the tests", sendIdOf(Date.now() + 1));
    expect(more()).toEqual(["the build is done", "and the tests", "and the tests"]);
    await runtime.dispose();
  });

  test("a chat asked for while the server ends is the next one's to start, and what waits in it stays", async () => {
    const kept = await ended(true, queue(["later"]));
    const before = await fileIn(kept);
    const { created, runtime, open } = server(kept);
    const ends = runtime.dispose();
    await expect(open()).rejects.toMatchObject({ appError: { code: "unavailable" } });
    await ends;
    expect(created).toHaveLength(0);
    expect(await fileIn(kept)).toEqual(before);
  });

  test("what omp said, but this server did not go through before it ended, is not said again", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const { created, runtime, open, send } = server(dir);
    await open();
    const [host] = created;
    if (host === undefined) throw new Error("missing fake host");
    const says = host.send.bind(host);
    const answers: Record<string, unknown>[] = [];
    host.send = (...lines) => void answers.push(...lines);
    const sent = send("hello");
    await until(() => answers.length > 0);
    // The turn begins right after the answer, behind lines the server is still at as it ends; the machine is busy.
    const others = Array.from({ length: 5_000 }, () => ({
      kind: "response",
      id: "none",
      ok: true,
    }));
    says(...answers.slice(0, 1), ...others, {
      kind: "event",
      seq: 9,
      event: { type: "agent_start" },
    });
    const said = [{ text: "hello", at: Date.now() }];
    Bun.sleepSync(5);
    await sent;
    await runtime.dispose();
    expect(await fileIn(dir)).toMatchObject({ steering: ["hello"], idle: true });

    const next = server(dir, {
      saidSince: async (_, since) => said.filter(({ at }) => at >= since).map(({ text }) => text),
    });
    await next.open();
    await untilKept(dir, (now) => now === null);
    expect(paramsOf(next.created[0], "prompt")).toEqual([]);
    await next.runtime.dispose();
  });

  test("a message taken back by hand waits no more, also once a page that never heard of it sends it again", async () => {
    const back = { text: "hello" };
    const ways: [string, Record<string, unknown>, Record<string, unknown>][] = [
      [
        "remove_queued_message",
        { message: "hello", queue: "steering" },
        { removed: true, text: "hello" },
      ],
      ["abort_and_restore_queue", {}, { steering: [back], followUp: [] }],
    ];
    for (const [method, params, result] of ways) {
      const dir = join(scratch, crypto.randomUUID());
      const { created, runtime, open, send } = server(dir);
      await open();
      const [host] = created;
      if (host === undefined) throw new Error("missing fake host");
      const emits = host.emitEvent.bind(host);
      // The turn goes on.
      host.emitEvent = (event) => {
        if (event.type !== "prompt_result" && event.type !== "session_settled") emits(event);
      };
      const answers = host.resultOf.bind(host);
      host.resultOf = (asked) => (asked.method === method ? result : answers(asked));
      host.emitEvent({ type: "agent_start" });
      const ask = getHandler(runtime.registrations[0]?.handlers as HandlerSet, "request");
      await ask(request(authorityThread, method, params), call("one"));
      // By a device whose clock is ahead.
      await send("hello", `send-${(Date.now() + 5_000).toString(36)}-aaaaaaaa`);
      await send("and more", `send-${(Date.now() + 5_000).toString(36)}-bbbbbbbb`);
      const waits = () => fileIn(dir).then((kept) => kept?.steering);
      await untilKept(dir, (kept) => JSON.stringify(kept).includes("and more"));
      expect(await waits()).toEqual(["and more"]);
      // The same words, sent anew into this turn.
      host.emitEvent(queue(["hello"]));
      await runtime.dispose();
      expect(await waits()).toEqual(["and more", "hello"]);
    }
  });

  test("what an omp that is being stopped hands back is not kept for the next one: it is in the box", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const { created, runtime, open, stop } = server(dir);
    await open();
    const [host] = created;
    if (host === undefined) throw new Error("missing fake host");
    host.emitEvent({ type: "agent_start" });
    host.emitEvent(queue(["hello", "and more"]));
    await untilKept(dir, (kept) => JSON.stringify(kept).includes("and more"));
    const gone = Promise.withResolvers<void>();
    host.stopGate = gone.promise;
    let stopped: Promise<unknown> = Promise.resolve();
    const answers = host.resultOf.bind(host);
    host.resultOf = (asked) => {
      if (asked.method !== "remove_queued_message") return answers(asked);
      // The chat is let go just before omp answers: nothing omp tells is heard from then on.
      stopped = stop();
      return { removed: true, text: "hello" };
    };
    const ask = getHandler(runtime.registrations[0]?.handlers as HandlerSet, "request");
    const taken = { message: "hello", queue: "steering" };
    await ask(request(authorityThread, "remove_queued_message", taken), call("one"));
    // That omp still ends: a server that is gone by then has left this file.
    await untilKept(dir, (kept) => !JSON.stringify(kept).includes("hello"));
    expect(await fileIn(dir)).toMatchObject({ steering: ["and more"] });
    gone.resolve();
    await stopped;
    await runtime.dispose();
  });

  test("a Stop and a message taken out of the queue go to omp under their page's id: it knows a repeat from the next server", async () => {
    const { created, runtime, open } = server(join(scratch, crypto.randomUUID()));
    await open();
    const ask = getHandler(runtime.registrations[0]?.handlers as HandlerSet, "request");
    const asks: [string, Record<string, unknown>][] = [
      ["abort_and_restore_queue", {}],
      ["remove_queued_message", { message: "one", queue: "steering" }],
    ];
    for (const [method, params] of asks) {
      await ask(
        { ...request(authorityThread, method, params), sendId: `send-aaaaaaaa-${method}` },
        call("one"),
      );
      expect(paramsOf(created[0], method)).toEqual([
        { ...params, sendId: `send-aaaaaaaa-${method}` },
      ]);
    }
    await runtime.dispose();
  });

  /** A server that ended, and its omp with it, while `queued` waited behind a reply or, `paused`, in a paused chat. */
  async function ended(paused: boolean, queued: Record<string, unknown>): Promise<string> {
    const dir = join(scratch, crypto.randomUUID());
    const before = server(dir);
    await before.open();
    const [host] = before.created;
    if (host === undefined) throw new Error("missing fake host");
    if (paused) host.emitEvent({ type: "pause_changed", pausedAt: 1_234 });
    else host.emitEvent({ type: "agent_start" });
    host.emitEvent(queued);
    await before.runtime.dispose();
    expect(await fileIn(dir)).toMatchObject({ pausedAt: paused ? 1_234 : null });
    return dir;
  }

  test("those behind a reply go to the chat as the next server starts, after word that the reply was cut off", async () => {
    const kept = await ended(false, {
      ...queue(["and the tests"], ["then this picture"]),
      images: { steering: [[]], followUp: [[image]] },
    });
    const { created, runtime } = server(kept);
    await runtime.goOnWithWaiting();
    expect(created).toHaveLength(1);
    expect(paramsOf(created[0], "pause")).toEqual([]);
    const [word, ...given] = paramsOf(created[0], "prompt");
    expect(splitAppNotice(String(word?.text))).toMatchObject({ source: "restart" });
    expect(given).toEqual([
      { text: "and the tests", streamingBehavior: "steer" },
      { text: "then this picture", images: [image], streamingBehavior: "followUp" },
    ]);
    // Given once: nothing is left for the server after this one, and no page holds the chat.
    await untilKept(kept, (now) => now === null);
    expect(runtime.views.watcherCount(authorityThread)).toBe(0);
    await runtime.dispose();
  });

  test("a reply with nothing behind it goes on as well, three times if the computer goes down each time", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const first = server(dir);
    await first.open();
    first.created[0]?.emitEvent({ type: "agent_start" });
    await first.runtime.dispose();
    for (const cut of [1, 2, 3]) {
      const { created, runtime } = server(dir, {
        cutOffBy: async () => "the computer was started again",
      });
      await runtime.goOnWithWaiting();
      const [word, ...more] = paramsOf(created[0], "prompt");
      expect(String(word?.text)).toContain("your reply (the computer was started again)");
      expect(more).toEqual([]);
      created[0]?.emitEvent({ type: "agent_start" });
      await runtime.dispose();
      expect(await fileIn(dir)).toMatchObject({ cuts: cut, steering: [], followUp: [] });
    }
    const last = server(dir);
    await last.runtime.goOnWithWaiting();
    expect(last.created).toHaveLength(0);
    await untilKept(dir, (now) => now === null);
    await last.runtime.dispose();
  });

  test("what a chat taken up was given goes to it again when the computer goes down before its turn began", async () => {
    const dir = await ended(false, queue(["and the tests"]));
    for (const _ of [1, 2]) {
      const created: FakeChatHost[] = [];
      let emit: FakeChatHost["emitEvent"] = () => undefined;
      // It takes what it is given, and prepares its turn for longer than it lives.
      const processRegistry = registryKeeping(created, (process) => {
        emit = process.emitEvent.bind(process);
        process.emitEvent = () => undefined;
      });
      const { runtime } = server(dir, { processRegistry });
      await runtime.goOnWithWaiting();
      emit(queue(["and the tests"]));
      const words = (texts: readonly unknown[]) =>
        texts.map((text) => splitAppNotice(String(text))?.source ?? text);
      const both = ["restart", "and the tests"];
      expect(words(paramsOf(created[0], "prompt").map(({ text }) => text))).toEqual(both);
      await untilKept(dir, (now) => {
        const { steering = [] } = (now ?? {}) as { steering?: readonly string[] };
        return JSON.stringify(words(steering)) === JSON.stringify(both);
      });
      await runtime.dispose();
    }
  });

  test("one that takes the computer down as it starts does so three times, and what waits in it goes to it once opened", async () => {
    const dir = await ended(false, queue([], ["then a pear"]));
    for (const _ of [1, 2, 3]) {
      const down = Promise.withResolvers<void>();
      const { runtime } = server(dir, {
        processRegistry: registryKeeping([], (process) => {
          process.start = () => {
            down.resolve();
            return new Promise(() => undefined);
          };
        }),
      });
      void runtime.goOnWithWaiting();
      await down.promise;
      await runtime.dispose();
    }
    const { created, runtime, open } = server(dir);
    await runtime.goOnWithWaiting();
    expect(created).toHaveLength(0);
    await open();
    await until(() => paramsOf(created[0], "prompt").length === 2);
    expect(paramsOf(created[0], "prompt")[1]?.text).toBe("then a pear");
    await runtime.dispose();
  });

  test("a reply that settled, was stopped with its chat or was finished while no server was there is not taken up", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const begun = async () => {
      const one = server(dir);
      await one.open();
      one.created[0]?.emitEvent({ type: "agent_start" });
      await untilKept(dir, (now) => now !== null);
      return one;
    };
    const settled = await begun();
    settled.created[0]?.emitEvent({ type: "session_settled" });
    await untilKept(dir, (now) => now === null);
    await settled.runtime.dispose();

    const stopped = await begun();
    await stopped.stop();
    await untilKept(dir, (now) => now === null);
    await stopped.runtime.dispose();

    // Stop was pressed, and it did not come to rest.
    const stopping = await begun();
    await stopping.abort();
    await untilKept(dir, (now) => now === null);
    stopping.created[0]?.emitEvent({ type: "agent_start" });
    await untilKept(dir, (now) => now !== null);
    await stopping.abort();
    await stopping.runtime.dispose();
    expect(await fileIn(dir)).toBeNull();

    // Neither as the server starts nor for a reader who opens it first.
    for (const opened of [false, true]) {
      await (await begun()).runtime.dispose();
      const asked: unknown[] = [];
      const after = server(dir, {
        cutOffBy: async (...args) => {
          asked.push(args);
          return null;
        },
      });
      if (opened) await after.open();
      await after.runtime.goOnWithWaiting();
      await untilKept(dir, (now) => now === null);
      expect(asked).toEqual([[authorityFile, expect.any(Number)]]);
      expect(after.created.length).toBe(opened ? 1 : 0);
      expect(paramsOf(after.created[0], "prompt")).toEqual([]);
      await after.runtime.dispose();
    }
  });

  test("one that omp took and prepares a turn for goes to the next omp, with no word of a reply cut off", async () => {
    const dir = join(scratch, crypto.randomUUID());
    const chat = { kind: "chat", threadId: authorityThread } as const;
    for (const sent of ["by the person", "by the app"]) {
      const { created, runtime, open, send } = server(dir);
      await open();
      const [host] = created;
      if (host === undefined) throw new Error("missing fake host");
      const emit = host.emitEvent.bind(host);
      // omp says nothing of the turn yet.
      host.emitEvent = () => undefined;
      const give = (text: string) =>
        sent === "by the person" ? send(text) : runtime.tasks.deliver(chat, text);
      await give("a quince");
      await untilKept(dir, (now) => JSON.stringify(now).includes("a quince"));
      // It stands in the chat then.
      emit({ type: "agent_start" });
      await untilKept(dir, (now) => !JSON.stringify(now).includes("a quince"));
      emit({ type: "session_settled" });
      await give("a medlar");
      await runtime.dispose();

      const next = server(dir);
      await next.runtime.goOnWithWaiting();
      expect(paramsOf(next.created[0], "prompt")).toEqual([
        { text: "a medlar", streamingBehavior: "steer" },
      ]);
      await untilKept(dir, (now) => now === null);
      await next.runtime.dispose();
    }
  });

  test("one that an omp which outlived its server said is not said again, whoever opens the chat", async () => {
    for (const opened of [false, true]) {
      const kept = await ended(false, queue(["one"], ["two", "two"]));
      const said = ["one", "two", "two"];
      const more = { cutOffBy: async () => null, saidSince: async () => said };
      const all = server(kept, more);
      if (opened) await all.open();
      await all.runtime.goOnWithWaiting();
      await untilKept(kept, (now) => now === null);
      expect(all.created.length).toBe(opened ? 1 : 0);
      expect(paramsOf(all.created[0], "prompt")).toEqual([]);
      await all.runtime.dispose();

      const left = await ended(false, queue(["one"], ["two", "two"]));
      said.pop();
      const part = server(left, more);
      if (opened) await part.open();
      await part.runtime.goOnWithWaiting();
      await until(() => paramsOf(part.created[0], "prompt").length > 0);
      expect(paramsOf(part.created[0], "prompt")).toEqual([
        { text: "two", streamingBehavior: "followUp" },
      ]);
      await part.runtime.dispose();
    }
  });

  test("what waited in a chat is left out once the chat went on in an older app, which knows nothing of it", async () => {
    for (const paused of [false, true]) {
      const kept = await ended(paused, queue([], ["then deploy it"]));
      const said = [{ text: "Never mind that", at: Date.now() + 3_600_000 }];
      const { created, runtime, open } = server(kept, {
        cutOffBy: async () => null,
        saidSince: async (_, since) => said.filter(({ at }) => at >= since).map(({ text }) => text),
      });
      await runtime.goOnWithWaiting();
      await open();
      await untilKept(kept, (now) => now === null);
      expect(paramsOf(created[0], "prompt")).toEqual([]);
      expect(paramsOf(created[0], "pause")).toEqual([]);
      await runtime.dispose();
    }
  });

  test("a reply a usage rule held as the computer was started again goes on once the rule lets it, also when somebody looked at it", async () => {
    for (const looked of [false, true]) {
      const dir = join(scratch, crypto.randomUUID());
      const clock = { now: Date.now() };
      const held = () => {
        const timer = firingTimer();
        const { usageLimits, read } = ompsLimits();
        const more: Partial<A0PortContext> = {
          usageResumeClock: { now: () => clock.now, timer },
          usagePauseFile: join(dir, "rules", "usage-pause.json"),
          usageLimits,
        };
        return { ...server(dir, more), timer, read };
      };
      const first = held();
      await first.open();
      const [host] = first.created;
      if (host === undefined) throw new Error("missing fake host");
      host.extraState = { model: { provider: "anthropic", id: "opus" } };
      host.emitEvent({ type: "agent_start" });
      const handlers = first.runtime.registrations[0]?.handlers as HandlerSet;
      await getHandler(handlers, "setUsagePause")(
        { threadId: authorityThread, percent: 90 },
        call("one"),
      );
      const reset = clock.now + 3_600_000;
      first.read(fiveHour("anthropic", 91, reset));
      await until(() => first.runtime.usagePauses.usagePausesIn(folder)[0]?.hold != null);
      const rules = join(dir, "rules", "usage-pause.json");
      while (!JSON.stringify(await keptIn(rules, null)).includes("anthropic")) await Bun.sleep(1);
      await first.runtime.dispose();

      const next = held();
      await next.runtime.goOnWithWaiting();
      expect(next.created).toHaveLength(0);
      // The rule's timer is set once the hold is read, which may be after that.
      await until(() => next.runtime.usagePauses.usagePausesIn(folder)[0]?.hold != null);
      if (looked) {
        await next.open();
        await ticks();
        expect(paramsOf(next.created[0], "pause")).toHaveLength(1);
        await next.stop();
        expect(paramsOf(next.created[0], "prompt")).toEqual([]);
      }
      clock.now = reset + 3_600_000;
      next.timer.fireAll();
      await until(() => paramsOf(next.created.at(-1), "prompt").length === 1);
      expect(next.created).toHaveLength(looked ? 2 : 1);
      await next.runtime.dispose();
    }
  });

  test("those in a paused chat wait until it is opened, and then in the paused chat again", async () => {
    const kept = await ended(true, queue(["one", "two"]));
    const { created, runtime, open, send } = server(kept);
    await runtime.goOnWithWaiting();
    expect(created).toHaveLength(0);
    await open();
    // A message sent now comes after them.
    await send("three");
    const methods = (created[0]?.requests ?? []).map(({ method }) => method);
    expect(methods.indexOf("pause")).toBeLessThan(methods.indexOf("prompt"));
    expect(paramsOf(created[0], "prompt")).toEqual([
      { text: "one", streamingBehavior: "steer" },
      { text: "two", streamingBehavior: "steer" },
      { text: "three" },
    ]);
    created[0]?.emitEvent(queue(["one", "two", "three"]));
    await untilKept(kept, (now) => JSON.stringify(now).includes("three"));
    created[0]?.emitEvent(queue([]));
    await untilKept(kept, (now) => now === null);
    await runtime.dispose();
  });

  test("a new omp that says its queue is empty takes nothing away; one that ends while it is given them leaves the rest", async () => {
    const kept = await ended(true, queue(["one", "two"]));
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const { runtime, open } = server(kept, {
      processRegistry: registryKeeping(created, (process) => {
        const write = process.writeLine.bind(process);
        const first = created.length === 0;
        process.writeLine = (line) => {
          if (first) process.exitOnWrite = paramsOf(process, "prompt").length === 1;
          return write(line);
        };
        if (first) process.startupEvents = [queue([])];
      }),
      usageResumeClock: { now: Date.now, timer },
    });
    await open();
    await until(() => created[0]?.status === "exited");
    await ticks();
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length === 1);
    expect(paramsOf(created[0], "prompt").map(({ text }) => text)).toEqual(["one"]);
    expect(paramsOf(created[1], "prompt").map(({ text }) => text)).toEqual(["two"]);
    await runtime.dispose();
  });

  test("a server that ended while it gave a chat what waited leaves the rest to the next one", async () => {
    const kept = await ended(false, queue(["one", "two"], ["three"]));
    const file = join(kept, `${authorityThread}.json`);
    const waiting = (await fileIn(kept)) ?? {};
    await Bun.write(file, JSON.stringify({ ...waiting, giving: true }));
    const session = { threadId: authorityThread, sessionFile: authorityFile };
    const process = new FakeChatHost({ threadId: authorityThread, folder }, session);
    // It said the first one, and the second waits in it.
    process.extraState = {
      isStreaming: true,
      queuedMessages: { steering: ["two"], followUp: [], liveSteered: 0 },
    };
    const next = server(kept, { cutOffBy: async () => null, saidSince: async () => ["one"] });
    next.runtime.adopt(
      process,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.12.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: authorityThread, file: authorityFile, cwd: folder },
      },
      { restartWhenSettled: false },
    );
    await until(() => paramsOf(process, "prompt").length > 0);
    await ticks();
    expect(paramsOf(process, "prompt")).toEqual([{ text: "three", streamingBehavior: "followUp" }]);
    expect(next.created).toHaveLength(0);
    await next.runtime.dispose();
  });

  test("a chat that kept running through the restart says itself what waits in it", async () => {
    const kept = await ended(false, queue(["old"]));
    const created: FakeChatHost[] = [];
    const { runtime } = server(kept, { processRegistry: registryKeeping(created) });
    const session = { threadId: authorityThread, sessionFile: authorityFile };
    const process = new FakeChatHost({ threadId: authorityThread, folder }, session);
    runtime.adopt(
      process,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.12.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: authorityThread, file: authorityFile, cwd: folder },
      },
      { restartWhenSettled: false },
    );
    await untilKept(kept, (now) => now === null);
    await runtime.goOnWithWaiting();
    expect(created).toHaveLength(0);
    expect(paramsOf(process, "prompt")).toEqual([]);
    await runtime.dispose();
  });

  test("a chat whose omp ran on but said nothing as the server started is told of no cut, and gets nothing twice", async () => {
    const kept = await ended(false, queue(["one"]));
    const next = server(kept, {
      harnesses: ompStandIn({ heldElsewhere: async () => "yes" }),
      saidSince: async () => [],
    });
    await next.runtime.goOnWithWaiting();
    expect(next.created).toHaveLength(0);
    // It says hello some seconds later.
    const session = { threadId: authorityThread, sessionFile: authorityFile };
    const process = new FakeChatHost({ threadId: authorityThread, folder }, session);
    process.extraState = {
      isStreaming: true,
      queuedMessages: { steering: ["one"], followUp: [], liveSteered: 0 },
    };
    const write = process.writeLine.bind(process);
    process.writeLine = (line) => {
      if (line.includes('"replay_live"')) process.emitEvent({ type: "agent_start" });
      return write(line);
    };
    next.runtime.adopt(
      process,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.12.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: authorityThread, file: authorityFile, cwd: folder },
      },
      { restartWhenSettled: false },
    );
    await until(() => paramsOf(process, "replay_live").length > 0);
    await untilKept(kept, (now) => JSON.stringify(now).includes("one"));
    await Bun.sleep(20);
    expect(paramsOf(process, "prompt")).toEqual([]);
    await next.runtime.dispose();
  });

  test("one whose omp ran on through the restart, and ends as it is taken over, gets them from a new omp", async () => {
    const kept = await ended(false, queue(["one"]));
    const { created, runtime } = server(kept);
    const session = { threadId: authorityThread, sessionFile: authorityFile };
    const process = new FakeChatHost({ threadId: authorityThread, folder }, session);
    // Slow to answer whoever takes it over.
    process.writeLine = async () => undefined;
    runtime.adopt(
      process,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.12.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: authorityThread, file: authorityFile, cwd: folder },
      },
      { restartWhenSettled: false },
    );
    await runtime.goOnWithWaiting();
    expect(created).toHaveLength(0);
    process.crash();
    await until(() => paramsOf(created[0], "prompt").some(({ text }) => text === "one"));
    await runtime.dispose();
  });

  test("one whose new omp does not start is tried again after a while, with nobody opening it", async () => {
    const kept = await ended(false, queue(["one"]));
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const { runtime } = server(kept, {
      processRegistry: registryKeeping(created, (process) => {
        if (created.length === 0)
          process.startFailure = new AppFailure({
            code: "omp_exited",
            message: "Could not start omp. No memory.",
            retryable: true,
          });
      }),
      usageResumeClock: { now: Date.now, timer },
    });
    await runtime.goOnWithWaiting();
    expect(created).toHaveLength(1);
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").some(({ text }) => text === "one"));
    await runtime.dispose();
  });

  test("one passed over for a page that was opening it is gone on with once that page is gone before its omp is there", async () => {
    const kept = await ended(false, queue(["one"]));
    const created: FakeChatHost[] = [];
    const starting = Promise.withResolvers<void>();
    const { runtime } = server(kept, {
      processRegistry: registryKeeping(created, (process) => {
        if (created.length === 0) process.startGate = starting.promise;
      }),
    });
    const leaves = new AbortController();
    const opened = getHandler(runtime.registrations[0]?.handlers as HandlerSet, "open")(
      { threadId: authorityThread },
      call("one", leaves.signal),
    );
    await until(() => created.length === 1);
    // As the server begins: the chat has its page.
    await runtime.goOnWithWaiting();
    leaves.abort("superseded");
    starting.resolve();
    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    await until(() => paramsOf(created[1], "prompt").some(({ text }) => text === "one"));
    expect(paramsOf(created[0], "prompt")).toEqual([]);
    await runtime.dispose();
  });

  test("one that was closed with messages waiting stays closed when a page opens it and is gone at once", async () => {
    const created: FakeChatHost[] = [];
    const starting = Promise.withResolvers<void>();
    const { runtime, open, stop } = server(join(scratch, crypto.randomUUID()), {
      processRegistry: registryKeeping(created, (process) => {
        if (created.length === 1) process.startGate = starting.promise;
      }),
    });
    await open();
    created[0]?.emitEvent(queue(["one"]));
    await stop();
    const leaves = new AbortController();
    const opened = getHandler(runtime.registrations[0]?.handlers as HandlerSet, "open")(
      { threadId: authorityThread },
      call("two", leaves.signal),
    );
    await until(() => created.length === 2);
    leaves.abort("superseded");
    starting.resolve();
    await expect(opened).rejects.toMatchObject({ appError: { code: "cancelled" } });
    await ticks();
    expect(created).toHaveLength(2);
    await runtime.dispose();
  });

  test("they go with a chat that is deleted, and with one that is there no more", async () => {
    const deleted = await ended(false, queue(["one"]));
    const first = server(deleted);
    first.runtime.forgetWaiting(authorityThread);
    await untilKept(deleted, (now) => now === null);
    await first.runtime.goOnWithWaiting();
    expect(first.created).toHaveLength(0);

    const gone = await ended(false, queue(["one"]));
    const second = server(gone, { resolveThread: async () => undefined });
    await second.runtime.goOnWithWaiting();
    await untilKept(gone, (now) => now === null);
    expect(second.created).toHaveLength(0);
  });
});

describe("the chat session runtime: the app's own continue after a usage limit (#2781)", () => {
  const scratch = join(globalThis.process.cwd(), ".data", `usage-resume-${crypto.randomUUID()}`);
  afterAll(async () => {
    await removeTree(scratch);
  });

  /** A runtime whose continues run on a clock and a timer the test moves; `idleCloseMs` stops unwatched chats. */
  function continuing(
    created: FakeChatHost[],
    idleCloseMs?: number,
    more: Partial<A0PortContext> = {},
  ) {
    const timer = firingTimer();
    const clock = { now: 1_790_000_000_000 };
    const runtimeContext: A0PortContext = {
      ...context(created),
      ...(idleCloseMs === undefined
        ? {}
        : {
            processRegistry: new OmpProcessRegistry({
              idleCloseMs,
              createProcess: fakeHost(created),
            }),
          }),
      usageResumeFile: join(scratch, crypto.randomUUID(), "usage-resume.json"),
      usageResumeClock: { now: () => clock.now, timer },
      ...more,
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    return { runtimeContext, runtime, handlers, timer, clock };
  }

  /**
   * The server after its computer was restarted: it has no omp of the chat a usage limit had stopped, only what was kept.
   * `paused`: the reader had paused the chat; `startup`: how its omp starts now.
   */
  async function restarted({
    paused = false,
    startup = {},
  }: {
    readonly paused?: boolean;
    readonly startup?: FakeStartup;
  } = {}) {
    const usageResumeFile = join(scratch, crypto.randomUUID(), "usage-resume.json");
    const first: FakeChatHost[] = [];
    const before = continuing(first, undefined, { usageResumeFile });
    await getHandler(before.handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = first[0];
    if (host === undefined) throw new Error("missing fake host");
    refusedTurn(host, 60_000);
    if (paused) {
      await getHandler(before.handlers, "request")(request(authorityThread, "pause"), call("one"));
    }
    for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(1)) {
      const marks = await keptIn(usageResumeFile, { chats: {}, paused: [] });
      if (authorityThread in marks.chats && marks.paused.length === (paused ? 1 : 0)) break;
    }
    await before.runtime.dispose();
    await before.runtimeContext.processRegistry.closeAll();

    const created: FakeChatHost[] = [];
    const next = continuing(created, undefined, {
      usageResumeFile,
      processRegistry: new OmpProcessRegistry({
        createProcess: fakeHost(created, undefined, startup),
      }),
    });
    await until(() => next.timer.pending() > 0);
    return { ...next, created };
  }

  test("a limit that ends in more than 24 days is waited for: no timer is asked for more than it can wait", async () => {
    const usageResumeFile = join(scratch, crypto.randomUUID(), "usage-resume.json");
    await Bun.write(
      usageResumeFile,
      JSON.stringify({
        version: 1,
        chats: { [authorityThread]: { at: Date.now() + 30 * 24 * 3_600_000, folder } },
        paused: [],
      }),
    );
    const timers = spyOn(globalThis, "setTimeout");
    try {
      const runtime = createA0Runtime({ ...context([]), usageResumeFile });
      await until(() => runtime.continuing.continuingIn(folder).length > 0);
      expect(Math.max(...timers.mock.calls.map(([, ms]) => ms ?? 0))).toBe(2 ** 31 - 1);
      await runtime.dispose();
    } finally {
      timers.mockRestore();
    }
  });

  test("a chat whose omp went with the computer is in the list as before, is opened once it is due, goes on, and is let go", async () => {
    const { runtimeContext, runtime, timer, created } = await restarted();
    expect(runtime.continuing.continuingIn(folder)).toHaveLength(1);
    expect(created).toHaveLength(0);
    const heard: unknown[] = [];
    runtime.continuing.onContinueChange((id, where, at) => heard.push([id, where, at]));

    timer.fireAll();
    await until(() => heard.length > 0);
    expect(created).toHaveLength(1);
    expect(paramsOf(created[0], "prompt")).toEqual([{ text: "/retry" }]);
    expect(heard).toEqual([[authorityThread, folder, null]]);
    expect(runtime.continuing.continuingIn(folder)).toEqual([]);
    await until(() => runtime.views.watcherCount(authorityThread) === 0);
    expect(runtime.views.watcherCount(authorityThread)).toBe(0);
    await runtimeContext.processRegistry.closeAll();
  });

  test("one the reader had paused before the computer was restarted is theirs to go on with", async () => {
    const { runtime, timer, created } = await restarted({ paused: true });
    expect(runtime.continuing.continuingIn(folder)).toHaveLength(1);
    timer.fireAll();
    await until(() => runtime.continuing.continuingIn(folder).length === 0);
    expect(runtime.continuing.continuingIn(folder)).toEqual([]);
    expect(created).toHaveLength(0);
  });

  test("Don't continue holds for one whose omp is just being started for it, and a job's stop for one with no omp", async () => {
    const starting = await restarted({ startup: { holdHello: true } });
    starting.timer.fireAll();
    await until(() => starting.created.length > 0);
    await getHandler(starting.handlers, "cancelContinue")(
      { threadId: authorityThread },
      call("one"),
    );
    starting.created[0]?.sendHello();
    await until(() => starting.runtime.views.watcherCount(authorityThread) === 0);
    await ticks();
    expect(paramsOf(starting.created[0], "prompt")).toEqual([]);
    expect(starting.runtime.views.watcherCount(authorityThread)).toBe(0);
    await starting.runtimeContext.processRegistry.closeAll();

    const stopped = await restarted();
    await stopped.runtime.jobChats.stopTurn(authorityThread);
    stopped.timer.fireAll();
    await ticks();
    expect(stopped.created).toHaveLength(0);
    expect(stopped.runtime.continuing.continuingIn(folder)).toEqual([]);
  });

  test("the chats to open come one after another, and one whose omp never says hello holds up only itself", async () => {
    const usageResumeFile = join(scratch, crypto.randomUUID(), "usage-resume.json");
    const other = ThreadId.parse("omp-session-a0-7-b");
    const mark = { at: 1_790_000_000_000, folder };
    await Bun.write(
      usageResumeFile,
      JSON.stringify({ version: 1, chats: { [authorityThread]: mark, [other]: mark }, paused: [] }),
    );
    const created: FakeChatHost[] = [];
    const fileOf = (threadId: ThreadId) =>
      SessionFilePath.parse(hostPath(`/workspace/a0-7/.omp/${threadId}.jsonl`));
    const { runtimeContext, runtime, timer } = continuing(created, undefined, {
      usageResumeFile,
      resolveThread: async (threadId) => ({
        ...bootstrap,
        threadId,
        sessionFile: fileOf(threadId),
      }),
      processRegistry: new OmpProcessRegistry({
        createProcess: fakeHost(created, undefined, {
          onCreate: (process) => {
            const threadId = created.length === 1 ? authorityThread : other;
            process.identity = { threadId, sessionFile: fileOf(threadId) };
            process.holdHello = created.length === 1;
          },
        }),
      }),
    });
    await until(() => timer.pending() > 1);
    timer.fireAll();
    await until(() => created.length > 0);
    await ticks();
    expect(created).toHaveLength(1);

    // The time the first had is over.
    timer.fireAll();
    await until(() => paramsOf(created[1], "prompt").length > 0);
    expect(paramsOf(created[1], "prompt")).toEqual([{ text: "/retry" }]);
    expect(runtime.continuing.continuingIn(folder).map(({ id }) => id)).toContain(authorityThread);
    // It starts after all: the app's own view of it is let go.
    created[0]?.sendHello();
    await until(() => runtime.views.watcherCount(authorityThread) === 0);
    expect(runtime.views.watcherCount(authorityThread)).toBe(0);
    await runtimeContext.processRegistry.closeAll();
  });

  /** omp's events for a turn a usage limit refused: its retry says it waits `waitMs`, then gives up at once. */
  function refusedTurn(host: FakeChatHost, waitMs: number): void {
    host.emitEvent({ type: "agent_start" });
    host.emitEvent({
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: waitMs,
      errorMessage: "429 rate_limit_error",
    });
    host.emitEvent({ type: "auto_retry_end", success: false, attempt: 1, finalError: "429" });
    host.emitEvent({ type: "agent_end", messages: [] });
    host.emitEvent({ type: "session_settled" });
  }

  test("a chat a usage limit stopped is retried as its Retry does once the wait is over, and the list hears when", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers, timer, clock } = continuing(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const heard: unknown[] = [];
    const stop = runtime.continuing.onContinueChange((id, where, at) =>
      heard.push([id, where, at]),
    );

    refusedTurn(host, 9_385_000);
    await ticks();
    const due = clock.now + 9_385_000 + 60_000;
    expect(runtime.continuing.continuingIn(folder)).toEqual([
      { id: authorityThread, continuesAt: due },
    ]);
    expect(heard).toEqual([[authorityThread, folder, due]]);
    expect(paramsOf(host, "prompt")).toEqual([]);

    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([{ text: "/retry" }]);
    expect(runtime.continuing.continuingIn(folder)).toEqual([]);
    expect(heard.at(-1)).toEqual([authorityThread, folder, null]);
    stop();
    await runtimeContext.processRegistry.closeAll();
  });

  test("Stop and Don't continue drop it, and a paused chat is not retried", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers, timer } = continuing(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const due = () => runtime.continuing.continuingIn(folder).length;

    refusedTurn(host, 3_600_000);
    await ticks();
    expect(due()).toBe(1);
    await getHandler(handlers, "request")(request(authorityThread, "abort"), call("one"));
    expect(due()).toBe(0);

    refusedTurn(host, 3_600_000);
    await ticks();
    expect(due()).toBe(1);
    await getHandler(handlers, "cancelContinue")({ threadId: authorityThread }, call("one"));
    expect(due()).toBe(0);

    refusedTurn(host, 3_600_000);
    host.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat waiting to be continued keeps its omp with nobody watching it", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers } = continuing(created, 20);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    refusedTurn(host, 3_600_000);
    await ticks();

    await runtime.views.releaseViews(authorityThread, "one");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ticks();
    // Still held: `busyOf` is undefined once the registry stopped the chat's omp.
    expect(runtimeContext.processRegistry.busyOf(authorityThread)).toBe(false);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a refusal while a background job keeps the session unsettled is still retried once due: the host says no turn runs", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, handlers, timer } = continuing(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    // As on 2026-11-01 at 18:32: a job runs on, so omp never reports the session settled after the refused turn.
    host.emitEvent({ type: "agent_start" });
    host.emitEvent({
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 3_600_000,
      errorMessage: "429 rate_limit_error",
    });
    host.emitEvent({ type: "auto_retry_end", success: false, attempt: 1, finalError: "429" });
    host.emitEvent({ type: "agent_end", messages: [] });
    await ticks();
    expect(runtimeContext.processRegistry.busyOf(authorityThread)).toBe(true);

    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([{ text: "/retry" }]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a turn running when it comes due is looked at again a minute later, and retried once none runs", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers, timer } = continuing(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    refusedTurn(host, 3_600_000);
    await ticks();

    host.extraState = { ...host.extraState, isStreaming: true };
    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([]);
    expect(runtime.continuing.continuingIn(folder)).toHaveLength(1);

    host.extraState = { ...host.extraState, isStreaming: false };
    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([{ text: "/retry" }]);
    expect(runtime.continuing.continuingIn(folder)).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });
});

describe("the chat session runtime: the usage pause (#2781 part 3)", () => {
  const scratch = join(globalThis.process.cwd(), ".data", `usage-pause-${crypto.randomUUID()}`);
  afterAll(async () => {
    await removeTree(scratch);
  });

  test("a chat marked through the port pauses at its limit on its model's provider, resumes at the reset, and the list hears each change", async () => {
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const clock = { now: 1_790_000_000_000 };
    const { usageLimits, read } = ompsLimits();
    const runtimeContext: A0PortContext = {
      ...context(created),
      usageResumeClock: { now: () => clock.now, timer },
      usagePauseFile: join(scratch, crypto.randomUUID(), "usage-pause.json"),
      usageLimits,
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    host.extraState = { model: { provider: "anthropic", id: "claude-sonnet" } };
    const heard: unknown[] = [];
    runtime.usagePauses.onUsagePauseChange((id, where, percent, hold) =>
      heard.push([id, where, percent, hold]),
    );

    await getHandler(handlers, "setUsagePause")(
      { threadId: authorityThread, percent: 90 },
      call("one"),
    );
    expect(runtime.usagePauses.usagePausesIn(folder)).toEqual([
      { id: authorityThread, percent: 90, hold: null },
    ]);

    const reset = clock.now + 3_600_000;
    read(fiveHour("anthropic", 89, reset));
    // Another provider past the limit is not this chat's.
    read(fiveHour("openai-codex", 99, reset));
    await ticks();
    expect(paramsOf(host, "pause")).toEqual([]);

    read(fiveHour("anthropic", 91, reset));
    // Waited for, not a fixed number of turns: the pause goes out after the rule's state is saved, which a slower runner
    // (GitHub's macOS) took longer than ten turns to do.
    await until(() => paramsOf(host, "pause").length > 0);
    expect(paramsOf(host, "pause")).toEqual([{}]);
    host.emitEvent({ type: "pause_changed", pausedAt: clock.now });
    await until(() => runtime.usagePauses.usagePausesIn(folder)[0]?.hold != null);
    const hold = {
      providerId: "anthropic",
      until: reset + 60_000,
      reason: "five_hour" as const,
      since: clock.now,
    };
    expect(runtime.usagePauses.usagePausesIn(folder)).toEqual([
      { id: authorityThread, percent: 90, hold },
    ]);

    // The timer fires a minute after the reset, and the clock says so.
    clock.now = reset + 60_000;
    timer.fireAll();
    await until(() => paramsOf(host, "resume").length > 0);
    expect(paramsOf(host, "resume")).toEqual([{}]);
    expect(heard).toEqual([
      [authorityThread, folder, 90, null],
      [authorityThread, folder, 90, hold],
      [authorityThread, folder, 90, null],
    ]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat a limit stopped and a rule holds goes on once the rule lets it go, and its hold is not kept as a pause of the reader's", async () => {
    const created: FakeChatHost[] = [];
    const timer = firingTimer();
    const clock = { now: 1_790_000_000_000 };
    const { usageLimits, read } = ompsLimits();
    const usageResumeFile = join(scratch, crypto.randomUUID(), "usage-resume.json");
    const runtimeContext: A0PortContext = {
      ...context(created),
      usageResumeClock: { now: () => clock.now, timer },
      usageResumeFile,
      usagePauseFile: join(scratch, crypto.randomUUID(), "usage-pause.json"),
      usageLimits,
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    host.extraState = { model: { provider: "anthropic", id: "claude-sonnet" } };
    await getHandler(handlers, "setUsagePause")(
      { threadId: authorityThread, percent: 90 },
      call("one"),
    );
    host.emitEvent({
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 60_000,
      errorMessage: "429 rate_limit_error",
    });
    const reset = clock.now + 3_600_000;
    read(fiveHour("anthropic", 100, reset));
    await until(() => runtime.usagePauses.usagePausesIn(folder)[0]?.hold != null);
    const kept = async () => (await keptIn<{ paused?: string[] }>(usageResumeFile, {})).paused;
    // Written three times: before the pause, with it, and once it is known for the rule's own.
    for (let still = 0, end = Date.now() + 5_000; still < 20 && Date.now() < end; ) {
      still = (await kept())?.length === 0 ? still + 1 : 0;
      await Bun.sleep(1);
    }
    expect(await kept()).toEqual([]);

    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([]);
    expect(runtime.continuing.continuingIn(folder)).toHaveLength(1);

    clock.now = reset + 60_000;
    timer.fireAll();
    await until(() => runtime.usagePauses.usagePausesIn(folder)[0]?.hold == null);
    await ticks();
    timer.fireAll();
    await until(() => paramsOf(host, "prompt").length > 0);
    expect(paramsOf(host, "prompt")).toEqual([{ text: "/retry" }]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a marked chat's host hears which other providers its subagents may not use, and when they may again (#108)", async () => {
    const created: FakeChatHost[] = [];
    const clock = { now: 1_790_000_000_000 };
    const { usageLimits, read } = ompsLimits();
    const runtimeContext: A0PortContext = {
      ...context(created),
      usageResumeClock: { now: () => clock.now, timer: firingTimer() },
      usagePauseFile: join(scratch, crypto.randomUUID(), "usage-pause.json"),
      usageLimits,
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    // The chat runs on GPT; its subagents may run on Anthropic.
    host.extraState = { model: { provider: "openai-codex", id: "gpt-6" } };
    // A new host starts with no holds.
    await until(() => paramsOf(host, "set_provider_holds").length > 0);
    expect(paramsOf(host, "set_provider_holds")).toEqual([{ holds: [] }]);
    await getHandler(handlers, "setUsagePause")(
      { threadId: authorityThread, percent: 90 },
      call("one"),
    );

    const reset = clock.now + 3_600_000;
    read(fiveHour("anthropic", 91, reset));
    await until(() => paramsOf(host, "set_provider_holds").length > 1);
    expect(paramsOf(host, "set_provider_holds")[1]).toEqual({
      holds: [
        {
          providerId: "anthropic",
          reason: expect.stringMatching(
            /^The usage pause holds anthropic for this chat \(its 5-hour window is at this chat's limit\) until \w{3}, \d\d:\d\d \S+\.$/,
          ),
        },
      ],
    });
    // The chat itself, on GPT, is not paused; the same reading again sends nothing new.
    read(fiveHour("anthropic", 92, reset));
    await ticks();
    expect(paramsOf(host, "pause")).toEqual([]);
    expect(paramsOf(host, "set_provider_holds")).toHaveLength(2);

    // A host that takes its place hears of them as it starts.
    host.crash();
    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "Go on." }),
      call("one"),
    );
    await until(() => paramsOf(created[1], "set_provider_holds").length > 0);
    expect(paramsOf(created[1], "set_provider_holds")).toEqual([
      { holds: [expect.objectContaining({ providerId: "anthropic" })] },
    ]);

    // Under the mark again: it hears that every provider may be used.
    read(fiveHour("anthropic", 50, reset));
    await until(() => paramsOf(created[1], "set_provider_holds").length > 1);
    expect(paramsOf(created[1], "set_provider_holds")[1]).toEqual({ holds: [] });
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat that is not open can't be marked, and says so", async () => {
    const created: FakeChatHost[] = [];
    const runtime = createA0Runtime({
      ...context(created),
      usagePauseFile: join(scratch, crypto.randomUUID(), "usage-pause.json"),
    });
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await expect(
      getHandler(handlers, "setUsagePause")(
        { threadId: authorityThread, percent: 90 },
        call("one"),
      ),
    ).rejects.toMatchObject({ appError: { code: "not_found" } });
  });
});

describe("the chat session runtime: what an omp update relies on", () => {
  const scratch = join(globalThis.process.cwd(), ".data", `update-hold-${crypto.randomUUID()}`);
  afterAll(async () => {
    await removeTree(scratch);
  });

  /** A runtime that keeps an update hold and continues after usage limits, on a clock and timer the test moves. */
  function updating(
    created: FakeChatHost[],
    more: Partial<A0PortContext> = {},
    startup: FakeStartup = {},
  ) {
    const timer = firingTimer();
    const clock = { now: 1_790_000_000_000 };
    const runtimeContext: A0PortContext = {
      ...context(created, undefined, startup),
      usageResumeFile: join(scratch, crypto.randomUUID(), "usage-resume.json"),
      updateHoldFile: join(scratch, crypto.randomUUID(), "update-hold.json"),
      usageResumeClock: { now: () => clock.now, timer },
      ...more,
    };
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    const hold = (minutes: number) =>
      getHandler(handlers, "setUpdateHold")(
        { action: "hold", reason: "omp 18.18.9", minutes },
        call("updater"),
      );
    const release = () =>
      getHandler(handlers, "setUpdateHold")({ action: "release" }, call("updater"));
    return { runtimeContext, runtime, handlers, timer, hold, release };
  }

  test("while an update holds, a queued task is not sent, to its chat or a new one; once released, it is", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers, hold, release } = updating(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const toChat = { kind: "chat", threadId: authorityThread } as const;

    await hold(30);
    expect(await runtime.tasks.deliver(toChat, "nightly check")).toEqual({ outcome: "held" });
    const hostsBefore = created.length;
    expect(await runtime.tasks.deliver({ kind: "new", folder }, "nightly check")).toEqual({
      outcome: "held",
    });
    expect(created).toHaveLength(hostsBefore);
    expect(paramsOf(host, "prompt")).toEqual([]);

    await release();
    expect(await runtime.tasks.deliver(toChat, "nightly check")).toEqual({
      outcome: "sent",
      threadId: authorityThread,
    });
    expect(paramsOf(host, "prompt")).toEqual([{ text: "nightly check" }]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a hold set before the server restarts holds the new server's first task", async () => {
    const file = join(scratch, crypto.randomUUID(), "update-hold.json");
    const before = updating([], { updateHoldFile: file });
    await before.hold(30);
    await before.runtime.dispose();

    const after = updating([], { updateHoldFile: file });
    // At once, before anything else: the hold as kept, once it is read, never "none" while it is being read.
    expect(await getHandler(after.handlers, "updateHold")({}, call("updater"))).toMatchObject({
      held: true,
      reason: "omp 18.18.9",
    });
    expect(await after.runtime.tasks.deliver({ kind: "new", folder }, "nightly check")).toEqual({
      outcome: "held",
    });
    await after.release();
    await after.runtimeContext.processRegistry.closeAll();
  });

  test("a continue after a usage limit that comes due while an update holds waits, and runs once it ends", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers, timer, hold, release } = updating(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    // omp waits out a usage limit, then gives up.
    host.emitEvent({ type: "agent_start" });
    host.emitEvent({
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 60_000,
      errorMessage: "429 rate_limit_error",
    });
    host.emitEvent({ type: "auto_retry_end", success: false, attempt: 1, finalError: "429" });
    host.emitEvent({ type: "agent_end", messages: [] });
    host.emitEvent({ type: "session_settled" });
    await ticks();
    await hold(30);

    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([]);
    // Kept, not dropped: it is looked at again.
    expect(runtime.continuing.continuingIn(folder)).toHaveLength(1);

    await release();
    timer.fireAll();
    await ticks();
    expect(paramsOf(host, "prompt")).toEqual([{ text: "/retry" }]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat paused before a restart is paused again in its new omp; one resumed is not", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const first = created[0];
    if (first === undefined) throw new Error("missing fake host");
    first.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();

    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    const second = created.at(-1);
    expect(second).not.toBe(first);
    expect(paramsOf(second, "pause")).toEqual([{}]);

    // The new omp says it is paused; then the chat is resumed, and restarted again.
    second?.emitEvent({ type: "pause_changed", pausedAt: 2_000 });
    second?.emitEvent({ type: "pause_changed", pausedAt: null });
    await ticks();
    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    const third = created.at(-1);
    expect(third).not.toBe(second);
    expect(paramsOf(third, "pause")).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat closed while it is restarted, and opened again at once, runs in the omp the server holds for it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const { processRegistry } = runtimeContext;
    const runtime = createA0Runtime(runtimeContext);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    const ask = (handler: string, more: object = {}) =>
      getHandler(handlers, handler)({ threadId: authorityThread, ...more }, call("one"));
    await ask("open");
    const ended = Promise.withResolvers<void>();
    if (created[0] !== undefined) created[0].stopGate = ended.promise;
    const restarted = Promise.resolve(ask("restart")).catch(() => "stopped");
    await until(() => created.length === 2);
    await processRegistry.stop(authorityThread, 1);
    const opened = ask("open");
    await ticks();
    ended.resolve();
    await Promise.all([restarted, opened]);
    await ask("request", { method: "prompt", params: { text: "hello" } });
    const held = processRegistry.get(authorityThread) as FakeChatHost | undefined;
    expect(held?.methods).toContain("prompt");
    await runtime.dispose();
  });

  test("a chat paused in the moment its omp is stopped for a restart is paused in its new omp", async () => {
    const created: FakeChatHost[] = [];
    const runtime = createA0Runtime(context(created));
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const [old] = created;
    const stop = old?.stop.bind(old);
    Object.assign(old ?? {}, {
      stop: async () => {
        old?.emitEvent({ type: "pause_changed", pausedAt: 1_234 });
        await ticks(3);
        await stop?.();
      },
    });
    await getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    expect(created[1]?.methods).toContain("pause");
    await runtime.dispose();
  });

  test("a paused chat whose omp crashed comes back paused before the next message reaches it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const crashed = created[0];
    if (crashed === undefined) throw new Error("missing fake host");
    crashed.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    crashed.crash();

    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "after the crash" }),
      call("one"),
    );
    const revived = created[1];
    if (revived === undefined) throw new Error("the host was not started again");
    // Paused first, so the message waits in the chat instead of starting a turn.
    expect(revived.methods.indexOf("pause")).toBeGreaterThanOrEqual(0);
    expect(revived.methods.indexOf("pause")).toBeLessThan(revived.methods.indexOf("prompt"));
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat an earlier server left with a background job shows no reply under way, and one with a reply does", async () => {
    for (const isStreaming of [false, true]) {
      const left: FakeIdentity = {
        threadId: ThreadId.parse(`omp-session-left-${isStreaming}`),
        sessionFile: SessionFilePath.parse(hostPath(`/workspace/a0-7/.omp/${isStreaming}.jsonl`)),
      };
      const runtimeContext = context([], left);
      const host = new FakeChatHost({ threadId: left.threadId, folder }, left);
      host.extraState = { isSettled: false, isStreaming };
      const answer = host.writeLine.bind(host);
      host.writeLine = (line) => {
        if (line.includes('"replay_live"')) host.emitEvent({ type: "agent_start" });
        return answer(line);
      };
      const runtime = createA0Runtime(runtimeContext);
      const hello = {
        kind: "hello" as const,
        protocol: 1,
        ompVersion: "18.18.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: left.threadId, file: left.sessionFile, cwd: folder },
      };
      runtime.adopt(host, hello, { restartWhenSettled: true });
      await until(() => host.methods.includes("get_state"));
      await ticks(30);
      expect(runtimeContext.processRegistry.busyOf(left.threadId)).toBe(true);
      const starts = replayed(runtimeContext, left.threadId).filter((payload) =>
        JSON.stringify(payload).includes("agent_start"),
      );
      expect(starts).toHaveLength(isStreaming ? 1 : 0);
      await runtimeContext.processRegistry.closeAll();
    }
  });

  test("a paused chat an earlier server left running on an older omp comes back paused on this server's", async () => {
    const left: FakeIdentity = {
      threadId: ThreadId.parse("omp-session-paused-left"),
      sessionFile: SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/paused-left.jsonl")),
    };
    const created: FakeChatHost[] = [];
    const runtimeContext: A0PortContext = {
      ...context(created, left),
      sessionFileExists: async () => true,
    };
    const old = new FakeChatHost({ threadId: left.threadId, folder }, left);
    // Like a real host, it says it is paused when the new server asks what is live.
    const answer = old.writeLine.bind(old);
    old.writeLine = (line) => {
      const message = JSON.parse(line) as { kind?: string; method?: string };
      if (message.kind === "request" && message.method === "replay_live") {
        old.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
      }
      return answer(line);
    };
    createA0Runtime(runtimeContext).adopt(
      old,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.18.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: left.threadId, file: left.sessionFile, cwd: folder },
      },
      { restartWhenSettled: true },
    );
    await ticks(30);
    expect(old.status).toBe("stopped");
    expect(created).toHaveLength(1);
    expect(paramsOf(created[0], "pause")).toEqual([{}]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("chatHosts says each running chat's omp, whether it has settled, whether a reply runs and whether it is paused", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    const hosts = () => getHandler(handlers, "chatHosts")({}, call("updater"));
    const chat = { threadId: authorityThread, ompVersion: "18.12.6", movesWhenSettled: false };
    expect(await hosts()).toEqual({
      chats: [{ ...chat, settled: true, working: false, paused: false }],
    });

    // Paused while a reply runs.
    host.extraState = { isSettled: false, isStreaming: true };
    host.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    expect(await hosts()).toEqual({
      chats: [{ ...chat, settled: false, working: true, paused: true }],
    });

    // Not settled with no reply running: a background job keeps it busy.
    host.extraState = { isSettled: false, isStreaming: false };
    expect(await hosts()).toEqual({
      chats: [{ ...chat, settled: false, working: false, paused: true }],
    });
    await runtimeContext.processRegistry.closeAll();
  });

  test("pauseAll with chats listed resumes only those", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    const pauseAll = getHandler(handlers, "pauseAll");
    expect(await pauseAll({ paused: false, threadIds: [] }, call("updater"))).toEqual({ chats: 0 });
    expect(paramsOf(host, "resume")).toEqual([]);
    expect(
      await pauseAll({ paused: false, threadIds: [authorityThread] }, call("updater")),
    ).toEqual({ chats: 1 });
    expect(paramsOf(host, "resume")).toEqual([{}]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a task whose new chat was still opening when an update began waits, unsent", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, hold } = updating(created, {}, { holdHello: true });
    const delivering = runtime.tasks.deliver({ kind: "new", folder }, "nightly check");
    await ticks();
    await hold(30);
    created.at(-1)?.sendHello();
    expect(await delivering).toEqual({ outcome: "held" });
    expect(paramsOf(created.at(-1), "prompt")).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a paused chat whose new omp refused the pause is paused before its next message reaches it", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created, undefined, {
      // The omp that replaces the crashed one refuses its first pause.
      onCreate: (process) => {
        if (created.length === 2) process.refuse.set("pause", 1);
      },
    });
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const crashed = created[0];
    if (crashed === undefined) throw new Error("missing fake host");
    crashed.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    crashed.crash();
    const send = (text: string) =>
      getHandler(handlers, "request")(request(authorityThread, "prompt", { text }), call("one"));

    await expect(send("first try")).rejects.toBeDefined();
    const revived = created[1];
    if (revived === undefined) throw new Error("the host was not started again");
    expect(paramsOf(revived, "prompt")).toEqual([]);

    await send("second try");
    // The refused pause is asked again, before the message.
    expect(revived.methods.filter((method) => method === "pause")).toHaveLength(2);
    expect(revived.methods.lastIndexOf("pause")).toBeLessThan(revived.methods.indexOf("prompt"));
    await runtimeContext.processRegistry.closeAll();
  });

  test("a pause or resume asked while the chat's omp restarts is what its new omp follows", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created, undefined, {
      onCreate: (process) => {
        if (created.length >= 2) process.holdHello = true;
      },
    });
    const handlers = handlersFor(runtimeContext);
    const pauseAll = getHandler(handlers, "pauseAll");
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    created[0]?.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();

    // Resumed while its omp restarts: the resume waits for the new omp and reaches it, and the chat runs.
    const restarting = getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    await ticks();
    const resuming = pauseAll({ paused: false, threadIds: [authorityThread] }, call("updater"));
    await ticks();
    created[1]?.sendHello();
    await restarting;
    expect(await resuming).toEqual({ chats: 1 });
    expect(created[1]?.pausedAt).toBeNull();

    // Paused while it restarts again: the next omp ends paused.
    const again = getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    await ticks();
    const pausing = pauseAll({ paused: true, threadIds: [authorityThread] }, call("updater"));
    await ticks();
    created[2]?.sendHello();
    await again;
    expect(await pausing).toEqual({ chats: 1 });
    expect(created[2]?.pausedAt).not.toBeNull();
    await runtimeContext.processRegistry.closeAll();
  });

  test("a pause asked while a restarting omp is still being set up, after its own pause step, reaches it", async () => {
    const created: FakeChatHost[] = [];
    let answerTools: () => void = () => undefined;
    const runtimeContext = context(created, undefined, {
      // The new omp answers the app's tools late: the restart is still under way after its pause step.
      onCreate: (process) => {
        if (created.length === 2) {
          process.holdHostTools = new Promise<void>((resolve) => {
            answerTools = resolve;
          });
        }
      },
    });
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    await getHandler(handlers, "request")(
      registration("set_host_tools", "owner-one", { tools: [toolOne] }),
      call("one"),
    );
    const restarting = getHandler(handlers, "restart")({ threadId: authorityThread }, call("one"));
    await ticks();
    const pausing = getHandler(handlers, "pauseAll")(
      { paused: true, threadIds: [authorityThread] },
      call("updater"),
    );
    await ticks();
    answerTools();
    await restarting;
    expect(await pausing).toEqual({ chats: 1 });
    expect(created[1]?.pausedAt).not.toBeNull();
    await runtimeContext.processRegistry.closeAll();
  });

  test("a resume that reaches a host whose pause was refused leaves the chat running", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created, undefined, {
      onCreate: (process) => {
        if (created.length === 2) process.refuse.set("pause", 1);
      },
    });
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    created[0]?.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    created[0]?.crash();
    const send = (text: string) =>
      getHandler(handlers, "request")(request(authorityThread, "prompt", { text }), call("one"));
    await expect(send("first try")).rejects.toBeDefined();
    const revived = created[1];
    if (revived === undefined) throw new Error("the host was not started again");

    expect(
      await getHandler(handlers, "pauseAll")(
        { paused: false, threadIds: [authorityThread] },
        call("updater"),
      ),
    ).toEqual({ chats: 1 });
    await send("after the resume");
    expect(revived.methods.filter((method) => method === "pause")).toHaveLength(1);
    expect(paramsOf(revived, "prompt")).toEqual([{ text: "after the resume" }]);
    expect(revived.pausedAt).toBeNull();
    await runtimeContext.processRegistry.closeAll();
  });

  test("a host that keeps refusing the pause still answers other requests; a message to it is refused", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created, undefined, {
      onCreate: (process) => {
        if (created.length === 2) process.refuse.set("pause", 99);
      },
    });
    const handlers = handlersFor(runtimeContext);
    const ask = (method: string, params: Record<string, unknown> = {}) =>
      getHandler(handlers, "request")(request(authorityThread, method, params), call("one"));
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    created[0]?.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    created[0]?.crash();
    await expect(ask("prompt", { text: "first try" })).rejects.toBeDefined();

    await expect(ask("get_state")).resolves.toMatchObject({ isSettled: true });
    await expect(ask("prompt", { text: "second try" })).rejects.toBeDefined();
    expect(paramsOf(created[1], "prompt")).toEqual([]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("chatHosts lists a chat still being taken over, with the omp it runs and that it moves", async () => {
    const left: FakeIdentity = {
      threadId: ThreadId.parse("omp-session-taking-over"),
      sessionFile: SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/taking-over.jsonl")),
    };
    const created: FakeChatHost[] = [];
    const { runtimeContext, runtime, handlers, timer } = updating(created, {
      sessionFileExists: async () => true,
    });
    const old = new FakeChatHost({ threadId: left.threadId, folder }, left);
    // It has not answered yet: the takeover is under way.
    old.holdHello = true;
    runtime.adopt(
      old,
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.18.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: left.threadId, file: left.sessionFile, cwd: folder },
      },
      { restartWhenSettled: true },
    );
    const hosts = getHandler(handlers, "chatHosts")({}, call("updater"));
    await ticks();
    timer.fireAll();
    expect(await hosts).toMatchObject({
      chats: [{ threadId: left.threadId, ompVersion: "18.18.5", movesWhenSettled: true }],
    });
    old.sendHello();
    await runtimeContext.processRegistry.closeAll();
  });

  test("a resume asked while the chat's omp is down leaves its next omp unpaused", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created);
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ threadId: authorityThread }, call("one"));
    const crashed = created[0];
    if (crashed === undefined) throw new Error("missing fake host");
    crashed.emitEvent({ type: "pause_changed", pausedAt: 1_000 });
    await ticks();
    crashed.crash();
    expect(
      await getHandler(handlers, "request")(request(authorityThread, "resume"), call("one")),
    ).toEqual({ pausedAt: null });

    await getHandler(handlers, "request")(
      request(authorityThread, "prompt", { text: "after the crash" }),
      call("one"),
    );
    expect(paramsOf(created[1], "pause")).toEqual([]);
    expect(paramsOf(created[1], "prompt")).toEqual([{ text: "after the crash" }]);
    await runtimeContext.processRegistry.closeAll();
  });

  test("a chat's helpers are counted for the list and reach no app; its omp's end, a stop as much as a crash, ends them", async () => {
    const root = await mkdtemp(join(tmpdir(), "omp-helpers-"));
    const helpers = await ChatHelpersBook.open(join(root, "helpers.json"));
    const created: FakeChatHost[] = [];
    const runtimeContext = { ...context(created), helpers };
    const handlers = handlersFor(runtimeContext);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const process = created[0];
    if (process === undefined) throw new Error("missing fake host");
    const row = { threadId: authorityThread, sessionFile: authorityFile };
    // A host from before says nothing of them.
    process.emitEvent({ type: "agent_start" });
    expect(helpers.list()).toEqual([]);
    process.emitEvent({ type: "helpers", working: ["a", "b"], ended: [] });
    process.emitEvent({ type: "helpers", working: ["b"], ended: [{ id: "a", at: Date.now() }] });
    expect(helpers.list()).toEqual([{ ...row, working: 1, recent: 2 }]);
    expect(JSON.stringify(replayed(runtimeContext, authorityThread))).not.toContain("helpers");

    // One the person woke works while the chat itself has settled: its omp is not stopped under it.
    const settled = async () =>
      (await getHandler(handlers, "chatHosts")({}, call("one"))) as object;
    expect(await settled()).toMatchObject({ chats: [{ settled: false }] });
    process.emitEvent({ type: "helpers", working: [], ended: [{ id: "b", at: Date.now() }] });
    expect(await settled()).toMatchObject({ chats: [{ settled: true }] });
    process.emitEvent({ type: "helpers", working: ["b"], ended: [] });

    process.crash();
    expect(helpers.list()).toEqual([{ ...row, working: 0, recent: 2 }]);
    await getHandler(handlers, "request")(request(authorityThread, "get_state"), call("one"));
    created.at(-1)?.emitEvent({ type: "helpers", working: ["c"], ended: [] });
    expect(helpers.list()).toEqual([{ ...row, working: 1, recent: 3 }]);
    await runtimeContext.processRegistry.stop(authorityThread, 1);
    expect(helpers.list()).toEqual([{ ...row, working: 0, recent: 3 }]);
    await helpers.close();
    await removeTree(root);
  });

  test("chatHosts lists a chat once it knows its own id, not while it opens", async () => {
    const created: FakeChatHost[] = [];
    const runtimeContext = context(created, undefined, { holdHello: true });
    const handlers = handlersFor(runtimeContext);
    const hosts = () => getHandler(handlers, "chatHosts")({}, call("updater"));
    const opening = getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    await ticks();
    expect(await hosts()).toEqual({ chats: [] });
    created[0]?.sendHello();
    await opening;
    expect(await hosts()).toMatchObject({ chats: [{ threadId: authorityThread }] });
    await runtimeContext.processRegistry.closeAll();
  });

  test("chatHosts says a chat taken over from an older omp moves once it settles", async () => {
    const left: FakeIdentity = {
      threadId: ThreadId.parse("omp-session-older-left"),
      sessionFile: SessionFilePath.parse(hostPath("/workspace/a0-7/.omp/older-left.jsonl")),
    };
    const created: FakeChatHost[] = [];
    // Its first reply is not saved yet and a page holds it, so it keeps running on the older omp for now.
    const runtimeContext: A0PortContext = {
      ...context(created, left),
      sessionFileExists: async () => false,
    };
    const runtime = createA0Runtime(runtimeContext);
    runtime.adopt(
      new FakeChatHost({ threadId: left.threadId, folder }, left),
      {
        kind: "hello",
        protocol: 1,
        ompVersion: "18.18.5",
        methods: [...CHAT_HOST_METHODS],
        session: { id: left.threadId, file: left.sessionFile, cwd: folder },
      },
      { restartWhenSettled: true },
    );
    runtimeContext.processRegistry.acquire({ threadId: left.threadId, folder });
    await ticks(30);
    const handlers = runtime.registrations[0]?.handlers as HandlerSet;
    expect(await getHandler(handlers, "chatHosts")({}, call("updater"))).toMatchObject({
      chats: [{ threadId: left.threadId, movesWhenSettled: true, paused: false }],
    });
    await runtimeContext.processRegistry.closeAll();
  });

  test("chatHosts says settled: null for a host that does not answer in time", async () => {
    const created: FakeChatHost[] = [];
    const { runtimeContext, handlers, timer } = updating(created);
    await getHandler(handlers, "open")({ folderPath: folder, start: "new" }, call("one"));
    const host = created[0];
    if (host === undefined) throw new Error("missing fake host");
    host.holdState = new Promise(() => undefined);
    const hosts = getHandler(handlers, "chatHosts")({}, call("updater"));
    await ticks();
    timer.fireAll();
    expect(await hosts).toMatchObject({ chats: [{ threadId: authorityThread, settled: null }] });
    await runtimeContext.processRegistry.closeAll();
  });
});

/**
 * Pages that open one chat, give up, close it, lose their line and come back, in any order and at any moment of the chat's
 * start and stop, as phones on a bad line do. Whoever has it open in the end is answered and hears what happens in it.
 */
describe("pages that come and go, at random", () => {
  /** Numbers from 0 to 1, the same ones for the same seed. */
  const numbers = (seed: number) => {
    let state = seed * 2_654_435_761;
    return (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
  };

  interface Asked {
    /** The line it was asked on, and what tells the server that it is given up, as that line's end does. */
    readonly line: string;
    readonly gone: AbortController;
    readonly result: Promise<unknown>;
    settled: boolean;
    /** A program of the chat's ended by itself meanwhile. */
    crashed: boolean;
  }
  interface Opened extends Asked {
    /** What the page asks beside its open, in the same go. */
    readonly beside: Promise<unknown>;
  }

  async function course(seed: number): Promise<void> {
    const next = numbers(seed);
    // Its own: a program is made whenever the course gets there.
    const slowly = numbers(-seed);
    const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)] as T;
    const created: FakeChatHost[] = [];
    const greeted = new Set<FakeChatHost>();
    const stops: (() => void)[] = [];
    const runtimeContext = context(created, undefined, {
      holdHello: true,
      onCreate: (process) => {
        if (slowly() < 0.4) return;
        const through = Promise.withResolvers<void>();
        process.stopGate = through.promise;
        stops.push(through.resolve);
      },
    });
    const chatPort = createA0Runtime(runtimeContext).registrations[0];
    if (chatPort === undefined) throw new Error("missing registration");
    const handlers = chatPort.handlers as HandlerSet;
    const registry = runtimeContext.processRegistry;
    const ask = (name: string, args: unknown, page: string, signal?: AbortSignal) =>
      Promise.resolve()
        .then(() => getHandler(handlers, name)(args, call(page, signal)))
        .catch((error: unknown) => error);
    const pages = ["phone", "desktop"].map((name) => ({
      name,
      line: 1,
      opened: null as Opened | null,
    }));
    type Page = (typeof pages)[number];
    const lineOf = (page: Page) => `${page.name}-${page.line}`;
    const chat = { threadId: authorityThread };
    /** Names given to the chat from the list: a chat nobody has open is opened for it, and let go of again. */
    const renames: Asked[] = [];
    const heard = <A extends Asked>(asked: A): A => {
      void asked.result.then(() => {
        asked.settled = true;
      });
      return asked;
    };
    const open = (page: Page): void => {
      const line = lineOf(page);
      const gone = new AbortController();
      page.opened = heard({
        line,
        gone,
        result: ask("open", chat, line, gone.signal),
        beside: ask("openRequests", chat, line),
        settled: false,
        crashed: false,
      });
    };
    /** The page lets go of the chat: an open that went through although it was given up is closed. */
    const leave = (page: Page): void => {
      const { opened } = page;
      page.opened = null;
      opened?.gone.abort();
      void opened?.result.then((result) => {
        if (!(result instanceof Error)) void ask("close", chat, opened.line);
      });
    };
    const running = () => created.filter((process) => process.status === "running");
    const greet = () => {
      const waits = running().find((process) => !greeted.has(process));
      if (waits === undefined) return;
      greeted.add(waits);
      waits.sendHello();
    };
    const did: string[] = [];
    const act: Readonly<Record<string, (page: Page) => void>> = {
      opens: (page) => {
        // The page shows it already.
        if (page.opened?.settled === true) return;
        leave(page);
        open(page);
      },
      leaves: leave,
      "loses its line": (page) => {
        page.opened?.gone.abort();
        page.opened = null;
        for (const { gone, line } of renames) if (line === lineOf(page)) gone.abort();
        void chatPort.onConnectionClosed?.(lineOf(page));
        page.line += 1;
      },
      "names it": (page) => {
        const line = lineOf(page);
        const gone = new AbortController();
        const result = ask("rename", { ...chat, name: page.name }, line, gone.signal);
        renames.push(heard({ line, gone, result, settled: false, crashed: false }));
      },
      "hello comes": greet,
      "a stop is through": () => stops.shift()?.(),
      "the program ends": () => {
        const process = pick(running());
        if (process === undefined) return;
        for (const { opened } of pages) if (opened !== null) opened.crashed = true;
        for (const rename of renames) if (!rename.settled) rename.crashed = true;
        process.crash();
      },
    };
    const often = ["opens", "opens", "opens", "leaves", "loses its line", "hello comes"];
    const seldom = ["hello comes", "a stop is through", "the program ends", "names it"];
    for (let step = 0; step < 14; step += 1) {
      const page = pick(pages);
      const what = pick(next() < 0.7 ? often : seldom);
      did.push(`${page.name} ${what}`);
      act[what]?.(page);
      await ticks(Math.floor(next() * 4));
    }
    // What was held back goes on.
    const through = () =>
      renames.every(({ settled }) => settled) &&
      pages.every(({ opened }) => opened === null || opened.settled);
    for (const end = Date.now() + 5_000; Date.now() < end && !(through() && stops.length === 0); ) {
      greet();
      stops.shift()?.();
      await Bun.sleep(1);
    }
    greet();
    await ticks();
    const wrong: string[] = [];
    if (!through()) wrong.push("an open or a name never ended");
    // Also one whose page lost its line since: it showed the name from the press on.
    for (const { result, settled, crashed } of renames) {
      const named = settled ? await result : null;
      if (named instanceof Error && !crashed) wrong.push(`a name was refused: ${named.message}`);
    }
    const there: Page[] = [];
    for (const page of pages) {
      if (page.opened === null || !page.opened.settled) continue;
      const result = await page.opened.result;
      if (result instanceof Error) {
        if (!page.opened.crashed) wrong.push(`${page.name} was refused: ${result.message}`);
        continue;
      }
      there.push(page);
      const beside = await page.opened.beside;
      if (beside instanceof Error && !page.opened.crashed)
        wrong.push(`${page.name} was refused beside its open: ${beside.message}`);
    }
    if (running().length > 1) wrong.push(`${running().length} programs run on one file`);
    if (registry.watcherCount(authorityThread) !== there.length)
      wrong.push(`${registry.watcherCount(authorityThread)} views, ${there.length} pages`);
    for (const page of there) {
      const said = ask(
        "request",
        request(authorityThread, "prompt", { text: page.name }),
        lineOf(page),
      );
      const answers: unknown[] = [];
      void said.then((came) => answers.push(came));
      // A program started for it can come later than any count of turns: the chat's file is looked at first.
      const end = Date.now() + 5_000;
      for (let round = 0; answers.length === 0 && Date.now() < end; round += 1) {
        if (round < 10) await ticks(2);
        else await Bun.sleep(1);
        greet();
      }
      const [answer] = answers.length === 0 ? [new Error("no answer")] : answers;
      if (answer instanceof Error) wrong.push(`${page.name} says something: ${answer.message}`);
    }
    if (there.length > 0) {
      const last = running().at(-1);
      last?.emitEvent({ type: "agent_start", seed });
      await ticks();
      const told = replayed(runtimeContext, authorityThread).filter(
        (payload) =>
          payloadKind(payload) === "event" &&
          (payload as { event: { type: string } }).event.type === "agent_start",
      );
      if (told.length !== 1) wrong.push(`what happened was heard ${told.length} times`);
    }
    // The whole course: a comparison leaves out what is the same.
    if (wrong.length > 0)
      throw new Error(`Course ${seed} (${did.join(", ")}): ${wrong.join("; ")}`);
  }

  test("whoever has the chat open in the end is answered and hears what happens in it", async () => {
    for (let seed = 1; seed <= 200; seed += 1) await course(seed);
  }, 60_000);
});
