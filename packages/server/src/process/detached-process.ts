/**
 * A chat host started to outlive the server (D2, `D2-step1-plan.md`): in its own systemd user scope when the user's
 * service manager is there, so stopping or restarting the server's service stops no host, else in a session of its own.
 * The server reaches it over its Unix socket (`chat-host/socket.ts`) instead of pipes. Its output goes to
 * `<socket>.log`, whose tail stands in for the stderr a piped host gives. `release` lets go of a host without ending
 * it; `stop` ends it, as for a piped host.
 */
import { closeSync, existsSync, openSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";
import type { AppError, OmpProcessId, ProcessStatus } from "@omp-app/contracts";
import {
  AppFailure,
  asSentence,
  FolderPath,
  OmpProcessId as OmpProcessIdSchema,
  ThreadId,
} from "@omp-app/contracts";
import {
  CHAT_HOST_SOCKET_ARG,
  CHAT_HOST_WALL_ARG,
  type ChatHostHello,
  parseHostLine,
} from "@omp-app/contracts/chat-host";
import { refusedBeside, WallFile, type WallSpec } from "../agents/wall/spec";
import { writeFileAtomic } from "../modules/A1/fs/atomic-file";
import { type HostFiles, hostFiles, hostsIn, removeHostFiles } from "./host-files";
import { hostsFolderIsPrivate } from "./hosts-folder";
import {
  buildChatEnv,
  homeFolderArguments,
  type OmpProcess,
  type OmpProcessEvent,
  type OmpProcessListener,
  type ProcessTimer,
  type SpawnOmpProcessOptions,
} from "./omp-process";

/**
 * What a chat's omp, and all it starts, may take of the computer's memory; past it a command it runs is ended, or, when omp
 * itself took it, that chat alone. Without a limit one chat of 1.9 GB took 13 GB as it loaded, and with half of the
 * computer one took 9.5 GB beside fifteen others: the server and every other chat stood still for minutes, and for 25 s
 * (2026-12-23, 2026-12-25).
 */
const CHAT_MEMORY_MAX = Bun.env.OMP_APP_CHAT_MEMORY_MAX;
/** What a chat works in: omp with its helpers, and a build it runs. */
const WORKS_IN = 4 * 1024 ** 3;
/** omp takes about this many times a chat's file as it loads it (2.4 GB at the most for one of 2 GB). */
const LOADS_AT = 1.5;

/** A larger computer has room for more chats, not for a larger one: what a chat does by itself stays within this. */
const ENOUGH = 8 * 1024 ** 3;

/**
 * A third of the computer's memory for a chat with a file this large, and at most `ENOUGH`; more, up to three quarters
 * of the computer, only where the file needs it.
 */
export function chatMemoryMax(fileBytes: number, computer = totalmem()): string {
  const share = Math.min(1 / 3, ENOUGH / computer);
  const needs = (WORKS_IN + fileBytes * LOADS_AT) / computer;
  return CHAT_MEMORY_MAX ?? `${Math.round(Math.min(0.75, Math.max(share, needs)) * 100)}%`;
}

/** The systemd slice all chats run in, beside the app's own service. */
const CHATS_SLICE = "app-ompchats.slice";
const CHATS_MEMORY_MAX = Bun.env.OMP_APP_CHATS_MEMORY_MAX ?? "70%";

/**
 * Leaves the app's server, and what else the computer runs, memory of its own however many chats take theirs at once.
 * systemd keeps the limit until the computer restarts, so every start of the server sets it. True once it holds.
 */
export async function limitAllChats(): Promise<boolean> {
  try {
    const set = Bun.spawn(
      [
        "systemctl",
        "--user",
        "set-property",
        "--runtime",
        CHATS_SLICE,
        `MemoryMax=${CHATS_MEMORY_MAX}`,
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 10_000 },
    );
    return (await set.exited) === 0;
  } catch {
    return false;
  }
}

/** The chat's file its omp loads; undefined for a new chat. */
export function resumedFile(args: readonly string[]): string | undefined {
  const at = args.indexOf("--resume");
  return at === -1 ? undefined : args[at + 1];
}

/** The size of the chat's file its omp loads; 0 for a new chat. */
async function resumedBytes(args: readonly string[]): Promise<number> {
  const file = resumedFile(args);
  if (file === undefined) return 0;
  return stat(file).then(
    ({ size }) => size,
    () => 0,
  );
}

const DEFAULT_TERMINATION_GRACE_MS = 5_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
const MAX_LOG_TAIL = 16 * 1024;

/** Whether a process is still there (signal 0 checks without signalling). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The systemd scope of a host. */
const scopeOf = ({ id }: HostFiles) => `omp-app-chat-${id}`;

/** What is known of a walled host outside its wall; null when its file says nothing. */
async function wallOf(file: string): Promise<WallFile | null> {
  try {
    return WallFile.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return null;
  }
}

/** Whether the system ended a host for its memory just now, by its scope's journal: the scope may be gone with it. */
async function endedForMemory(files: HostFiles): Promise<boolean> {
  if (process.platform !== "linux") return false;
  try {
    const journal = Bun.spawn(
      ["journalctl", "--user", `--unit=${scopeOf(files)}.scope`, "--since=-1min", "--output=cat"],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 2_000 },
    );
    return /oom-kill|OOM killer/.test(await journal.stdout.text());
  } catch {
    return false;
  }
}

