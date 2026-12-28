import type { ProcessStatus, ThreadId } from "@omp-app/contracts";
import { AppFailure } from "@omp-app/contracts";
import type { ChatStart } from "../harness/harness";
import type { OmpProcess, ProcessTimer } from "./omp-process";

/**
 * Each omp process holds about 380 MB while idle. A chat nobody views stays up for a day (#2768), so coming back to it
 * finds omp ready; after that it is stopped, and coming back restarts omp and replays its history (a couple of seconds).
 */
const DEFAULT_IDLE_CLOSE_MS = 24 * 60 * 60 * 1000;

/**
 * A chat that never got a message holds omp for nothing, and a person passing through tabs or pages starts one each
 * time: left unwatched, it is stopped after this (when `OmpProcessRegistryOptions.isUnused` says it is one).
 */
const UNUSED_IDLE_CLOSE_MS = 30_000;

/** At most this many chats nobody views stay up: past it, the one left unviewed longest is stopped first. */
const DEFAULT_MAX_IDLE = 12;

/**
 * A server that took chats over holds that cap back for so long: nobody views any of them until the pages and apps that
 * had them open are linked again, on a bad line after minutes. Chats open in windows were stopped a second after an
 * update, and started again (2026-12-23).
 */
const VIEWERS_COME_BACK_MS = 10 * 60_000;

/** How long a wait for omp to stop lasts before it refuses. A stop takes at most about five seconds (SIGTERM, then SIGKILL). */
const STOP_LIMIT_MS = 10 * 1000;

/** What a wait for omp to stop is for; it names the refusal when omp does not stop in time. */
export type StopPurpose = "deleted" | "opened" | "renamed" | "stopped";

/** The refusal when omp did not stop in time: the chat stays as it is, since omp may still write its file. Retry later. */
function stopRefused(purpose: StopPurpose): AppFailure {
  return new AppFailure({
    code: "conflict",
    message: `The chat's program did not stop, so this chat was not ${purpose}. Try again in a moment.`,
    retryable: true,
  });
}

function defaultTimer(): ProcessTimer {
  return {
    setTimeout: (handler, delayMs) => globalThis.setTimeout(handler, delayMs),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as number | Timer),
  };
}

export interface OmpProcessRegistryOptions {
  /** How long an unwatched thread's process stays up before it is checked and stopped. Default a day. */
  readonly idleCloseMs?: number;
  /** How many unwatched threads keep their process before the one unwatched longest is stopped. Default 12. */
  readonly maxIdle?: number;
  /** Makes the process of a chat, by its harness's program in the server, a stand-in in tests. */
  readonly createProcess: (chat: ChatStart) => OmpProcess;
  /** Injectable for deterministic idle-close tests; defaults to the global timer. */
  readonly timer?: ProcessTimer;
  /**
   * Says whether a thread never got a message, so no session file exists for it and nothing is lost when its omp stops;
   * not a new chat kept ready, which is stopped by no rule of its own. An unwatched thread it names is stopped after
   * `UNUSED_IDLE_CLOSE_MS` (or `idleCloseMs`, when that is shorter), once omp says it is settled, instead of after
   * `idleCloseMs`. Asked each time the thread is left unwatched. Without it, every thread waits `idleCloseMs`.
   */
  readonly isUnused?: (threadId: ThreadId) => boolean;
}

/**
 * What the registry asks of whoever holds a thread's session (A0's runtime), and tells it. Set once
 * with `setIdleHooks`.
 */
export interface OmpProcessIdleHooks {
  /**
   * Asked when an unwatched thread has been quiet for `idleCloseMs`. False (omp is running a turn,
   * or has queued messages or background work that can wake it) keeps the process and asks again
   * after another period, so leaving a chat never kills work that is still going.
   */
  readonly isSettled: (threadId: ThreadId) => Promise<boolean>;
  /**
   * omp has stopped on purpose and has exited: forget the thread. Told when omp reports that it has stopped, whether the
   * registry started the stop or the thread's owner did (a failed open closes its session that way), and only once omp
   * has exited, so a stop that failed leaves the thread as it was, with its viewers. `refusedDelete` says that a delete's
   * wait for this stop ran past the limit and was refused: the views its connection still counts are the owner's to keep.
   */
  readonly stopped: (threadId: ThreadId, process: OmpProcess, refusedDelete: boolean) => void;
}

