import {
  type AddTaskArgs,
  AppFailure,
  firstLetters,
  type MoveTaskArgs,
  QueuedTask,
  type StreamKey,
  splitAppNotice,
  streamKey,
  TASK_TEXT_MAX,
  TASKS_KEPT,
  type TaskId,
  type TaskListArgs,
  type TaskRef,
  TasksPort,
  type TaskTarget,
  type ThreadId,
  type UpdateTaskArgs,
  withChatsNamed,
} from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import type { Logger } from "../../logging/logger";
import { readKept, writeKept } from "../../modules/A1/fs";
import type { ProcessTimer } from "../../process/omp-process";
import type { PortRegistration } from "../../registry/ports";
import { WAKE_UP_NOTICE_SOURCE } from "../../wake-ups/words";

/** How often waiting tasks are looked at again, for chats that became free without a turn ending (a hold released). */
export const TASKS_TICK_MS = 30_000;
/** A task waiting for a reset goes this long after it, once the provider counts the new window. */
export const TASK_RESET_GRACE_MS = 60_000;
/** After a task is sent, its chat gets no other until its turn ends, or this long at most (a turn that never said). */
export const TASK_TURN_MS = 15 * 60_000;
/** A chat that could not be opened is tried again at the next look, then after twice as long each time, up to this. */
const TASK_SHUT_MOST_MS = 15 * 60_000;
/** A task whose chat could not be opened for this long has failed. A wake-up waits on, and the person reads why. */
export const TASK_SHUT_FAILS_MS = 60 * 60_000;