/** Ends what a host left running in its scope. */
function stopScope(files: HostFiles): void {
  Bun.spawn(["systemctl", "--user", "stop", "--no-block", `${scopeOf(files)}.scope`], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
}

export interface DetachedOmpProcessOptions extends SpawnOmpProcessOptions {
  /** The folder of the hosts' sockets and logs; made the user's alone. */
  readonly hostsDir: string;
  /** Start each host in its own systemd user scope; else in a session of its own (`setsid`). */
  readonly systemdScope: boolean;
  /** How long a starting host may take to open its socket. Default 30 s. */
  readonly connectTimeoutMs?: number;
  /** What it may take of the computer's memory, as systemd writes it; without it a chat's own share (`chatMemoryMax`). */
  readonly memoryMax?: string;
  /** Its share of the processors while several want them; without it any other's (100). */
  readonly cpuWeight?: number;
  /** An agent's chat runs behind a wall with this inside it (`agents/wall/`). */
  readonly wall?: WallSpec;
}

/** Whether the user's systemd service manager answers here: its bus in the runtime folder, and `systemd-run`. */
export function systemdUserScopes(env: Readonly<Record<string, string | undefined>>): boolean {
  const runtime = env.XDG_RUNTIME_DIR;
  return (
    runtime !== undefined && existsSync(join(runtime, "bus")) && Bun.which("systemd-run") !== null
  );
}

function failure(code: "omp_exited" | "conflict", message: string): AppFailure {
  return new AppFailure({ code, message, retryable: code === "omp_exited" });
}

class DetachedOmpProcess implements OmpProcess {
  readonly threadId: ThreadId;
  readonly folder: FolderPath;
  readonly #options: DetachedOmpProcessOptions;
  readonly #timer: ProcessTimer;
  readonly #listeners = new Set<OmpProcessListener>();
  readonly #chunkListeners = new Set<(chunk: Uint8Array) => void>();
  readonly #closeListeners = new Set<(cause?: unknown) => void>();
  #status: ProcessStatus = "starting";
  #processId: OmpProcessId | undefined;
  #child: Bun.Subprocess | undefined;
  #socket: Bun.Socket<undefined> | undefined;
  #files: HostFiles | undefined;
  /** Its limit (`chatMemoryMax`); none known for one an earlier server started. */
  #memoryMax: string | undefined;
  #outgoing: Uint8Array[] = [];
  #drained: (() => void)[] = [];
  #startPromise: Promise<void> | undefined;
  #terminal = false;
  #released = false;
  #logTail = "";
  /** Until a client listens: the host's first line, its hello (see `#deliver`). */
  #hello: Uint8Array[] = [];
  #helloEnded = false;
  /** The host's process id from its hello, for a host this server attached to instead of starting (D2). */
  #adoptedPid: number | undefined;
  /** Waiting for the link to the host to close. */
  #disconnectWaiters: (() => void)[] = [];

  constructor(options: DetachedOmpProcessOptions) {
    this.threadId = options.threadId;
    this.folder = options.folder;
    this.#options = options;
    this.#timer = options.timer ?? {
      setTimeout: (handler, delayMs) => globalThis.setTimeout(handler, delayMs),
      clearTimeout: (handle) => globalThis.clearTimeout(handle as number | Timer),
    };
  }

  /**
   * Attaches to a host already running (D2: a server that starts finds the hosts an earlier one left): connects to its
   * socket and reads its hello, which names the chat. The hello stays first in what the chat's client reads.
   * `"absent"` when nothing listens on the socket (its host is gone); null when something does but sends no hello in
   * time (a host still held by another server closes a second connection at once): that socket must stay. A walled host
   * that names another chat than its own is no host of an agent's any more, but something the agent put there: it is ended.
   */
  static async attach(options: {
    readonly files: HostFiles;
    readonly timer?: ProcessTimer;
    readonly terminationGraceMs?: number;
    readonly helloTimeoutMs?: number;
  }): Promise<
    { readonly process: DetachedOmpProcess; readonly hello: ChatHostHello } | "absent" | null
  > {
    let target: DetachedOmpProcess | undefined;
    const early: Uint8Array[] = [];
    let ended = false;
    const { files } = options;
    const wall = files.walled === null ? undefined : await wallOf(files.walled.file);
    if (wall === null) return "absent";
    let socket: Bun.Socket<undefined>;
    try {
      socket = await Bun.connect({
        unix: files.socket,
        socket: {
          data: (_socket, data) => {
            if (target === undefined) early.push(data);
            else target.#deliver(data);
          },
          drain: () => {
            if (target !== undefined) target.#send();
          },
          close: () => {
            if (target === undefined) ended = true;
            else target.#onDisconnected();
          },
          error: () => undefined,
        },
      });
    } catch {
      return "absent";
    }
    const deadline = Date.now() + (options.helloTimeoutMs ?? 5_000);
    const decoder = new TextDecoder();
    let text = "";
    let read = 0;
    for (;;) {
      while (read < early.length) text += decoder.decode(early[read++], { stream: true });
      const newline = text.indexOf("\n");
      if (newline !== -1) {
        const parsed = parseHostLine(text.slice(0, newline));
        if (!parsed.ok || parsed.value.kind !== "hello") {
          socket.end();
          return null;
        }
        const hello = parsed.value;
        if (wall !== undefined && !saysItsOwn(hello, wall)) {
          socket.end();
          endKeeper(wall);
          return "absent";
        }
        const attached = new DetachedOmpProcess({
          threadId: ThreadId.parse(hello.session.id),
          folder: FolderPath.parse(hello.session.cwd),
          chatCommand: [],
          hostsDir: "",
          systemdScope: false,
          ...(wall === undefined ? {} : { wall }),
          ...(options.timer === undefined ? {} : { timer: options.timer }),
          ...(options.terminationGraceMs === undefined
            ? {}
            : { terminationGraceMs: options.terminationGraceMs }),
        });
        attached.#processId = OmpProcessIdSchema.parse(crypto.randomUUID());
        attached.#socket = socket;
        attached.#files = files;
        attached.#adoptedPid = wall === undefined ? hello.pid : wall.pid;
        attached.#startPromise = Promise.resolve();
        attached.#status = "running";
        for (const chunk of early) attached.#deliver(chunk);
        target = attached;
        if (ended) attached.#onDisconnected();
        return { process: attached, hello };
      }
      if (ended || Date.now() > deadline) {
        socket.end();
        return null;
      }
      await Bun.sleep(20);
    }
  }

  get status(): ProcessStatus {
    return this.#status;
  }

  get pid(): number | undefined {
    return this.#child?.pid ?? this.#adoptedPid;
  }

  get processId(): OmpProcessId | undefined {
    return this.#processId;
  }

  get stderrTail(): string {
    return this.#logTail;
  }

  /** Reads the host's log into the tail: what it said before it ended. */
  async stderrSettled(): Promise<void> {
    if (this.#files === undefined) return;
    try {
      const log = Bun.file(this.#files.log);
      this.#logTail = await log.slice(Math.max(0, log.size - MAX_LOG_TAIL)).text();
    } catch {
      // No log yet: nothing to show.
    }
  }

  start(): Promise<void> {
    if (this.#terminal)
      return Promise.reject(failure("conflict", "This omp process was already stopped"));
    this.#startPromise ??= this.#launch();
    return this.#startPromise;
  }

  async #launch(): Promise<void> {
    this.#setStatus("starting");
    const options = this.#options;
    const homeDir = options.homeDir ?? (Bun.env.HOME as string);
    const processId = OmpProcessIdSchema.parse(crypto.randomUUID());
    this.#processId = processId;
    await mkdir(options.hostsDir, { recursive: true, mode: 0o700 });
    if (!hostsFolderIsPrivate(options.hostsDir))
      throw failure(
        "omp_exited",
        `The folder for chats, ${options.hostsDir}, does not belong only to this user. Another user may have created it.`,
      );
    const { wall } = options;
    const files = hostFiles(options.hostsDir, processId, wall !== undefined);
    this.#files = files;
    let child: Bun.Subprocess;
    try {
      const env = await buildChatEnv({
        overrides: options.env ?? {},
        homeDir,
        folder: this.folder,
      });
      const chat = [
        ...options.chatCommand,
        `${CHAT_HOST_SOCKET_ARG}=${files.socket}`,
        ...(await homeFolderArguments(this.folder, homeDir)),
        ...(options.args ?? []),
      ];
      const command =
        files.walled === null
          ? chat
          : [...options.chatCommand.slice(0, -1), CHAT_HOST_WALL_ARG, files.walled.file, ...chat];
      if (files.walled !== null) {
        const known = this.threadId.startsWith("provisional-") ? {} : { chat: this.threadId };
        const said = JSON.stringify({ ...wall, run: files.walled.folder, ...known });
        await writeFile(files.walled.file, said, { mode: 0o600 });
      }
      this.#memoryMax = options.memoryMax ?? chatMemoryMax(await resumedBytes(options.args ?? []));
      const launcher = options.systemdScope
        ? [
            "systemd-run",
            "--user",
            "--scope",
            "--collect",
            "--quiet",
            `--slice=${CHATS_SLICE}`,
            "-p",
            `MemoryMax=${this.#memoryMax}`,
            ...(options.cpuWeight === undefined ? [] : ["-p", `CPUWeight=${options.cpuWeight}`]),
            // A command that takes too much ends alone, and its chat goes on.
            "-p",
            "OOMPolicy=continue",
            `--unit=${scopeOf(files)}`,
            "--",
          ]
        : ["setsid"];
      const log = openSync(files.log, "a", 0o600);
      try {
        child = (options.spawn ?? Bun.spawn)([...launcher, ...command], {
          // Bun reads a `.env` and a `bunfig.toml` where a program starts: a keeper never starts where an agent writes.
          cwd: files.walled === null ? this.folder : options.hostsDir,
          env,
          stdin: "ignore",
          stdout: log,
          stderr: log,
        });
      } finally {
        closeSync(log);
      }
    } catch (error) {
      this.#setStatus("error");
      const message = error instanceof Error ? error.message : String(error);
      const failed = failure("omp_exited", `Could not start omp. ${asSentence(message)}`);
      this.#emit({ status: "error", error: failed.appError });
      throw failed;
    }
    this.#child = child;
    void child.exited.then(() => this.#onChildExited());
    try {
      this.#socket = await this.#connect(files.socket, child);
    } catch (error) {
      await this.stderrSettled();
      this.#setStatus("error");
      const failed =
        error instanceof AppFailure
          ? error
          : failure("omp_exited", `Could not connect to omp. ${asSentence(String(error))}`);
      this.#emit({ status: "error", error: failed.appError });
      throw failed;
    }
    this.#setStatus("running");
  }

  /** Connects to the host's socket once it is open; fails when the host ends first or takes too long. */
  async #connect(path: string, child: Bun.Subprocess): Promise<Bun.Socket<undefined>> {
    const deadline = Date.now() + (this.#options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
    for (;;) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw failure("omp_exited", "omp stopped before it was ready");
      if (existsSync(path)) {
        try {
          return await Bun.connect({
            unix: path,
            socket: {
              data: (_socket, data) => this.#deliver(data),
              drain: () => this.#send(),
              close: () => this.#onDisconnected(),
              error: () => undefined,
            },
          });
        } catch {
          // Not listening yet.
        }
      }
      if (Date.now() > deadline) throw failure("omp_exited", "omp took too long to start");
      await Bun.sleep(50);
    }
  }

  #deliver(chunk: Uint8Array): void {
    if (this.#chunkListeners.size > 0) {
      for (const listener of [...this.#chunkListeners]) listener(chunk);
      return;
    }
    // Nobody reads yet: a host attached at this server's start, whose chat is not open. Its hello is kept for the client
    // that opens the chat; what follows is dropped, since that client asks the host for what is live then
    // (`replay_live`). A host this server starts is read from before it starts.
    if (this.#helloEnded) return;
    const newline = chunk.indexOf(10);
    if (newline === -1) {
      this.#hello.push(chunk);
      return;
    }
    this.#hello.push(chunk.subarray(0, newline + 1));
    this.#helloEnded = true;
  }

  #send(): void {
    const socket = this.#socket;
    if (socket === undefined) return;
    while (this.#outgoing.length > 0) {
      const chunk = this.#outgoing[0] as Uint8Array;
      const written = socket.write(chunk);
      if (written < 0) return;
      if (written < chunk.length) {
        this.#outgoing[0] = chunk.subarray(written);
        return;
      }
      this.#outgoing.shift();
    }
    for (const resolve of this.#drained.splice(0)) resolve();
  }

  writeLine(line: string): Promise<void> {
    if (this.#socket === undefined)
      return Promise.reject(
        failure("omp_exited", "Could not send data to omp. It is not connected"),
      );
    this.#outgoing.push(new TextEncoder().encode(line));
    const done = new Promise<void>((resolve) => this.#drained.push(resolve));
    this.#send();
    return done;
  }

  onChunk(listener: (chunk: Uint8Array) => void): () => void {
    this.#chunkListeners.add(listener);
    for (const chunk of this.#hello.splice(0)) listener(chunk);
    this.#helloEnded = true;
    return () => this.#chunkListeners.delete(listener);
  }

  onClose(listener: (cause?: unknown) => void): () => void {
    this.#closeListeners.add(listener);
    return () => this.#closeListeners.delete(listener);
  }

  onEvent(listener: OmpProcessListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Writes down, outside the wall, which chat a walled host is for: a server that finds it later goes by that. */
  serves(threadId: ThreadId): void {
    const file = this.#files?.walled?.file;
    if (file === undefined) return;
    void wallOf(file).then((wall) =>
      wall === null
        ? undefined
        : writeFileAtomic(file, JSON.stringify({ ...wall, chat: threadId })),
    );
  }

  async refused(): Promise<readonly string[]> {
    const file = this.#files?.walled?.file;
    if (file === undefined) return [];
    const text = await readFile(refusedBeside(file), "utf8").catch(() => "");
    return text.split("\n").filter((host) => host !== "");
  }

  socketsFolder(): string | null {
    return this.#files?.walled?.folder ?? null;
  }

  /** Lets go of the host without ending it: it keeps its chat until a server attaches again or it hands it back. */
  async release(): Promise<void> {
    if (this.#terminal) return;
    this.#terminal = true;
    this.#released = true;
    // What was written goes first (a `hand_back`, say), within a bound: a host that reads nothing more is let go of.
    if (this.#outgoing.length > 0 && this.#socket !== undefined) {
      const drained = new Promise<void>((resolve) => this.#drained.push(resolve));
      await Promise.race([drained, Bun.sleep(1_000)]);
    }
    this.#socket?.end();
    this.#setStatus("stopped");
    this.#notifyClose(undefined);
  }

  /**
   * Ends the host. One this server started: SIGTERM, then SIGKILL after the grace period, as for a piped host. One it
   * attached to: asked to hand its chat back, then signalled the same way when it has not gone within the grace period.
   */
  async stop(): Promise<void> {
    if (this.#terminal && !this.#released) return;
    this.#terminal = true;
    const child = this.#child;
    if (child === undefined && this.#adoptedPid !== undefined) {
      await this.#stopAdopted(this.#adoptedPid);
      await this.#removeFiles();
      this.#setStatus("stopped");
      this.#notifyClose(undefined);
      return;
    }
    this.#socket?.end();
    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already gone.
      }
      let handle: unknown;
      const escalate = new Promise<void>((resolve) => {
        handle = this.#timer.setTimeout(() => {
          try {
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
          } catch {
            // Already gone.
          }
          resolve();
        }, this.#options.terminationGraceMs ?? DEFAULT_TERMINATION_GRACE_MS);
      });
      try {
        await Promise.race([child.exited.then(() => undefined), escalate]);
        await child.exited;
      } finally {
        this.#timer.clearTimeout(handle);
      }
    }
    await this.#removeFiles();
    this.#setStatus("stopped");
    this.#notifyClose(undefined);
  }

  close(): Promise<void> {
    return this.stop();
  }

  /**
   * Asks the host to hand its chat back (`hand_back`): it answers, finishes a turn that runs, and ends, closing its link.
   * Its answer reaches nobody: the link's close is what tells that it went (`whenGone`).
   */
  handBack(): void {
    if (this.#socket === undefined) return;
    this.#outgoing.push(
      new TextEncoder().encode(
        `${JSON.stringify({ kind: "request", id: "hand-back", method: "hand_back", params: {} })}\n`,
      ),
    );
    this.#send();
  }

  /** Resolves true once the host's link closes, or false when it is still open after `ms`. */
  whenGone(ms: number): Promise<boolean> {
    if (this.#socket === undefined) return Promise.resolve(true);
    const gone = new Promise<boolean>((resolve) =>
      this.#disconnectWaiters.push(() => resolve(true)),
    );
    return Promise.race([gone, Bun.sleep(ms).then(() => false)]);
  }

  /** Asks an attached host to hand its chat back; signals its process when it has not gone in the grace period. */
  async #stopAdopted(pid: number): Promise<void> {
    const grace = this.#options.terminationGraceMs ?? DEFAULT_TERMINATION_GRACE_MS;
    this.handBack();
    await this.whenGone(grace);
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      if (!alive(pid)) return;
      try {
        process.kill(pid, signal);
      } catch {
        return;
      }
      for (let waited = 0; waited < grace && alive(pid); waited += 50) await Bun.sleep(50);
    }
  }

  #onDisconnected(): void {
    this.#socket = undefined;
    for (const resolve of this.#drained.splice(0)) resolve();
    for (const resolve of this.#disconnectWaiters.splice(0)) resolve();
    // A host this server attached to has no child to watch: its link closing on its own is its end.
    if (this.#child === undefined && !this.#terminal) {
      this.#terminal = true;
      void this.#toldEnded("omp stopped");
    }
  }

  /** Tells that the host ended by itself, and why as far as the system knows it. */
  async #toldEnded(reason: string): Promise<void> {
    this.#status = "exited";
    const files = this.#files;
    const memory = files !== undefined && (await endedForMemory(files));
    if (memory) stopScope(files);
    const failed = failure(
      "omp_exited",
      memory
        ? `omp used more memory than one chat is allowed${this.#memoryMax === undefined ? "" : ` (${this.#memoryMax} of the computer's)`}, so the system stopped it`
        : reason,
    );
    this.#emit({ status: "exited", error: failed.appError });
    this.#notifyClose(failed);
  }

  async #onChildExited(): Promise<void> {
    if (this.#terminal) return;
    this.#terminal = true;
    await this.stderrSettled();
    const child = this.#child;
    const reason =
      child?.signalCode !== null && child?.signalCode !== undefined
        ? `signal ${child.signalCode}`
        : `exit code ${child?.exitCode ?? "unknown"}`;
    await this.#toldEnded(`omp stopped (${reason})`);
    await this.#removeFiles();
  }

  async #removeFiles(): Promise<void> {
    if (this.#files !== undefined) await removeHostFiles(this.#files);
  }

  #setStatus(status: ProcessStatus): void {
    this.#status = status;
    this.#emit({ status });
  }

  #emit(partial: { status: ProcessStatus; error?: AppError }): void {
    const event: OmpProcessEvent = {
      status: partial.status,
      ...(this.#processId === undefined ? {} : { processId: this.#processId }),
      ...(partial.error === undefined ? {} : { error: partial.error }),
    };
    for (const listener of [...this.#listeners]) listener(event);
  }

  #notifyClose(cause: unknown): void {
    for (const listener of [...this.#closeListeners]) listener(cause);
  }
}

/** Whether a walled host names the chat it was started for, in the agent's folder: its hello is all it can say of itself. */
function saysItsOwn({ session }: ChatHostHello, wall: WallFile): boolean {
  return session.cwd === wall.folder && session.id === wall.chat;
}

/** Ends a walled host for good, with everything behind its wall. */
function endKeeper({ pid }: WallFile): void {
  if (pid === undefined) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Starts a chat host that outlives the server, reached over its socket. */
export function spawnDetachedOmpProcess(options: DetachedOmpProcessOptions): OmpProcess {
  return new DetachedOmpProcess(options);
}

/**
 * Whether a host an earlier server left running is restarted on this server's build once its chat settles (D2): it runs
 * another omp, or an older build of the app, which answers fewer of the methods this server's own host answers (its
 * check's evidence; with none, only omp's version is compared) or lacks one of its features (`CHAT_HOST_FEATURES`). A
 * newer host answering more is kept.
 */
export function restartsWhenSettled(
  hello: Pick<ChatHostHello, "ompVersion" | "methods" | "features">,
  own: {
    readonly ompVersion: string;
    readonly methods: ReadonlySet<string>;
    readonly features: ReadonlySet<string>;
  },
): boolean {
  if (hello.ompVersion !== own.ompVersion) return true;
  const answered = new Set<string>(hello.methods);
  if ([...own.methods].some((method) => !answered.has(method))) return true;
  const able = new Set<string>(hello.features ?? []);
  return [...own.features].some((feature) => !able.has(feature));
}

/** A host that said nothing as the server started is asked again this often, for so long. */
const SILENT_AGAIN_MS = 5_000;
const SILENT_FOR_MS = 10 * 60_000;

/**
 * Finds the hosts an earlier server left running in `hostsDir` (D2), as a server starts. A host on this server's
 * protocol is attached to and given to `adopt`, which serves its chat from then on. One on another protocol is asked to
 * hand its chat back (it finishes the turn it runs, then ends), and `handingBack` is told its chat. A socket nothing
 * listens on is removed with its log. One that says nothing is still loading its chat (22 s for a long one), stands still
 * for a moment, or another server holds it: it is asked again for a while in the background, until `closing`. Left alone,
 * its chat could not be opened ("open in another omp") for as long as that host ran.
 */
export async function adoptRunningHosts(options: {
  readonly hostsDir: string;
  /** The chat host protocol this server speaks (`CHAT_HOST_PROTOCOL_VERSION`). */
  readonly protocol: number;
  readonly adopt: (process: OmpProcess, hello: ChatHostHello) => void;
  readonly handingBack: (threadId: ThreadId) => void;
  /** A host attached to whose chat could not be taken over; it was stopped. */
  readonly onFailed?: (threadId: ThreadId, error: unknown) => void;
  /** The server stops: no silent host is asked any more. */
  readonly closing?: AbortSignal;
  /** How often a silent host is asked again (tests). */
  readonly againMs?: number;
}): Promise<{ readonly adopted: number; readonly handedBack: number; readonly silent: number }> {
  const none = { adopted: 0, handedBack: 0, silent: 0 };
  if (!hostsFolderIsPrivate(options.hostsDir)) return none;
  const hosts = await hostsIn(options.hostsDir);
  const take = async (files: HostFiles): Promise<"adopted" | "handedBack" | "silent" | "none"> => {
    const attached = await DetachedOmpProcess.attach({ files });
    if (attached === "absent") {
      await removeHostFiles(files);
      return "none";
    }
    if (attached === null) return "silent";
    const { process, hello } = attached;
    if (options.closing?.aborted === true) {
      await process.release();
      return "none";
    }
    if (hello.protocol !== options.protocol) {
      process.handBack();
      options.handingBack(process.threadId);
      await process.release();
      return "handedBack";
    }
    try {
      options.adopt(process, hello);
      return "adopted";
    } catch (error) {
      options.onFailed?.(process.threadId, error);
      return "none";
    }
  };
  const again = async (files: HostFiles): Promise<void> => {
    const until = Date.now() + SILENT_FOR_MS;
    do {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, options.againMs ?? SILENT_AGAIN_MS).unref();
      });
      if (options.closing?.aborted === true || (await take(files)) !== "silent") return;
    } while (Date.now() < until);
  };
  const found = await Promise.all(hosts.map(take));
  for (const [at, files] of hosts.entries()) if (found[at] === "silent") void again(files);
  const count = (what: (typeof found)[number]): number =>
    found.filter((each) => each === what).length;
  return {
    adopted: count("adopted"),
    handedBack: count("handedBack"),
    silent: count("silent"),
  };
}

/**
 * Asks each host in `hostsDir` that no server holds to hand its chat back now (`omp-app tui`, D2 section 3), rather
 * than after its wait; a turn that runs is finished first. A host a server holds is the app's, and stays. Waits up to
 * `waitMs` for the hosts asked to go; one still finishing a turn is let go of, and goes when its turn ends.
 */
export async function handBackHosts(options: {
  readonly hostsDir: string;
  readonly waitMs: number;
  /** Told how many hosts were asked, before the wait. */
  readonly onAsked?: (count: number) => void;
}): Promise<{ readonly handedBack: number; readonly finishing: number }> {
  if (!hostsFolderIsPrivate(options.hostsDir)) return { handedBack: 0, finishing: 0 };
  const asked: DetachedOmpProcess[] = [];
  for (const files of await hostsIn(options.hostsDir)) {
    const attached = await DetachedOmpProcess.attach({ files });
    if (attached === "absent" || attached === null) continue;
    attached.process.handBack();
    asked.push(attached.process);
  }
  if (asked.length === 0) return { handedBack: 0, finishing: 0 };
  options.onAsked?.(asked.length);
  const gone = await Promise.all(asked.map((process) => process.whenGone(options.waitMs)));
  await Promise.all(asked.map((process, index) => (gone[index] ? undefined : process.release())));
  const handedBack = gone.filter(Boolean).length;
  return { handedBack, finishing: asked.length - handedBack };
}