interface Entry {
  key: ThreadId;
  process: OmpProcess;
  readonly folder: string;
  /** Whose program runs it (`ChatStart.harness`). */
  readonly harness: string | undefined;
  unsubscribe: () => void;
  watchers: number;
  busy: boolean;
  /** When omp's `/pause` paused the thread (epoch ms), as its host reports it; null while it is not paused. */
  pausedAt: number | null;
  /** `!` commands running in this thread's omp, each holding it up (see `holdCommand`). */
  commands: number;
  idleTimer: unknown;
  /**
   * When the thread was last left with nobody viewing it, as a count; undefined while it is viewed, busy or running a
   * command. One taken over and not viewed since stands before those: below zero, by how long ago it was used (ms).
   */
  idleOrder: number | undefined;
}

/** A map that says each time an entry comes or goes: the threads the registry holds, for the running list (D1). */
class HeldMap<K, V> extends Map<K, V> {
  readonly #changed: () => void;

  constructor(changed: () => void) {
    super();
    this.#changed = changed;
  }

  override set(key: K, value: V): this {
    super.set(key, value);
    this.#changed();
    return this;
  }

  override delete(key: K): boolean {
    const deleted = super.delete(key);
    if (deleted) this.#changed();
    return deleted;
  }

  override clear(): void {
    const held = this.size > 0;
    super.clear();
    if (held) this.#changed();
  }
}

const hasEnded = ({ status }: OmpProcess): boolean =>
  status === "exited" || status === "error" || status === "stopped";

/**
 * One `OmpProcess` per open thread. A thread stays up while it has a watcher or is busy; an
 * unwatched thread's process is stopped after `idleCloseMs` (sooner for a chat that never got a message, see
 * `isUnused`), but only once omp reports it is
 * settled (see `OmpProcessIdleHooks`). A process that exits on its own (crash) stays registered, so
 * `respawn()` can bring the same logical thread back; a process this registry (or its caller)
 * intentionally `stop()`ped is forgotten, so the next `acquire()` for that thread spawns a fresh
 * one.
 */
export class OmpProcessRegistry {
  readonly #idleCloseMs: number;
  readonly #maxIdle: number;
  /** Counts each time a thread is left unwatched, so the threads unwatched longest are found first. */
  #idleCount = 0;
  /** Set once the server begins to stop (`beginShutdown`, `closeAll`): from then on the idle rule stops no thread (D2). */
  #shuttingDown = false;
  /** Runs while the cap waits for the viewers of the threads taken over (`VIEWERS_COME_BACK_MS`). */
  #viewersComeBack: unknown;
  readonly #createProcess: (chat: ChatStart) => OmpProcess;
  readonly #timer: ProcessTimer;
  readonly #isUnused: ((threadId: ThreadId) => boolean) | undefined;
  readonly #heldListeners = new Set<() => void>();
  /** Every way a thread comes or goes (acquire, adopt, a stop, a rekey, closeAll) tells the running list (D1). */
  readonly #entries = new HeldMap<ThreadId, Entry>(() => this.#notifyHeld());
  readonly #stopping = new Map<ThreadId, Promise<void>>();
  /** The process of each thread whose stop failed, until a stop of it succeeds: a wait for the thread tries it again. */
  readonly #stuck = new Map<ThreadId, OmpProcess>();
  /** The entry of each thread whose stop is under way, until the stop ends: a release during the stop still counts here. */
  readonly #closing = new Map<ThreadId, Entry>();
  /** The threads whose delete waited past the stop limit (and was refused) since its last wait; the stop tells its owner. */
  readonly #refusedDeletes = new Set<ThreadId>();
  #idleHooks: OmpProcessIdleHooks | undefined;
  readonly #busyListeners = new Set<(threadId: ThreadId, busy: boolean) => void>();
  readonly #pauseListeners = new Set<
    (threadId: ThreadId, folder: string, pausedAt: number | null) => void
  >();
  readonly #titleListeners = new Set<(threadId: ThreadId) => void>();

  constructor(options: OmpProcessRegistryOptions) {
    this.#idleCloseMs = options.idleCloseMs ?? DEFAULT_IDLE_CLOSE_MS;
    this.#isUnused = options.isUnused;
    this.#maxIdle = options.maxIdle ?? DEFAULT_MAX_IDLE;
    this.#createProcess = options.createProcess;
    this.#timer = options.timer ?? defaultTimer();
  }

  /** Called once by whoever owns the threads' sessions. */
  setIdleHooks(hooks: OmpProcessIdleHooks): void {
    this.#idleHooks = hooks;
  }