/** The global timer, which does not keep the server running by itself. */
const GLOBAL_TIMER: ProcessTimer = {
  setTimeout: (handler, delayMs) => {
    const handle = globalThis.setTimeout(handler, delayMs);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => globalThis.clearTimeout(handle as number | Timer),
};

/**
 * What sending a task's message found (#14): sent, the chat not free yet (`shut`: it could not be opened, or its omp did not
 * start, which may pass; `newer`: only a newer version of the app can run it, `NewerChat`), or gone with the reason.
 */
export type TaskDelivery =
  | { readonly outcome: "sent"; readonly threadId: ThreadId }
  | { readonly outcome: "busy" | "paused" | "held" }
  | { readonly outcome: "shut" | "newer" | "gone"; readonly problem: string };

export interface TaskQueueDeps {
  readonly now: () => number;
  /** The global timer unless given (tests move theirs by hand). */
  readonly timer?: ProcessTimer;
  readonly load: () => Promise<readonly QueuedTask[]>;
  readonly save: (tasks: readonly QueuedTask[]) => Promise<void>;
  /**
   * Sends the message, into the chat (opened again from its file if need be) or a new chat of the folder. With `steer`,
   * also into a running turn, as the person's message while the chat works. `sendId`: the same for the same message each
   * time it is sent, also by the next server. `since`: a notice's age (epoch ms); with its words said in the chat since,
   * that is this one.
   */
  readonly deliver: (
    target: TaskTarget,
    text: string,
    steer: boolean,
    images: readonly ChatHostImage[],
    sendId: string,
    since: number | undefined,
  ) => Promise<TaskDelivery>;
  /** When the 5-hour window of the chat's provider next resets (epoch ms), from the last reading; null: not known. */
  readonly resetOf: (threadId: ThreadId) => Promise<number | null>;
  /** Hears each change of the list. */
  readonly changed: () => void;
  readonly newId?: () => string;
  readonly logger?: Logger;
}

/** What goes with a notice while this server runs: its images (its words name their files too), and who hears it failed. */
export interface NoticeExtras {
  /** The same for the same notice when a next server may tell it again: the chat takes it once. Else one is made. */
  readonly id?: string;
  readonly images?: readonly ChatHostImage[];
  readonly onFailed?: (problem: string) => void;
}

/** How many of the tasks removed last can be put back. */
const REMOVED_KEPT = 20;

/** A task as the queue keeps it: a thread's notice may be longer than what a page may queue. */
const KeptTask = QueuedTask.extend({ text: z.string().min(1) });

/** One chat's tasks go one at a time: new chats are each their own. */
const lineOf = (task: QueuedTask): string =>
  task.target.kind === "chat" ? `chat:${task.target.threadId}` : `new:${task.id}`;

/** What is looked at together, one after the other: a chat's tasks, and all new chats (each starts an omp). */
const groupOf = (task: QueuedTask): string => (task.target.kind === "chat" ? lineOf(task) : "new");

/**
 * The queue of messages for chats (#14): kept on disk, sent in the queue's order as each comes due and its chat is free
 * (no turn running, not paused, not held by a usage rule), one per chat at a time: a chat's next task waits until the
 * turn the last one started has ended. Looked at again when a task changes, when a chat's turn ends, at each task's
 * time and reset, and every `TASKS_TICK_MS` while any waits.
 */
export class TaskQueue {
  readonly #deps: TaskQueueDeps;
  #tasks: QueuedTask[] = [];
  /** Chats sent a task whose turn has not ended yet, and when it was sent. */
  readonly #inFlight = new Map<string, number>();
  /** Chats that could not be opened: how often in a row, and when to try again. */
  readonly #shut = new Map<string, { readonly tries: number; readonly next: number }>();
  /** Chats that only a newer version of the app can run, and the words for it: this server does not try them again. */
  readonly #newer = new Map<string, string>();
  /** Tasks whose chat could not be opened, and since when. */
  readonly #shutSince = new Map<TaskId, number>();
  readonly #extras = new Map<TaskId, NoticeExtras>();
  /** The tasks removed last, the newest first, each with the waiting one it stood before. */
  #removed: readonly {
    readonly task: QueuedTask;
    readonly extras: NoticeExtras | undefined;
    readonly before: TaskId | undefined;
  }[] = [];
  /** The tasks on their way into a chat: opening one takes seconds. */
  readonly #going = new Map<TaskId, Promise<unknown>>();
  readonly #clock: ProcessTimer;
  #timer: unknown = null;
  /** The groups being looked at now, and those to look at once more when that is done. */
  readonly #pumping = new Set<string>();
  readonly #again = new Set<string>();
  #saving: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: TaskQueueDeps) {
    this.#deps = deps;
    this.#clock = deps.timer ?? GLOBAL_TIMER;
  }

  /** Takes up the tasks kept before the server started, and looks at the waiting ones. */
  async restore(): Promise<void> {
    this.#tasks = [
      ...(await this.#deps.load().catch((failure: unknown) => {
        this.#deps.logger?.warn("tasks.load_failed", { error: String(failure) });
        return [];
      })),
    ];
    this.#pump();
  }

  /** The waiting tasks in the queue's order, then the done ones, newest first; as much as a page's list may hold. */
  list(): readonly QueuedTask[] {
    const done = this.#tasks
      .filter((task) => task.state !== "waiting")
      .sort((a, b) => (b.sentAt ?? b.createdAt) - (a.sentAt ?? a.createdAt));
    return [...this.#waiting(), ...done].slice(0, TASKS_KEPT).map((task) => ({
      ...task,
      text: firstLetters(task.text, TASK_TEXT_MAX),
      problem: this.#newer.get(lineOf(task)) ?? task.problem,
    }));
  }

  async add(args: AddTaskArgs, extras?: NoticeExtras): Promise<TaskRef> {
    let after: number | null = null;
    if (args.when.kind === "reset") {
      if (args.target.kind !== "chat") {
        throw refused("A new chat has no usage window yet. Send the task now or at a set time.");
      }
      after = await this.#deps.resetOf(args.target.threadId);
      if (after === null) {
        throw refused(
          "There is no usage data for this chat's provider yet. Send the task when the chat is idle or at a set time.",
        );
      }
    }
    const task = KeptTask.parse({
      id: extras?.id ?? this.#deps.newId?.() ?? crypto.randomUUID(),
      text: args.text,
      target: args.target,
      label: args.label ?? null,
      when: args.when,
      after,
      state: "waiting",
      createdAt: this.#deps.now(),
      sentAt: null,
      sentTo: null,
      problem: null,
    });
    // Told again, it takes the place of the one before, which failed or was sent.
    this.#tasks = [...this.#tasks.filter((each) => each.id !== task.id), task];
    if (extras !== undefined) this.#extras.set(task.id, extras);
    this.#trim();
    this.#changed();
    this.#pump();
    // Kept once it is on disk: a server that stops now finds it at its start.
    await this.#saving;
    return { id: task.id };
  }

  async update(args: UpdateTaskArgs): Promise<void> {
    // One on its way may be sent, as it was before: a change taken now would be written over, or make it wait again.
    await this.#going.get(args.id);
    let task = this.#waitingTask(args.id);
    let after = task.after;
    if (args.when !== undefined && args.when.kind === "reset" && task.when.kind !== "reset") {
      if (task.target.kind !== "chat") {
        throw refused("A new chat has no usage window yet. Send the task now or at a set time.");
      }
      after = await this.#deps.resetOf(task.target.threadId);
      if (after === null) throw refused("There is no usage data for this chat's provider yet.");
      await this.#going.get(args.id);
      task = this.#waitingTask(args.id);
    }
    this.#replace({
      ...task,
      ...(args.text === undefined ? {} : { text: args.text }),
      ...(args.when === undefined ? {} : { when: args.when }),
      after: args.when === undefined || args.when.kind === "reset" ? after : null,
    });
    this.#changed();
    this.#pump();
  }

  remove({ id }: TaskRef): void {
    const at = this.#tasks.findIndex((each) => each.id === id);
    const task = this.#tasks[at];
    if (task === undefined) return;
    const before = this.#tasks.slice(at + 1).find((each) => each.state === "waiting")?.id;
    this.#removed = [{ task, extras: this.#extras.get(id), before }, ...this.#removed].slice(
      0,
      REMOVED_KEPT,
    );
    this.#tasks = this.#tasks.filter((each) => each !== task);
    this.#shutSince.delete(id);
    this.#extras.delete(id);
    this.#changed();
  }

  /** Puts back a task that `remove` took off the list. One that went out meanwhile comes back as sent. */
  putBack({ id }: TaskRef): void {
    if (this.#tasks.some((task) => task.id === id)) return;
    const removed = this.#removed.find(({ task }) => task.id === id);
    if (removed === undefined) throw refused("This task can no longer be restored.");
    this.#removed = this.#removed.filter((each) => each !== removed);
    const at = this.#tasks.findIndex((task) => task.id === removed.before);
    this.#tasks = this.#tasks.toSpliced(at === -1 ? this.#tasks.length : at, 0, removed.task);
    if (removed.extras !== undefined) this.#extras.set(id, removed.extras);
    this.#changed();
    this.#pump();
  }

  /** Moves a waiting task before another waiting one, or to the end of the waiting ones. */
  move(args: MoveTaskArgs): void {
    const task = this.#waitingTask(args.id);
    const rest = this.#tasks.filter((each) => each.id !== task.id);
    const at = args.before === null ? -1 : rest.findIndex((each) => each.id === args.before);
    if (args.before !== null && at === -1) throw refused("This task is no longer in the queue.");
    if (at === -1) {
      const lastWaiting = rest.findLastIndex((each) => each.state === "waiting");
      rest.splice(lastWaiting + 1, 0, task);
    } else {
      rest.splice(at, 0, task);
    }
    this.#tasks = rest;
    this.#changed();
    this.#pump();
  }

  /** Lets a waiting task go as soon as its chat is free, whatever its `when` said. */
  sendNow(args: TaskRef): void {
    const task = this.#waitingTask(args.id);
    this.#replace({ ...task, when: { kind: "free" }, after: null });
    this.#shut.delete(lineOf(task));
    this.#changed();
    this.#pump();
  }

  /** A chat's turn ended: its next task may go. */
  onTurnEnd(threadId: ThreadId): void {
    if (this.#inFlight.delete(`chat:${threadId}`) || this.#waiting().length > 0) this.#pump();
  }

  /**
   * Hands a chat a notice (a Workbench thread's, a wake-up's): on disk once this returns, and sent as soon as the chat takes
   * it, after those before it, also when it has to be started first or cannot be just now. It leaves the list once sent.
   */
  async tell(threadId: ThreadId, text: string, extras: NoticeExtras = {}): Promise<void> {
    const { id } = await this.add(
      { text, target: { kind: "chat", threadId }, label: "Workbench", when: { kind: "free" } },
      extras,
    );
    this.#deps.logger?.info("tasks.notice_kept", { task: id, threadId });
  }

  /** Takes back the notices that wait for a chat that is to do nothing more: one of them would start it again later. */
  withdraw(threadId: ThreadId): void {
    for (const { id } of this.#noticesFor(threadId)) this.remove({ id });
  }

  /** Whether a notice with these words waits for this chat. */
  noticeWaits(threadId: ThreadId, words: string): boolean {
    return this.#noticesFor(threadId).some(({ text }) => text.includes(words));
  }

  /** Takes back the notice with these words that waits for this chat. */
  takeBackNotice(threadId: ThreadId, words: string): void {
    for (const { id, text } of this.#noticesFor(threadId))
      if (text.includes(words)) this.remove({ id });
  }

  /** Whether a task waits to go into this chat (a task that makes a new chat names no chat yet). */
  hasWaitingFor(threadId: ThreadId): boolean {
    return this.waitingFor(threadId).length > 0;
  }

  /** What waits to go into this chat, now or at its time. */
  waitingFor(threadId: ThreadId): readonly string[] {
    return this.#waiting()
      .filter(({ target }) => target.kind === "chat" && target.threadId === threadId)
      .map(({ text }) => text);
  }

  /**
   * What waits for one chat goes into another instead, each at its own time: those whose text `goes`. One on its way is
   * waited for: the first chat may take it.
   */
  async goOver(from: ThreadId, to: ThreadId, goes: (text: string) => boolean): Promise<void> {
    for (;;) {
      const onItsWay = this.#tasks.find(
        ({ id, target, text }) =>
          this.#going.has(id) && target.kind === "chat" && target.threadId === from && goes(text),
      );
      if (onItsWay === undefined) break;
      await this.#going.get(onItsWay.id);
    }
    const [over, rest]: [QueuedTask[], QueuedTask[]] = [[], []];
    for (const task of this.#tasks) {
      const { state, target, text } = task;
      const its = state === "waiting" && target.kind === "chat" && target.threadId === from;
      if (its && goes(text)) over.push({ ...task, target: { kind: "chat", threadId: to } });
      else rest.push(task);
    }
    if (over.length === 0) return;
    this.#tasks = [...rest, ...over];
    this.#changed();
    this.#pump();
  }

  close(): void {
    this.#closed = true;
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** The last write's end (tests). */
  saved(): Promise<void> {
    return this.#saving;
  }

  #noticesFor(threadId: ThreadId): QueuedTask[] {
    return this.#waiting().filter(
      ({ target, text }) =>
        target.kind === "chat" && target.threadId === threadId && splitAppNotice(text) !== null,
    );
  }

  #waiting(): QueuedTask[] {
    return this.#tasks.filter((task) => task.state === "waiting");
  }

  #waitingTask(id: TaskId): QueuedTask {
    const task = this.#tasks.find((each) => each.id === id);
    if (task === undefined) throw refused("This task is no longer in the queue.");
    if (task.state !== "waiting") throw refused("This task was already sent.");
    return task;
  }

  /** Also of one removed while it was on its way: put back as it was, it would go twice. */
  #replace(next: QueuedTask): void {
    this.#tasks = this.#tasks.map((task) => (task.id === next.id ? next : task));
    this.#removed = this.#removed.map((each) =>
      each.task.id === next.id ? { ...each, task: next } : each,
    );
  }

  /** Whether the task's time has come: free now, past its time, or past its reset. */
  #due(task: QueuedTask, now: number): boolean {
    switch (task.when.kind) {
      case "free":
        return true;
      case "at":
        return now >= task.when.at;
      case "reset":
        return task.after !== null && now >= task.after + TASK_RESET_GRACE_MS;
    }
  }

  /** Looks at every chat something waits for, each by itself: one whose omp stands still holds up no other. */
  #pump(): void {
    if (this.#closed) return;
    for (const group of new Set(this.#waiting().map(groupOf))) void this.#look(group);
    this.#schedule();
  }

  async #look(group: string): Promise<void> {
    if (this.#pumping.has(group)) {
      this.#again.add(group);
      return;
    }
    this.#pumping.add(group);
    try {
      do {
        this.#again.delete(group);
        await this.#sendDue(group);
      } while (this.#again.has(group) && !this.#closed);
    } finally {
      this.#pumping.delete(group);
    }
    this.#schedule();
  }

  /** Sends what is due in a group and can go now, in the queue's order. */
  async #sendDue(group: string): Promise<void> {
    const looked = new Set<string>();
    for (const { id } of this.#waiting().filter((task) => groupOf(task) === group)) {
      // As it is now: one taken away or changed while an earlier one went is not sent as it was.
      const task = this.#tasks.find((each) => each.id === id);
      if (task === undefined || task.state !== "waiting") continue;
      const now = this.#deps.now();
      const line = lineOf(task);
      const sentAt = this.#inFlight.get(line);
      if (sentAt !== undefined && now - sentAt >= TASK_TURN_MS) this.#inFlight.delete(line);
      // A notice (a thread's message, an access answer, a wake-up) goes into the chat as soon as it can take one,
      // also during a turn, as it would have gone at first: it starts no turn of its own, so it holds no chat's line
      // and waits for none. Waiting for a free chat lost Workbench's messages to a chat that worked on for hours
      // (2026-12-01: queued while it compacted, never sent). Anything else waits for the chat to be free.
      const notice = splitAppNotice(task.text) !== null;
      if (!notice) {
        // A chat's first waiting task goes first; one in flight lets none of them go.
        if (looked.has(line) || this.#inFlight.has(line)) continue;
        looked.add(line);
      }
      if (!this.#due(task, now) || (this.#shut.get(line)?.next ?? 0) > now) continue;
      if (this.#newer.has(line)) continue;
      const images = this.#extras.get(id)?.images ?? [];
      const going = this.#deps
        .deliver(
          task.target,
          notice ? task.text : withChatsNamed(task.text),
          notice,
          images,
          `task:${id}`,
          notice ? task.createdAt : undefined,
        )
        .catch(
          (failure: unknown): TaskDelivery => ({
            outcome: "gone",
            problem: failure instanceof Error ? failure.message : String(failure),
          }),
        )
        .then((delivery) => {
          this.#going.delete(id);
          if (!this.#closed) this.#took(task, line, notice, delivery);
        });
      this.#going.set(id, going);
      await going;
      if (this.#closed) return;
    }
  }

  /** What came of one: sent, tried again later, or failed. */
  #took(task: QueuedTask, line: string, notice: boolean, delivery: TaskDelivery): void {
    const now = this.#deps.now();
    if (delivery.outcome === "shut") {
      const tries = (this.#shut.get(line)?.tries ?? 0) + 1;
      const wait = Math.min(TASKS_TICK_MS * 2 ** (tries - 1), TASK_SHUT_MOST_MS);
      this.#shut.set(line, { tries, next: now + wait });
      const since = this.#shutSince.get(task.id) ?? now;
      this.#shutSince.set(task.id, since);
      this.#deps.logger?.warn("tasks.chat_shut", {
        task: task.id,
        tries,
        problem: delivery.problem,
      });
      if (now - since < TASK_SHUT_FAILS_MS) return;
      // A chat left open in a terminal overnight cannot be opened here: given up, the day would go by without it.
      if (splitAppNotice(task.text)?.source === WAKE_UP_NOTICE_SOURCE) {
        const { onFailed, ...extras } = this.#extras.get(task.id) ?? {};
        this.#extras.set(task.id, extras);
        onFailed?.(delivery.problem);
        return;
      }
    } else {
      this.#shut.delete(line);
      if (delivery.outcome === "newer") {
        this.#newer.set(line, delivery.problem);
        this.#deps.logger?.warn("tasks.chat_newer", { task: task.id, problem: delivery.problem });
        this.#deps.changed();
      }
      if (delivery.outcome !== "sent" && delivery.outcome !== "gone") return;
    }
    const extras = this.#extras.get(task.id);
    this.#extras.delete(task.id);
    this.#shutSince.delete(task.id);
    if (delivery.outcome === "sent") {
      if (notice) {
        this.#tasks = this.#tasks.filter((each) => each.id !== task.id);
        this.#removed = this.#removed.filter((each) => each.task.id !== task.id);
      } else {
        this.#inFlight.set(`chat:${delivery.threadId}`, now);
        this.#replace({ ...task, state: "sent", sentAt: now, sentTo: delivery.threadId });
      }
      this.#deps.logger?.info("tasks.sent", { task: task.id, threadId: delivery.threadId });
    } else {
      this.#replace({ ...task, state: "failed", problem: delivery.problem.slice(0, 512) });
      this.#deps.logger?.warn("tasks.failed", { task: task.id, problem: delivery.problem });
      extras?.onFailed?.(delivery.problem);
    }
    this.#changed();
  }

  /** The next look: at the soonest time or reset of a waiting task, or the tick, while any waits. */
  #schedule(): void {
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    const waiting = this.#waiting();
    if (this.#closed || waiting.length === 0) return;
    const now = this.#deps.now();
    let next = now + TASKS_TICK_MS;
    for (const task of waiting) {
      const at =
        task.when.kind === "at"
          ? task.when.at
          : task.when.kind === "reset" && task.after !== null
            ? task.after + TASK_RESET_GRACE_MS
            : null;
      if (at !== null && at > now && at < next) next = at;
    }
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = null;
      this.#pump();
    }, next - now);
  }

  /** Keeps every waiting task and the newest done ones, `TASKS_KEPT` in all. */
  #trim(): void {
    const room = TASKS_KEPT - this.#waiting().length;
    const keep = new Set(
      this.#tasks
        .filter((task) => task.state !== "waiting")
        .sort((a, b) => (b.sentAt ?? b.createdAt) - (a.sentAt ?? a.createdAt))
        .slice(0, Math.max(0, room))
        .map((task) => task.id),
    );
    this.#tasks = this.#tasks.filter((task) => task.state === "waiting" || keep.has(task.id));
  }

  #changed(): void {
    this.#trim();
    const tasks = [...this.#tasks];
    this.#saving = this.#saving
      .then(() => this.#deps.save(tasks))
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("tasks.save_failed", { error: String(failure) });
      });
    this.#deps.changed();
  }
}