  /**
   * Resolves once omp for the thread has exited, so its session file is free. A thread opened again must wait: omp holds
   * a lease on the session file until it exits, and a second omp on the same file would be refused. Resolves at once when
   * no stop is under way. A stop under way is waited for, and a stop that failed is tried again. Either refuses (a
   * retryable conflict naming `purpose`) when omp does not stop within STOP_LIMIT_MS, so no caller waits for ever.
   */
  async whenGone(threadId: ThreadId, purpose: StopPurpose): Promise<void> {
    const stopping = this.#stopping.get(threadId) ?? this.#retryStuck(threadId);
    if (stopping === undefined) return;
    await this.#finishedWithin(stopping, purpose, threadId);
  }

  /**
   * Returns the thread's process, creating it if this is the first viewer. Does not call
   * `start()`: construct the `ChatHostClient` around the returned duplex first, then start it,
   * so no early output is missed.
   */
  acquire(chat: ChatStart): OmpProcess {
    const existing = this.#entries.get(chat.threadId);
    if (existing !== undefined) {
      if (existing.folder !== chat.folder) {
        throw new AppFailure({
          code: "conflict",
          message: `Thread ${chat.threadId} is already open in a different folder`,
          retryable: false,
        });
      }
      existing.watchers += 1;
      this.#cancelIdle(existing);
      existing.idleOrder = undefined;
      return existing.process;
    }
    const process = this.#createProcess(chat);
    const entry: Entry = {
      key: chat.threadId,
      process,
      folder: chat.folder,
      harness: chat.harness,
      watchers: 1,
      busy: false,
      pausedAt: null,
      commands: 0,
      idleTimer: undefined,
      idleOrder: undefined,
      unsubscribe: () => undefined,
    };
    entry.unsubscribe = this.#forgetWhenStopped(entry);
    this.#entries.set(chat.threadId, entry);
    return process;
  }