function refused(message: string): AppFailure {
  return new AppFailure({ code: "invalid_args", message, retryable: false });
}

/** The tasks kept in `path`: `{ "version": 1, "tasks": [...] }` (none when it is missing). */
export function tasksFile(path: string): Pick<TaskQueueDeps, "load" | "save"> {
  return {
    load: () =>
      readKept<QueuedTask[]>(path, [], (kept) => {
        const saved = kept as { readonly version?: unknown; readonly tasks?: unknown };
        if (saved.version !== 1 || !Array.isArray(saved.tasks)) return [];
        return saved.tasks.flatMap((task: unknown) => {
          const parsed = KeptTask.safeParse(task);
          return parsed.success ? [parsed.data] : [];
        });
      }),
    save: (tasks) => writeKept(path, { version: 1, tasks }),
  };
}

/** The tasks' port (#14): the queue, its changes from pages, and `changed` to every device after each change. */
export function createTasksRuntime(context: {
  readonly queue: TaskQueue;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
}): { readonly registration: PortRegistration } {
  const { queue } = context;
  const handlers = {
    list: (args: unknown) => {
      const { harnesses } = args as TaskListArgs;
      const tasks = queue.list();
      return { tasks: harnesses === true ? [...tasks] : tasks.map(withoutHarness) };
    },
    add: (args: unknown) => queue.add(args as AddTaskArgs),
    update: async (args: unknown) => {
      await queue.update(args as UpdateTaskArgs);
      return null;
    },
    remove: (args: unknown) => {
      queue.remove(args as TaskRef);
      return null;
    },
    putBack: (args: unknown) => {
      queue.putBack(args as TaskRef);
      return null;
    },
    move: (args: unknown) => {
      queue.move(args as MoveTaskArgs);
      return null;
    },
    sendNow: (args: unknown) => {
      queue.sendNow(args as TaskRef);
      return null;
    },
  };
  return { registration: { port: TasksPort, context, handlers } };
}

/** A task as an app takes it that knows of no harness: its new chat is one like all others there. */
function withoutHarness(task: QueuedTask): QueuedTask {
  if (task.target.kind === "chat") return task;
  const { harness: _, ...target } = task.target;
  return { ...task, target };
}

/** The stream the tasks' `changed` events go out on. */
export const TASKS_CHANGED: StreamKey = streamKey(TasksPort.name, "changed");