  /**
   * Registers the process of a chat that was already running when this server started (D2: a host an earlier server
   * left running), under the chat's own id. Nobody watches it yet, so the idle rule applies (its chat's runtime
   * says whether the chat has settled) until a browser opens the chat, whose `acquire` then finds it here; the cap on
   * unwatched threads leaves the browsers time for that first. `unusedMs` is how long ago the chat was used.
   */
  adopt(
    { threadId, folder, harness }: Pick<ChatStart, "threadId" | "folder" | "harness">,
    process: OmpProcess,
    unusedMs = 0,
  ): void {
    if (this.#entries.has(threadId)) {
      throw new AppFailure({
        code: "conflict",
        message: `Thread ${threadId} already has a process`,
        retryable: false,
      });
    }
    const entry: Entry = {
      key: threadId,
      process,
      folder,
      harness,
      watchers: 0,
      busy: false,
      pausedAt: null,
      commands: 0,
      idleTimer: undefined,
      idleOrder: -unusedMs,
      unsubscribe: () => undefined,
    };
    entry.unsubscribe = this.#forgetWhenStopped(entry);
    this.#entries.set(threadId, entry);
    this.#viewersComeBack ??= this.#timer.setTimeout(() => {
      this.#viewersComeBack = undefined;
      this.#trimIdle();
    }, VIEWERS_COME_BACK_MS);
    this.#scheduleIdleIfNeeded(entry);
  }

  /**
   * Replaces the process of a thread whose omp stopped on its own with a new one, which goes on with the chat's file
   * (`ChatStart.goesOn`). The thread keeps its viewers and its idle state. A turn the dead process was running ends with
   * it; the dead process is stopped without the registry forgetting the thread.
   */
  async respawn(chat: ChatStart): Promise<OmpProcess> {
    const entry = this.#entries.get(chat.threadId);
    if (entry === undefined) {
      throw new AppFailure({
        code: "not_found",
        message: `No process is registered for thread ${chat.threadId}`,
        retryable: false,
      });
    }
    const dead = entry.process;
    entry.unsubscribe();
    // The old process's end is no longer heard from here, so a turn it was still running ends now, and so does its pause:
    // omp's pause gate lives in its process.
    this.#endTurn(entry);
    this.#endPause(entry);
    const process = this.#createProcess(chat);
    entry.process = process;
    entry.unsubscribe = this.#forgetWhenStopped(entry);
    await dead.stop().catch((error: unknown) => {
      console.error("[omp-app] could not stop a chat's process that had already exited", error);
    });
    return process;
  }

  /** A process that is stopped on purpose is forgotten: the next `acquire()` for the thread starts a new one. */
  #forgetWhenStopped(entry: Entry): () => void {
    return entry.process.onEvent((event) => {
      // A process that exits, fails or is stopped ends the turn it was running: omp sends no more of it.
      if (event.status === "exited" || event.status === "error" || event.status === "stopped") {
        this.#endTurn(entry);
        this.#endPause(entry);
      }
      if (event.status !== "stopped") return;
      if (this.#entries.get(entry.key) !== entry) return;
      this.#entries.delete(entry.key);
      entry.unsubscribe();
      this.#idleHooks?.stopped(entry.key, entry.process, false);
    });
  }

  /**
   * One fewer viewer of the thread; schedules idle-close once watchers reach 0 and it is not busy. A viewer that lets go
   * while the thread's stop is under way counts against the entry that stop holds, so a stop that then fails restores the
   * live count, not the count the stop started with.
   */
  release(threadId: ThreadId): void {
    const entry = this.#entries.get(threadId) ?? this.#closing.get(threadId);
    if (entry === undefined) return;
    entry.watchers = Math.max(0, entry.watchers - 1);
    if (this.#entries.get(threadId) === entry) this.#scheduleIdleIfNeeded(entry);
  }

  /**
   * Stops a thread's process now if nobody but `ownWatchers` watches it, it is not busy, and omp reports it settled: a
   * host started only for one job (a rename of a chat nobody has open) stops as soon as the job is done, not after the
   * idle wait. A delete passes the watchers of the connection asking: they stay counted while the stop runs, so a refusal
   * before omp exits leaves them as they were; omp's exit takes them with it. A watched or busy process is left alone,
   * and the idle timer still applies to it. Resolves once omp for the thread has exited, so a caller that reads or removes
   * the session file next does not race that exit; refuses as `whenGone` does when omp does not stop in time.
   */
  async stopIfUnwatched(threadId: ThreadId, purpose: StopPurpose, ownWatchers = 0): Promise<void> {
    if (purpose === "deleted") this.#refusedDeletes.delete(threadId);
    const entry = this.#entries.get(threadId);
    if (entry !== undefined && entry.watchers <= ownWatchers && !entry.busy) {
      this.#cancelIdle(entry);
      const closed = await this.#closeIfIdle(entry, ownWatchers);
      // A stop this call started is waited for alone: when it fails, this call refuses and does not try it again.
      if (closed !== undefined) return this.#finishedWithin(closed.stopping, purpose, threadId);
    }
    return this.whenGone(threadId, purpose);
  }

  /** Waits for a stop to finish, for at most STOP_LIMIT_MS. A stop that fails, or runs past the limit, refuses. */
  async #finishedWithin(
    stopping: Promise<void>,
    purpose: StopPurpose,
    threadId: ThreadId,
  ): Promise<void> {
    let timeout: unknown;
    const limit = new Promise<never>((_resolve, reject) => {
      timeout = this.#timer.setTimeout(() => {
        // A delete that outlasts the limit is refused and its stop goes on: the stop tells the owner (see `stopped`).
        if (purpose === "deleted") this.#refusedDeletes.add(threadId);
        reject(stopRefused(purpose));
      }, STOP_LIMIT_MS);
    });
    try {
      await Promise.race([stopping.catch(() => Promise.reject(stopRefused(purpose))), limit]);
    } finally {
      this.#timer.clearTimeout(timeout);
    }
  }

  /**
   * A busy thread is never idle-closed, even with zero watchers: it is in a turn (omp's `agent_start` until the
   * session settles). Listeners hear each change of the mark. A process that has ended has no turn, though its last words
   * can be heard after its end: kept as busy, it could not be let go, and its chat never opened again.
   */
  setBusy(threadId: ThreadId, busy: boolean): void {
    const entry = this.#entries.get(threadId);
    if (entry === undefined || (busy && hasEnded(entry.process))) return;
    const changed = entry.busy !== busy;
    entry.busy = busy;
    this.#scheduleIdleIfNeeded(entry);
    if (changed) this.#notifyBusy(threadId, busy);
  }

  /**
   * Keeps the thread's omp up while a `!` command runs in it, watched or not. The returned release lets an idle close wait
   * again. It is a hold of its own, not the busy mark: the busy mark is a turn's, and it drives the sidebar's running state
   * and the composer's choices, which a command does not share. A thread with no process has nothing to keep up.
   */
  holdCommand(threadId: ThreadId): () => void {
    const entry = this.#entries.get(threadId);
    if (entry === undefined) return () => undefined;
    entry.commands += 1;
    this.#scheduleIdleIfNeeded(entry);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.commands -= 1;
      if (this.#entries.get(entry.key) === entry) this.#scheduleIdleIfNeeded(entry);
    };
  }

  /** Whether the thread is busy; `undefined` when the registry holds no process for it. */
  busyOf(threadId: ThreadId): boolean | undefined {
    return this.#entries.get(threadId)?.busy;
  }

  /** The hosts a thread's programs asked for and may not reach (an agent's chat). */
  async refusedOf(threadId: ThreadId): Promise<readonly string[]> {
    return (await this.#entries.get(threadId)?.process.refused?.()) ?? [];
  }

  /** The folder for sockets a thread's omp has to itself (an agent's chat); null: none. */
  socketsOf(threadId: ThreadId): string | null {
    return this.#entries.get(threadId)?.process.socketsFolder?.() ?? null;
  }

  /** The folder registered for a thread, including a first turn before omp writes its session file. */
  folderOf(threadId: ThreadId): string | undefined {
    return this.#entries.get(threadId)?.folder;
  }

  /** Whose program runs a thread (`ChatStart.harness`). */
  harnessOf(threadId: ThreadId): string | undefined {
    return this.#entries.get(threadId)?.harness;
  }

  /** The threads whose turn runs now in a folder, and whose program each has, in the order their processes were started. */
  busyIn(
    folder: string,
  ): readonly { readonly id: ThreadId; readonly harness: string | undefined }[] {
    return [...this.#entries.values()]
      .filter((entry) => entry.busy && entry.folder === folder)
      .map(({ key, harness }) => ({ id: key, harness }));
  }

  /** Calls `listener` each time a thread's busy mark changes; the returned function stops it. */
  onBusyChange(listener: (threadId: ThreadId, busy: boolean) => void): () => void {
    this.#busyListeners.add(listener);
    return () => {
      this.#busyListeners.delete(listener);
    };
  }

  /**
   * Records whether the thread's omp is paused (omp's `/pause`; `pausedAt` in epoch ms) or not (`null`), as its host
   * reports it. The mark goes with the process: an exit, a stop or a respawn clears it. Listeners hear each change.
   */
  setPaused(threadId: ThreadId, pausedAt: number | null): void {
    const entry = this.#entries.get(threadId);
    if (entry === undefined || entry.pausedAt === pausedAt) return;
    if (pausedAt !== null && hasEnded(entry.process)) return;
    entry.pausedAt = pausedAt;
    this.#notifyPause(threadId, entry.folder, pausedAt);
  }

  /** The paused threads in a folder, each with when it was paused. */
  pausedIn(folder: string): readonly { readonly id: ThreadId; readonly pausedAt: number }[] {
    const paused: { id: ThreadId; pausedAt: number }[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.folder === folder && entry.pausedAt !== null) {
        paused.push({ id: entry.key, pausedAt: entry.pausedAt });
      }
    }
    return paused;
  }

  /** When the thread's omp was paused (epoch ms), `null` while it runs; `undefined` when no process is held for it. */
  pausedOf(threadId: ThreadId): number | null | undefined {
    return this.#entries.get(threadId)?.pausedAt;
  }

  /** Calls `listener` each time a thread's pause changes, with the thread's folder; the returned function stops it. */
  onPauseChange(
    listener: (threadId: ThreadId, folder: string, pausedAt: number | null) => void,
  ): () => void {
    this.#pauseListeners.add(listener);
    return () => {
      this.#pauseListeners.delete(listener);
    };
  }

  /**
   * The thread's omp named it, or named it again (its first message, a replan's refresh, an old chat named, a rename;
   * #2798): the title the chat list shows is out of date. Listeners hear it while a process is held for the thread.
   */
  noteTitleChanged(threadId: ThreadId): void {
    if (!this.#entries.has(threadId)) return;
    for (const listener of this.#titleListeners) {
      try {
        listener(threadId);
      } catch {
        // A title observer must not break the chat's events or other observers.
      }
    }
  }

  /** Calls `listener` each time a thread's omp names it; the returned function stops it. */
  onTitleChange(listener: (threadId: ThreadId) => void): () => void {
    this.#titleListeners.add(listener);
    return () => {
      this.#titleListeners.delete(listener);
    };
  }

  /**
   * Clears the busy mark of a process that exited or failed: its turn is lost with it. No idle close is scheduled,
   * so a crashed process stays registered for `respawn()`.
   */
  #endTurn(entry: Entry): void {
    if (!entry.busy || this.#entries.get(entry.key) !== entry) return;
    entry.busy = false;
    this.#notifyBusy(entry.key, false);
  }

  /** Clears the pause of a thread whose process is gone or replaced: omp's pause gate lives in its process. */
  #endPause(entry: Entry): void {
    if (entry.pausedAt === null) return;
    entry.pausedAt = null;
    this.#notifyPause(entry.key, entry.folder, null);
  }

  #notifyPause(threadId: ThreadId, folder: string, pausedAt: number | null): void {
    for (const listener of this.#pauseListeners) {
      try {
        listener(threadId, folder, pausedAt);
      } catch {
        // A pause observer must not break process lifecycle updates or other observers.
      }
    }
  }

  #notifyBusy(threadId: ThreadId, busy: boolean): void {
    for (const listener of this.#busyListeners) {
      try {
        listener(threadId, busy);
      } catch {
        // A busy-state observer must not break process lifecycle updates or other observers.
      }
    }
  }
  get(threadId: ThreadId): OmpProcess | undefined {
    return this.#entries.get(threadId)?.process;
  }

  has(threadId: ThreadId): boolean {
    return this.#entries.has(threadId);
  }

  /** Whether omp for the thread is being stopped now, or its stop failed and is tried again: such a process serves nothing. */
  isStopping(threadId: ThreadId): boolean {
    return this.#stopping.has(threadId) || this.#stuck.has(threadId);
  }

  /** Whether a viewer holds the thread open. A process the registry keeps for omp's idle time alone is not watched. */
  watched(threadId: ThreadId): boolean {
    return this.watcherCount(threadId) > 0;
  }

  /** How many viewers hold the thread open, across every connection. `watched` is this count above zero. */
  watcherCount(threadId: ThreadId): number {
    return this.#entries.get(threadId)?.watchers ?? 0;
  }

  /** The processes held right now: what the debug log's periodic sample reports. */
  list(): readonly {
    readonly threadId: ThreadId;
    readonly pid: number | undefined;
    readonly status: ProcessStatus;
  }[] {
    return [...this.#entries.values()].map((entry) => ({
      threadId: entry.key,
      pid: entry.process.pid,
      status: entry.process.status,
    }));
  }

  /** The threads whose process is held now, in every folder, with what each does: the running list (D1). */
  held(): readonly {
    readonly threadId: ThreadId;
    readonly folder: string;
    readonly busy: boolean;
    readonly pausedAt: number | null;
  }[] {
    return [...this.#entries.values()].map((entry) => ({
      threadId: entry.key,
      folder: entry.folder,
      busy: entry.busy,
      pausedAt: entry.pausedAt,
    }));
  }

  /** Calls `listener` each time a thread's process is held or let go; the returned function stops it. */
  onHeldChange(listener: () => void): () => void {
    this.#heldListeners.add(listener);
    return () => {
      this.#heldListeners.delete(listener);
    };
  }

  #notifyHeld(): void {
    for (const listener of this.#heldListeners) {
      try {
        listener();
      } catch {
        // A running-list observer must not break process lifecycle updates or other observers.
      }
    }
  }
  /** Move a just-started process from a provisional key to omp's authoritative session id. */
  rekey(from: ThreadId, to: ThreadId): OmpProcess {
    const entry = this.#entries.get(from);
    if (entry === undefined) {
      throw new AppFailure({
        code: "not_found",
        message: `No process is registered for thread ${from}`,
        retryable: false,
      });
    }
    if (from === to) return entry.process;
    if (this.#entries.has(to)) {
      throw new AppFailure({
        code: "conflict",
        message: `A process is already registered for thread ${to}`,
        retryable: false,
      });
    }
    // Its turn goes on under the new id: the lists marked the old one as working until they were read again. Told while
    // the old id is known here, as whoever hears it asks for its folder.
    const { busy } = entry;
    this.#endTurn(entry);
    this.#entries.delete(from);
    entry.key = to;
    this.#entries.set(to, entry);
    entry.process.serves?.(to);
    if (busy) {
      entry.busy = true;
      this.#notifyBusy(to, true);
    }
    // A paused chat's mark moves with it to omp's own id.
    if (entry.pausedAt !== null) {
      this.#notifyPause(from, entry.folder, null);
      this.#notifyPause(to, entry.folder, entry.pausedAt);
    }
    return entry.process;
  }

  /**
   * Stops a thread's process on request (D1's Stop) when nobody but `ownWatchers` watches it and no command (a rename)
   * holds it. A turn does not refuse it: the turn ends with the process, as a respawn ends one, and so does omp's pause.
   * Unlike the idle stop it does not wait for omp to settle: queued messages and background work end with it. Resolves
   * once omp has exited, at once for a thread with no process here; refuses (a retryable conflict) a thread another viewer
   * or a command holds, and as `whenGone` does when omp does not stop in time. A failed stop gives the thread back to the
   * watchers it has then.
   */
  async stop(threadId: ThreadId, ownWatchers = 0): Promise<void> {
    const entry = this.#entries.get(threadId);
    if (entry === undefined) return this.whenGone(threadId, "stopped");
    if (entry.watchers > ownWatchers || entry.commands > 0) {
      throw new AppFailure({
        code: "conflict",
        message: "This chat is busy, so it was not stopped. Try again in a moment.",
        retryable: true,
      });
    }
    this.#cancelIdle(entry);
    // Its end is no longer heard from here: the turn it may still run ends now, and its pause, which lives in omp.
    this.#endTurn(entry);
    this.#endPause(entry);
    this.#entries.delete(threadId);
    entry.unsubscribe();
    this.#closing.set(threadId, entry);
    await this.#finishedWithin(
      this.#startStop(threadId, entry.process, entry),
      "stopped",
      threadId,
    );
  }

  /**
   * For server shutdown, before its connections close: from now on neither the idle wait nor the cap on unwatched threads
   * stops a thread, so `closeAll` lets every host go to the next server (D2). The views a stopping server lets go (its
   * pages', its ready new chats') would otherwise push threads past the cap in its last moment, and the trim would end the
   * hosts unwatched longest instead of handing them over. A stop asked for by name (a delete's) still runs.
   */
  beginShutdown(): void {
    this.#shuttingDown = true;
    this.#timer.clearTimeout(this.#viewersComeBack);
    for (const entry of this.#entries.values()) this.#cancelIdle(entry);
  }

  /**
   * For server shutdown: stops every registered process, but lets a host that outlives the server (D2) go without
   * ending it, so its chat keeps running.
   */
  async closeAll(): Promise<void> {
    this.beginShutdown();
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    await Promise.all(
      entries.map((entry) => {
        entry.unsubscribe();
        return entry.process.release?.() ?? entry.process.stop();
      }),
    );
  }

  #cancelIdle(entry: Entry): void {
    if (entry.idleTimer !== undefined) {
      this.#timer.clearTimeout(entry.idleTimer);
      entry.idleTimer = undefined;
    }
  }

  #scheduleIdleIfNeeded(entry: Entry, trim = true): void {
    this.#cancelIdle(entry);
    if (this.#shuttingDown) return;
    if (entry.watchers > 0 || entry.busy || entry.commands > 0) {
      entry.idleOrder = undefined;
      return;
    }
    entry.idleOrder ??= ++this.#idleCount;
    const delay = this.#idleDelayOf(entry);
    entry.idleTimer = this.#timer.setTimeout(() => {
      entry.idleTimer = undefined;
      // Left as a chat that never got a message, it waited the short time; if something of the person's reached the
      // server meanwhile (a draft saved after the page left), it is no longer one and waits as the others do.
      if (delay < this.#idleCloseMs && this.#isUnused?.(entry.key) !== true) {
        if (this.#entries.get(entry.key) === entry) this.#scheduleIdleIfNeeded(entry, false);
        return;
      }
      void this.#closeIfIdle(entry, 0, "idle");
    }, delay);
    if (trim) this.#trimIdle();
  }

  /** How long the entry waits unwatched: a chat that never got a message waits less than one with history. */
  #idleDelayOf(entry: Entry): number {
    return this.#isUnused?.(entry.key) === true
      ? Math.min(UNUSED_IDLE_CLOSE_MS, this.#idleCloseMs)
      : this.#idleCloseMs;
  }

  /**
   * Past `maxIdle` unwatched threads, some are checked now instead of after the idle wait, each stopped once omp says it
   * is settled: first the ones that never got a message (`isUnused`: a person passing through tabs starts many, and
   * stopping one loses nothing), then the ones with history, unwatched longest first within each. One that is not
   * settled keeps its timer and is not asked again by this trim. None while the viewers of the threads taken over may
   * still come back.
   */
  #trimIdle(): void {
    if (this.#viewersComeBack !== undefined) return;
    const idle = [...this.#entries.values()].filter(
      (entry) => entry.idleOrder !== undefined && entry.idleTimer !== undefined,
    );
    const excess = idle.length - this.#maxIdle;
    if (excess <= 0) return;
    const evictable = idle
      .map((entry) => ({ entry, unused: this.#isUnused?.(entry.key) === true }))
      .sort(
        (a, b) =>
          Number(b.unused) - Number(a.unused) ||
          (a.entry.idleOrder ?? 0) - (b.entry.idleOrder ?? 0),
      );
    for (const { entry } of evictable.slice(0, excess)) {
      this.#cancelIdle(entry);
      void this.#closeIfIdle(entry, 0, "trim");
    }
  }

  #stillUnwatched(entry: Entry, ownWatchers = 0): boolean {
    return (
      this.#entries.get(entry.key) === entry &&
      entry.watchers <= ownWatchers &&
      !entry.busy &&
      entry.commands === 0
    );
  }

  /**
   * Stops the thread's process if nobody but `ownWatchers` watches it and omp says it has settled. `by` is who asks: the
   * idle wait or the cap's trim (the idle rule, which stops nothing once the server is stopping, also when shutdown began
   * while omp was being asked), or a stop asked for by name (`stopIfUnwatched`).
   */
  async #closeIfIdle(
    entry: Entry,
    ownWatchers = 0,
    by: "idle" | "trim" | "request" = "request",
  ): Promise<{ readonly stopping: Promise<void> } | undefined> {
    const held = () => by !== "request" && this.#shuttingDown;
    if (!this.#stillUnwatched(entry, ownWatchers) || held()) return undefined;
    if (this.#idleHooks !== undefined) {
      let settled: boolean;
      try {
        settled = await this.#idleHooks.isSettled(entry.key);
      } catch {
        // omp that has exited holds nothing; omp that is only slow to answer is left running.
        settled = hasEnded(entry.process);
      }
      if (!this.#stillUnwatched(entry, ownWatchers) || held()) return undefined;
      if (!settled) {
        this.#scheduleIdleIfNeeded(entry, by !== "trim");
        return undefined;
      }
    }
    const threadId = entry.key;
    // The stop takes omp's pause gate with the process.
    this.#endPause(entry);
    this.#entries.delete(threadId);
    entry.unsubscribe();
    this.#closing.set(threadId, entry);
    return { stopping: this.#startStop(threadId, entry.process, entry) };
  }

  /**
   * Starts a stop of a thread's process and records it while it is under way. The stopped hook is told once omp has
   * exited, after the stop's own records are cleared. A stop that fails leaves the process recorded as stuck, so the next
   * wait for the thread tries its stop again (see `whenGone`). When the caller still watches the thread (`restore`), the
   * thread is registered again instead, with its process and the watchers it has now, so the chat stays open for them.
   */
  #startStop(threadId: ThreadId, process: OmpProcess, restore?: Entry): Promise<void> {
    const stopping: Promise<void> = process.stop().then(
      () => {
        if (this.#stopping.get(threadId) === stopping) this.#stopping.delete(threadId);
        if (this.#stuck.get(threadId) === process) this.#stuck.delete(threadId);
        if (restore !== undefined && this.#closing.get(threadId) === restore) {
          this.#closing.delete(threadId);
        }
        const refusedDelete = this.#refusedDeletes.delete(threadId);
        this.#idleHooks?.stopped(threadId, process, refusedDelete);
      },
      (error: unknown) => {
        console.error("[omp-app] could not stop a chat's process", error);
        if (this.#stopping.get(threadId) === stopping) this.#stopping.delete(threadId);
        if (restore !== undefined && this.#closing.get(threadId) === restore) {
          this.#closing.delete(threadId);
        }
        if (restore !== undefined && restore.watchers > 0 && !this.#entries.has(threadId)) {
          this.#entries.set(threadId, restore);
          restore.unsubscribe = this.#forgetWhenStopped(restore);
        } else {
          this.#stuck.set(threadId, process);
        }
        throw error;
      },
    );
    // A failed stop is not an unhandled rejection: whoever waits for it hears of the failure through `#finishedWithin`.
    stopping.catch(() => undefined);
    this.#stopping.set(threadId, stopping);
    return stopping;
  }

  /** Starts another stop of a process whose stop failed; undefined when the thread has none stuck. */
  #retryStuck(threadId: ThreadId): Promise<void> | undefined {
    const process = this.#stuck.get(threadId);
    return process === undefined ? undefined : this.#startStop(threadId, process);
  }
}
